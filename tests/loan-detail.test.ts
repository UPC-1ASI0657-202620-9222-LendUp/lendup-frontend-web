import assert from 'node:assert/strict';
import test from 'node:test';
import { withLoanEvidence } from '../lib/loan-evidence.ts';
import { withMoneyFromTransactions } from '../lib/loan-money.ts';
import { withRatedBy } from '../lib/loan-ratings.ts';
import { mayRateLoan } from '../lib/business-rules.ts';
import { mapLoan, mapTransaction } from '../services/api/mappers/domain.ts';

const loan = (fields: Record<string, unknown> = {}) => ({
  id: 'loan',
  reserva_id: 'reservation',
  publicacion_id: 'listing',
  prestatario_usuario_id: 'borrower',
  prestamista_usuario_id: 'lender',
  estado: 'ACTIVO',
  ...fields,
});

test('the fee shows as released once the borrower confirmed receipt', () => {
  const paid = { pago_tarifa_confirmado_en: '2026-11-30T03:40:00Z' };
  assert.equal(mapLoan(loan(paid)).paymentStatus, 'PENDING_RELEASE');
  assert.equal(
    mapLoan(loan({ ...paid, recepcion_confirmada_en: '2026-11-30T03:49:00Z' }))
      .paymentStatus,
    'RELEASED',
  );
  assert.equal(mapLoan(loan()).paymentStatus, 'PENDING');
});

test('loans without embedded evidence get it from the evidence service', async () => {
  const rows = await withLoanEvidence([loan()], async (id) => [
    { id: 'e1', prestamo_id: id, etapa: 'ENTREGA', tipo: 'FOTO' },
    { id: 'e2', prestamo_id: id, etapa: 'DEVOLUCION', tipo: 'OBSERVACION' },
  ]);
  assert.deepEqual(
    mapLoan(rows[0]).evidence.map((item) => item.phase),
    ['INITIAL', 'FINAL'],
  );
});

test('evidence already in the loan is kept and the service is not asked', async () => {
  let asked = 0;
  const embedded = [{ id: 'e0', etapa: 'ENTREGA', tipo: 'FOTO' }];
  const rows = await withLoanEvidence([loan({ evidencias: embedded })], async () => {
    asked += 1;
    return [];
  });
  assert.equal(asked, 0);
  assert.deepEqual((rows[0] as Record<string, unknown>).evidencias, embedded);
});

test('a failing evidence service leaves the loan without evidence', async () => {
  const rows = await withLoanEvidence([loan()], async () => {
    throw new Error('503');
  });
  assert.equal(rows.length, 1);
  assert.deepEqual(mapLoan(rows[0]).evidence, []);
});

test('the guarantee shows as returned once Pagos returned it', () => {
  const held = mapLoan(
    loan({
      estado: 'FINALIZADO',
      garantia_requerida: true,
      garantia_constituida_en: '2026-11-30T03:31:00Z',
      pago_tarifa_confirmado_en: '2026-11-30T03:32:00Z',
    }),
  );
  assert.equal(held.guaranteeStatus, 'HELD');
  const tx = (tipo: string, estado: string) =>
    mapTransaction(
      { id: tipo, prestamo_id: 'loan', tipo, estado, monto: 100 },
      'borrower',
    );
  assert.equal(
    withMoneyFromTransactions(held, [tx('DEVOLUCION_GARANTIA', 'PENDIENTE')])
      .guaranteeStatus,
    'HELD',
  );
  const settled = withMoneyFromTransactions(held, [
    tx('DEVOLUCION_GARANTIA', 'CONFIRMADA'),
    tx('LIBERACION_TARIFA', 'CONFIRMADA'),
  ]);
  assert.equal(settled.guaranteeStatus, 'RELEASED');
  assert.equal(settled.paymentStatus, 'RELEASED');
  // Transactions of another loan do not count.
  assert.equal(
    withMoneyFromTransactions(held, [
      mapTransaction(
        { id: 'x', prestamo_id: 'other', tipo: 'DEVOLUCION_GARANTIA', estado: 'CONFIRMADA', monto: 100 },
        'borrower',
      ),
    ]).guaranteeStatus,
    'HELD',
  );
});

test('a loan knows who already rated it, from the reputation service', () => {
  const completed = mapLoan(loan({ estado: 'FINALIZADO' }));
  assert.deepEqual(completed.ratedBy, []);
  const rated = withRatedBy(completed, [
    { loanId: 'loan', authorId: 'borrower' },
    { loanId: 'loan', authorId: 'borrower' },
    { loanId: 'other-loan', authorId: 'lender' },
  ]);
  assert.deepEqual(rated.ratedBy, ['borrower']);
  assert.equal(mayRateLoan(rated, 'borrower'), false);
  assert.equal(mayRateLoan(rated, 'lender'), true);
});

test('a guarantee affected by an incident shows as partially or totally applied', () => {
  const held = mapLoan(
    loan({
      estado: 'FINALIZADO',
      garantia_requerida: true,
      garantia_constituida_en: '2026-11-30T03:31:00Z',
    }),
  );
  const tx = (tipo: string, monto: number) =>
    mapTransaction(
      { id: tipo, prestamo_id: 'loan', tipo, estado: 'CONFIRMADA', monto },
      'borrower',
    );
  assert.equal(
    withMoneyFromTransactions(held, [
      tx('RETENCION_GARANTIA', 60),
      tx('DEVOLUCION_GARANTIA', 40),
    ]).guaranteeStatus,
    'PARTIALLY_CAPTURED',
  );
  assert.equal(
    withMoneyFromTransactions(held, [tx('RETENCION_GARANTIA', 100)])
      .guaranteeStatus,
    'CAPTURED',
  );
});
