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
  return {
    ...loan,
    paymentStatus: done('RENTAL_RELEASE') ? 'RELEASED' : loan.paymentStatus,
    guaranteeStatus: done('GUARANTEE_RELEASE')
      ? 'RELEASED'
      : done('GUARANTEE_PARTIAL_CAPTURE')
        ? 'PARTIALLY_CAPTURED'
        : loan.guaranteeStatus,
  };
}
