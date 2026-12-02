import type { Loan, PaymentTransaction } from '../types/domain.ts';

/**
 * The loans service only says when the fee was paid and the guarantee held. What Pagos did next
 * (release the fee to the lender, return or retain the guarantee) is in the loan's transactions.
 */
export function withMoneyFromTransactions(
  loan: Loan,
  transactions: PaymentTransaction[],
): Loan {
  const done = (type: PaymentTransaction['type']) =>
    transactions.some(
      (transaction) =>
        transaction.loanId === loan.id &&
        transaction.type === type &&
        !['PENDING', 'PROCESSING', 'FAILED', 'CANCELLED'].includes(
          transaction.status,
        ),
    );
  // A retention by an incident wins over the return of the rest: the guarantee was applied.
  const applied =
    done('GUARANTEE_PARTIAL_CAPTURE') || done('GUARANTEE_CAPTURE');
  const returned = done('GUARANTEE_RELEASE');
  return {
    ...loan,
    paymentStatus: done('RENTAL_RELEASE') ? 'RELEASED' : loan.paymentStatus,
    guaranteeStatus: applied
      ? returned
        ? 'PARTIALLY_CAPTURED'
        : 'CAPTURED'
      : returned
        ? 'RELEASED'
        : loan.guaranteeStatus,
  };
}
