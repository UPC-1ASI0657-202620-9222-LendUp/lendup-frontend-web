type Row = Record<string, unknown> & { id?: unknown; evidencias?: unknown };

/**
 * The loans service does not embed the evidence of each loan (the old monolith did): it lives in
 * lendup-evidence-service. Loans without `evidencias` get them from `fetchEvidence`; if that call
 * fails the loan is still shown, just without evidence.
 */
export async function withLoanEvidence<T extends Row>(
  loans: T[],
  fetchEvidence: (loanId: string) => Promise<unknown[]>,
): Promise<T[]> {
  return Promise.all(
    loans.map(async (loan) => {
      if (Array.isArray(loan.evidencias) || !loan.id) return loan;
      try {
        return { ...loan, evidencias: await fetchEvidence(String(loan.id)) };
      } catch {
        return { ...loan, evidencias: [] };
      }
    }),
  );
}
