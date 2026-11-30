import type { Loan, PaymentTransaction } from '../types/domain.ts';

const pending = ['PENDING', 'PROCESSING', 'FAILED', 'CANCELLED'];

/**
 * Totals of the transactions page from the point of view of `userId`. Both participants see the
 * transactions of a loan, so each amount counts only for the side it belongs to: the borrower pays
 * fees and guarantees, the lender receives the released fee.
 */
export function transactionTotals(
  transactions: PaymentTransaction[],
  loans: Pick<Loan, 'id' | 'lenderId' | 'borrowerId'>[],
  userId: string,
) {
  const loanOf = new Map(loans.map((loan) => [loan.id, loan]));
  const done = (item: PaymentTransaction) => !pending.includes(item.status);
  const isBorrower = (item: PaymentTransaction) =>
    !item.loanId || loanOf.get(item.loanId)?.borrowerId === userId;
  const isLender = (item: PaymentTransaction) =>
    Boolean(item.loanId) && loanOf.get(item.loanId!)?.lenderId === userId;
  const closed = new Set(
    transactions
      .filter(
        (item) =>
          ['GUARANTEE_RELEASE', 'GUARANTEE_CAPTURE', 'GUARANTEE_PARTIAL_CAPTURE'].includes(item.type) &&
          done(item),
      )
      .map((item) => item.loanId),
  );
  const sum = (items: PaymentTransaction[]) =>
    items.reduce((total, item) => total + item.amount, 0);
  return {
    paid: sum(
      transactions.filter(
        (item) =>
          ['RENTAL_PAYMENT', 'EXTENSION_PAYMENT'].includes(item.type) &&
          done(item) &&
          isBorrower(item),
      ),
    ),
    received: sum(
      transactions.filter(
        (item) => item.type === 'RENTAL_RELEASE' && done(item) && isLender(item),
      ),
    ),
    held: sum(
      transactions.filter(
        (item) =>
          item.type === 'GUARANTEE_HOLD' &&
          item.status === 'HELD' &&
          isBorrower(item) &&
          !closed.has(item.loanId),
      ),
    ),
  };
}
