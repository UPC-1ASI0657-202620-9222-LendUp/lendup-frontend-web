'use client';

import { useState } from 'react';
import { evidenceService } from '@/services/evidence.service';
import { waitForAnalysis } from '@/lib/evidence-analysis';
import type { EvidenceAnalysis, Loan } from '@/types/domain';

export function useEvidenceAnalysis(loan: Loan | undefined) {
  const [analysis, setAnalysis] = useState<EvidenceAnalysis>();

  const run = async () => {
    if (!loan) return;
    const initial = loan.evidence.find((item) => item.phase === 'INITIAL');
    const final = loan.evidence.find((item) => item.phase === 'FINAL');
    if (!initial || !final) return;
    setAnalysis({
      id: '',
      loanId: loan.id,
      status: 'ANALYZING',
      updatedAt: new Date().toISOString(),
    });
    try {
      const row = await evidenceService.analyze(loan.id, initial.id, final.id);
      const analysisId = String(row.id ?? '');
      // The service answers PENDIENTE and compares in the background: read it until it finishes.
      setAnalysis(
        await waitForAnalysis(
          () => evidenceService.analysisResult(loan.id, analysisId),
          loan.id,
        ),
      );
    } catch {
      setAnalysis({
        id: '',
        loanId: loan.id,
        status: 'ERROR',
        updatedAt: new Date().toISOString(),
      });
    }
  };

  return { analysis, run };
}
