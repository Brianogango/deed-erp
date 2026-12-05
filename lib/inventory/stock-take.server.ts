import 'server-only'

import { loadAppState, loadAppStateForWrite, saveStoreKeys, withAppStateKeyLock } from '@/lib/server-store'
import type { StockTake } from '@/lib/inventory/stock-take'

/**
 * Stock takes live on the server (app_state `deed_stockTakes`), so a count
 * survives a refresh, a phone change and several people counting at once.
 * Only these routes read and write the list; it is not synced to browsers.
 */
export const STOCK_TAKES_KEY = 'deed_stockTakes'
const KEEP = 60

const listOf = (v: unknown): StockTake[] => (Array.isArray(v) ? v as StockTake[] : [])

export async function listStockTakes(): Promise<StockTake[]> {
  const state = await loadAppState([STOCK_TAKES_KEY])
  return listOf(state[STOCK_TAKES_KEY])
}

/** Change the list under its lock; `fn` returns the new list and a result. */
export async function updateStockTakes<T>(fn: (list: StockTake[]) => { list: StockTake[]; result: T }): Promise<T> {
  return withAppStateKeyLock(STOCK_TAKES_KEY, async () => {
    const fresh = await loadAppStateForWrite([STOCK_TAKES_KEY])
    const { list, result } = fn(listOf(fresh[STOCK_TAKES_KEY]))
    // Keep every open count and the most recent finished ones.
    const open = list.filter(t => t.status === 'counting' || t.status === 'submitted')
    const finished = list.filter(t => t.status !== 'counting' && t.status !== 'submitted')
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, KEEP)
    await saveStoreKeys({ [STOCK_TAKES_KEY]: JSON.stringify([...open, ...finished]) })
    return result
  })
}
