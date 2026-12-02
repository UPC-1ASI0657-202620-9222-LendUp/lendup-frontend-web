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

/**
 * Final state of each row. Pagos keeps the original row of a fee or guarantee as confirmed; what
 * happened next is in later rows of the same loan (fee released, guarantee returned or retained).
 */
export function settledTransactions(
  transactions: PaymentTransaction[],
): PaymentTransaction[] {
  const doneFor = (loanId: string | undefined, type: PaymentTransaction['type']) =>
    transactions.some(
      (item) =>
        item.loanId === loanId &&
        item.type === type &&
        !pending.includes(item.status),
    );
  return transactions.map((item) => {
    if (pending.includes(item.status)) return item;
    if (item.type === 'RENTAL_PAYMENT' && doneFor(item.loanId, 'RENTAL_RELEASE'))
      return { ...item, status: 'RELEASED' };
    if (item.type === 'GUARANTEE_HOLD') {
      const applied =
        doneFor(item.loanId, 'GUARANTEE_PARTIAL_CAPTURE') ||
        doneFor(item.loanId, 'GUARANTEE_CAPTURE');
      const returned = doneFor(item.loanId, 'GUARANTEE_RELEASE');
      if (applied)
        return { ...item, status: returned ? 'PARTIALLY_CAPTURED' : 'CAPTURED' };
      if (returned) return { ...item, status: 'RELEASED' };
    }
    return item;
  });
}

/** Money that reaches `userId`: the released fee goes to the lender, returns and refunds to the borrower. */
export function isIncomingFor(
  item: PaymentTransaction,
  loans: Pick<Loan, 'id' | 'lenderId' | 'borrowerId'>[],
  userId: string,
) {
  const loan = loans.find((candidate) => candidate.id === item.loanId);
  if (item.type === 'RENTAL_RELEASE') return loan?.lenderId === userId;
  if (item.type === 'GUARANTEE_RELEASE' || item.type === 'REFUND')
    return !loan || loan.borrowerId === userId;
  return false;
}
