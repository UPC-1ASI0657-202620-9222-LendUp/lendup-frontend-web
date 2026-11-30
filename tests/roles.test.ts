import assert from 'node:assert/strict';
import test from 'node:test';
import { mapCurrentStudent } from '../services/api/mappers/domain.ts';
import { mayAnalyzeEvidence } from '../lib/business-rules.ts';

const me = (usuario: Record<string, unknown>) =>
  mapCurrentStudent({
    usuario: { id: 'u1', correo_institucional: 'a@upc.edu.pe', ...usuario },
    perfil: { nombre: 'Ana' },
  } as never);

test('Identidad role ADMINISTRADOR opens the administrator view', () => {
  assert.equal(me({ rol: 'ADMINISTRADOR' }).role, 'ADMIN');
  assert.equal(me({ rol: 'ESTUDIANTE' }).role, 'STUDENT');
  assert.equal(me({}).role, 'STUDENT');
});

test('only the lender runs the AI evidence analysis', () => {
  const loan = { lenderId: 'lender', borrowerId: 'borrower' };
  assert.equal(mayAnalyzeEvidence(loan, 'lender'), true);
  assert.equal(mayAnalyzeEvidence(loan, 'borrower'), false);
  assert.equal(mayAnalyzeEvidence(loan, 'someone-else'), false);
});

test('transaction totals count each amount only for its side of the loan', async () => {
  const { transactionTotals } = await import('../lib/transaction-totals.ts');
  const { mapTransaction } = await import('../services/api/mappers/domain.ts');
  const tx = (loan: string, tipo: string, estado: string, monto: number) =>
    mapTransaction({ id: `${loan}-${tipo}`, prestamo_id: loan, tipo, estado, monto }, 'me');
  const loans = [
    { id: 'l1', lenderId: 'other', borrowerId: 'me' },
    { id: 'l2', lenderId: 'other', borrowerId: 'me' },
  ];
  const all = [
    tx('l1', 'PAGO_TARIFA', 'CONFIRMADA', 15),
    tx('l1', 'CONSTITUCION_GARANTIA', 'CONFIRMADA', 100),
    tx('l1', 'LIBERACION_TARIFA', 'CONFIRMADA', 15),
    tx('l1', 'DEVOLUCION_GARANTIA', 'CONFIRMADA', 100),
    tx('l2', 'PAGO_TARIFA', 'CONFIRMADA', 15),
    tx('l2', 'CONSTITUCION_GARANTIA', 'CONFIRMADA', 100),
  ];
  assert.deepEqual(transactionTotals(all, loans, 'me'), { paid: 30, received: 0, held: 100 });
  assert.deepEqual(transactionTotals(all, loans, 'other'), { paid: 0, received: 15, held: 0 });
});
