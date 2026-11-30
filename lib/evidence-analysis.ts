import type { EvidenceAnalysis } from '../types/domain.ts';

type Row = Record<string, unknown>;

const states: Record<string, EvidenceAnalysis['status']> = {
  PENDIENTE: 'ANALYZING',
  PROCESANDO: 'ANALYZING',
  COMPLETADO: 'SUCCESS',
  FALLIDO: 'ERROR',
};

const confidence: Record<string, EvidenceAnalysis['confidence']> = {
  ALTA: 'HIGH',
  MEDIA: 'MODERATE',
  BAJA: 'LOW',
};

/** lendup-evidence-service analysis row → what the analysis panel shows. */
export function analysisFromRow(row: Row, loanId: string): EvidenceAnalysis {
  const detail = (row.resultado_detalle ?? {}) as Row;
  const differences = Array.isArray(detail.diferencias_visibles)
    ? detail.diferencias_visibles.map(String)
    : undefined;
  return {
    id: String(row.id ?? ''),
    loanId,
    status: states[String(row.estado)] ?? 'ERROR',
    summary: row.resultado_resumen ? String(row.resultado_resumen) : undefined,
    differences,
    confidence: confidence[String(detail.comparabilidad)],
    updatedAt: String(
      row.actualizado_en ?? row.solicitado_en ?? new Date().toISOString(),
    ),
  };
}

/**
 * The analysis runs in the background (Gemini, up to 60 s): read it until it is no longer
 * pending. If it does not finish in time it is shown as a timeout; the borrower can retry.
 */
export async function waitForAnalysis(
  read: () => Promise<Row>,
  loanId: string,
  {
    intervalMs = 3000,
    timeoutMs = 70_000,
    sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
    now = () => Date.now(),
  }: {
    intervalMs?: number;
    timeoutMs?: number;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
  } = {},
): Promise<EvidenceAnalysis> {
  const start = now();
  for (;;) {
    const analysis = analysisFromRow(await read(), loanId);
    if (analysis.status !== 'ANALYZING') return analysis;
    if (now() - start + intervalMs > timeoutMs)
      return { ...analysis, status: 'TIMEOUT' };
    await sleep(intervalMs);
  }
}
