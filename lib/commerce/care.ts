/**
 * Deed Care+ — paid extensions to the warranty on a unit, priced as a
 * percentage of the item's price. Set in Settings → Online store and offered
 * on product pages through the commerce API.
 *
 * Every Deed refurbished unit already carries the standard 6-month Deed
 * warranty; a plan adds months (and extras such as priority repair or a
 * starter bundle) on top. Pure: storage lives in company settings (`deedCare`).
 */

export type CareAppliesTo = 'refurbished' | 'new' | 'all'

export interface CarePlan {
  id: string
  name: string
  /** Price as a percentage of the item price, e.g. 6 for 6%. */
  ratePercent: number
  /** Months added on top of the item's own warranty. */
  extraMonths: number
  /** What the plan includes, one short line each. */
  perks: string[]
  /** Floor, e.g. a bundle with a bag and mouse must cover their cost. */
  minPrice?: number
  /** Optional ceiling for very expensive items. */
  maxPrice?: number
  appliesTo: CareAppliesTo
  active: boolean
}

export interface CareSettings {
  enabled: boolean
  plans: CarePlan[]
}

export const MAX_PLANS = 6

export const DEFAULT_CARE: CareSettings = {
  enabled: true,
  plans: [
    { id: 'essential', name: 'Deed Care+ Essential', ratePercent: 6, extraMonths: 12, perks: ['Priority repair at our Nairobi service centre'], appliesTo: 'refurbished', active: true },
    { id: 'plus', name: 'Deed Care+ Plus', ratePercent: 10, extraMonths: 24, perks: ['One free service and cleaning a year', 'Loan laptop during repairs, when available'], appliesTo: 'refurbished', active: true },
    { id: 'starter-bundle', name: 'Deed Care+ Starter Bundle', ratePercent: 9, extraMonths: 12, minPrice: 1170, perks: ['Laptop bag', 'Wireless mouse', 'Screen protector and cleaning kit'], appliesTo: 'refurbished', active: true },
  ],
}

const clean = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const num = (v: unknown, lo: number, hi: number): number | undefined => {
  const n = Number(v)
  return Number.isFinite(n) && n >= lo && n <= hi ? n : undefined
}
const slug = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'plan'

/** Validate what the settings screen sends. Plans without a name or a rate are dropped. */
export function sanitizeCare(input: unknown): CareSettings {
  if (!input || typeof input !== 'object') return DEFAULT_CARE
  const raw = input as Partial<CareSettings>
  const seen = new Set<string>()
  const plans: CarePlan[] = []
  for (const p of (Array.isArray(raw.plans) ? raw.plans : []).slice(0, MAX_PLANS)) {
    if (!p || typeof p !== 'object') continue
    const name = clean(p.name, 60)
    const ratePercent = num(p.ratePercent, 0.1, 50)
    const extraMonths = num(p.extraMonths, 1, 60)
    if (!name || ratePercent === undefined || extraMonths === undefined) continue
    let id = slug(clean(p.id, 40) || name)
    while (seen.has(id)) id = `${id}-2`
    seen.add(id)
    const minPrice = num(p.minPrice, 0, 1_000_000)
    const maxPrice = num(p.maxPrice, 0, 10_000_000)
    plans.push({
      id, name, ratePercent: Math.round(ratePercent * 100) / 100, extraMonths: Math.round(extraMonths),
      perks: (Array.isArray(p.perks) ? p.perks : []).map(x => clean(x, 80)).filter(Boolean).slice(0, 6),
      ...(minPrice ? { minPrice } : {}), ...(maxPrice ? { maxPrice } : {}),
      appliesTo: p.appliesTo === 'new' || p.appliesTo === 'all' ? p.appliesTo : 'refurbished',
      active: p.active !== false,
    })
  }
  return { enabled: raw.enabled !== false, plans }
}

/** A plan's price for an item: rate × price, rounded to the nearest KES 10, within its floor and ceiling. */
export function carePrice(plan: Pick<CarePlan, 'ratePercent' | 'minPrice' | 'maxPrice'>, itemPrice: number): number {
  let p = Math.round((itemPrice * plan.ratePercent) / 100 / 10) * 10
  if (plan.minPrice) p = Math.max(p, plan.minPrice)
  if (plan.maxPrice) p = Math.min(p, plan.maxPrice)
  return p
}

export interface CareOffer {
  id: string
  name: string
  price: number
  ratePercent: number
  extraMonths: number
  /** The item's own warranty plus the plan. */
  totalMonths: number
  perks: string[]
}

/** Plans offered for one item. Services and unpriced items get none. */
export function careOffers(
  settings: CareSettings,
  item: { price: number; productType: 'new' | 'refurbished' | null; warrantyMonths: number | null },
): CareOffer[] {
  if (!settings.enabled || !(item.price > 0) || !item.productType) return []
  const base = item.warrantyMonths ?? (item.productType === 'refurbished' ? 6 : 12)
  return settings.plans
    .filter(p => p.active && (p.appliesTo === 'all' || p.appliesTo === item.productType))
    .map(p => ({ id: p.id, name: p.name, price: carePrice(p, item.price), ratePercent: p.ratePercent, extraMonths: p.extraMonths, totalMonths: base + p.extraMonths, perks: p.perks }))
}
