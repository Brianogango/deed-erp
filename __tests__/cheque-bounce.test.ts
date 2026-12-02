import { describe, expect, it } from 'vitest'
import { bounceCount, duplicateChequeMessage, lastBounce, recentBounces, reopenLabel, reopenNote } from '@/lib/cheques/cheque-rules'

const h = (at: string, status: any, note?: string) => ({ at, status, ...(note ? { note } : {}) })

describe('bounced cheques', () => {
  const history = [h('2026-11-05T08:00:00Z', 'pending'), h('2026-11-10T08:00:00Z', 'deposited'), h('2026-11-12T08:00:00Z', 'bounced', 'Insufficient funds'), h('2026-11-20T08:00:00Z', 'pending'), h('2026-11-21T08:00:00Z', 'bounced', 'Account closed')]

  it('counts bounces and finds the latest', () => {
    expect(bounceCount(history)).toBe(2)
    expect(lastBounce(history)).toEqual({ at: '2026-11-21T08:00:00Z', note: 'Account closed' })
    expect(bounceCount([])).toBe(0)
    expect(lastBounce(undefined)).toBeNull()
  })

  it('names the button and the history note by direction', () => {
    expect(reopenLabel('received', 'bounced')).toBe('Re-present')
    expect(reopenLabel('given', 'bounced')).toBe('Re-issue')
    expect(reopenLabel('received', 'cancelled')).toBe('Reopen')
    expect(reopenNote('received', 'bounced')).toBe('Re-presented after bouncing')
    expect(reopenNote('given', 'bounced')).toBe('Re-issued after being returned')
  })

  it('explains a duplicate plainly', () => {
    expect(duplicateChequeMessage({ status: 'bounced', direction: 'received', chequeNumber: '001234', bankName: 'Equity Bank', lastBounce: { at: '2026-11-12T08:00:00Z', note: 'Insufficient funds' } }))
      .toBe('Cheque 001234 from Equity Bank bounced on 2026-11-12 (Insufficient funds). Re-present it instead of adding it again.')
    expect(duplicateChequeMessage({ status: 'cleared', direction: 'received', chequeNumber: '001234', bankName: '', lastBounce: null }))
      .toBe('Cheque 001234 is already in the register as cleared.')
  })

  it('warns about a customer whose cheques bounced in the last 12 months', () => {
    const cheques = [
      { direction: 'received' as const, partyName: 'Farm To Feed Kenya', history },
      { direction: 'received' as const, partyName: 'Other Ltd', history },
      { direction: 'given' as const, partyName: 'Farm To Feed Kenya', history },
      { direction: 'received' as const, partyName: 'Farm to feed  kenya', history: [h('2025-06-01T08:00:00Z', 'bounced')] },
    ]
    expect(recentBounces(cheques, ' farm to feed KENYA ', '2026-12-02')).toEqual({ count: 2, lastAt: '2026-11-21T08:00:00Z' })
    expect(recentBounces(cheques, 'Nobody', '2026-12-02')).toEqual({ count: 0, lastAt: null })
    expect(recentBounces(cheques, '', '2026-12-02').count).toBe(0)
  })
})
