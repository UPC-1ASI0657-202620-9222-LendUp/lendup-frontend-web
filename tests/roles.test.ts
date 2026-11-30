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
