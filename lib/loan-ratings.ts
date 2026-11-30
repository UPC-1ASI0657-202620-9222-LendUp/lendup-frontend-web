/**
 * The loans service does not say who rated a loan (the old monolith embedded it): the ratings live
 * in lendup-reputation-service. A participant who already rated the loan does not see the button
 * again, so each one rates only once.
 */
export function withRatedBy<T extends { id: string; ratedBy: string[] }>(
  loan: T,
  ratings: { loanId: string; authorId: string }[],
): T {
  const authors = ratings
    .filter((rating) => rating.loanId === loan.id && rating.authorId)
    .map((rating) => rating.authorId);
  return { ...loan, ratedBy: [...new Set([...loan.ratedBy, ...authors])] };
}
