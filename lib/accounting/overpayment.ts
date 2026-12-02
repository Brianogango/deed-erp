/**
 * More money than a document owes.
 *
 * A customer who pays KES 50,000 on a KES 45,000 invoice has KES 50,000 in our
 * bank and is owed KES 5,000; we who pay a supplier too much are owed the
 * difference by them. Recording only the balance (as the ERP used to) leaves
 * the bank and the books KES 5,000 apart and nobody tracking who owes whom.
 *
 * So the payment settles the document and the extra becomes a credit:
 *  - customer: Customer Credits (3313), usable on a later invoice or refunded;
 *  - supplier: Advances to Suppliers (1934), usable on a later bill of theirs.
 * Unless the extra was handed straight back (change in cash): then only the
 * balance is recorded, as before. Pure.
 */

/** What to do with money above what the document owes. */
export type ExcessChoice = 'credit' | 'ignore'

import { isWithholdingMethod } from '@/lib/accounting/withholding'
import { PAID_TO_RIDER } from '@/lib/delivery/rider-direct-pay'

/** Methods that move no cash cannot create a credit: there is no extra money. */
const NO_CASH_METHODS = new Set(['customer_credit', 'credit', PAID_TO_RIDER])

const round2 = (n: number) => Math.round(n * 100) / 100

export function splitPayment(input: { amount: number; balance: number; method?: string | null; excess?: ExcessChoice | null }): {
  /** Applied to the document. */
  applied: number
  /** Kept as a credit for the customer / supplier. */
  credit: number
  /** Over the balance but not recorded (handed back, or a method that moves no cash). */
  dropped: number
} {
  const amount = Math.max(0, round2(Number(input.amount) || 0))
  const balance = Math.max(0, round2(Number(input.balance) || 0))
  const applied = Math.min(amount, balance)
  const extra = round2(amount - applied)
  const method = String(input.method ?? '').toLowerCase()
  const canCredit = input.excess === 'credit' && !NO_CASH_METHODS.has(method) && !isWithholdingMethod(method)
  return extra > 0.009 && canCredit
    ? { applied, credit: extra, dropped: 0 }
    : { applied, credit: 0, dropped: extra > 0.009 ? extra : 0 }
}
