import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analysisFromRow,
  waitForAnalysis,
} from '../lib/evidence-analysis.ts';

const completed = {
  id: 'a1',
  estado: 'COMPLETADO',
  actualizado_en: '2026-11-30T04:10:00Z',
  resultado_resumen: 'Se observan variaciones en la pantalla y en el teclado.',
  resultado_detalle: {
    comparabilidad: 'ALTA',
    diferencias_visibles: ['Pantalla rota', 'Teclas desprendidas'],
  },
};

test('a completed analysis shows the summary, the differences and the confidence', () => {
  const analysis = analysisFromRow(completed, 'loan');
  assert.equal(analysis.status, 'SUCCESS');
  assert.equal(analysis.summary, completed.resultado_resumen);
  assert.deepEqual(analysis.differences, ['Pantalla rota', 'Teclas desprendidas']);
  assert.equal(analysis.confidence, 'HIGH');
});

test('pending, processing and failed analyses map to their state', () => {
  assert.equal(analysisFromRow({ id: 'a', estado: 'PENDIENTE' }, 'l').status, 'ANALYZING');
  assert.equal(analysisFromRow({ id: 'a', estado: 'PROCESANDO' }, 'l').status, 'ANALYZING');
  assert.equal(analysisFromRow({ id: 'a', estado: 'FALLIDO' }, 'l').status, 'ERROR');
});

test('the result is read until the analysis finishes', async () => {
  const states = ['PENDIENTE', 'PROCESANDO', 'COMPLETADO'];
  let reads = 0;
  const analysis = await waitForAnalysis(
    async () => ({ ...completed, estado: states[reads++] }),
    'loan',
    { intervalMs: 0, timeoutMs: 1000, sleep: async () => {} },
  );
  assert.equal(reads, 3);
  assert.equal(analysis.status, 'SUCCESS');
});

test('an analysis that never finishes ends as timeout', async () => {
  let now = 0;
  const analysis = await waitForAnalysis(
    async () => ({ id: 'a', estado: 'PROCESANDO' }),
    'loan',
    {
      intervalMs: 3000,
      timeoutMs: 9000,
      sleep: async (ms) => {
        now += ms;
      },
      now: () => now,
    },
  );
  assert.equal(analysis.status, 'TIMEOUT');
});
