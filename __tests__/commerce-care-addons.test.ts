import { describe, expect, it } from 'vitest'
import { careOffers, carePrice, DEFAULT_CARE, sanitizeCare } from '@/lib/commerce/care'
import { suggestAddons } from '@/lib/commerce/addons'
import { sanitizeStoreMenu } from '@/lib/commerce/menu'

describe('Deed Care+', () => {
  it('prices a plan as a percentage of the item, rounded to KES 10, within its floor and ceiling', () => {
    expect(carePrice({ ratePercent: 6 }, 102400)).toBe(6140)
    expect(carePrice({ ratePercent: 9, minPrice: 1170 }, 12000)).toBe(1170)
    expect(carePrice({ ratePercent: 10, maxPrice: 15000 }, 300000)).toBe(15000)
  })

  it('offers active plans that apply to the item, adding months to its own warranty', () => {
    const refurb = careOffers(DEFAULT_CARE, { price: 102400, productType: 'refurbished', warrantyMonths: 6 })
    expect(refurb.map(o => [o.name, o.price, o.totalMonths])).toEqual([
      ['Deed Care+ Essential', 6140, 18], ['Deed Care+ Plus', 10240, 30], ['Deed Care+ Starter Bundle', 9220, 18],
    ])
    expect(careOffers(DEFAULT_CARE, { price: 24500, productType: 'new', warrantyMonths: 12 })).toEqual([])
    expect(careOffers({ ...DEFAULT_CARE, enabled: false }, { price: 50000, productType: 'refurbished', warrantyMonths: 6 })).toEqual([])
    expect(careOffers(DEFAULT_CARE, { price: 15000, productType: null, warrantyMonths: null })).toEqual([])
  })

  it('cleans what the settings screen sends', () => {
    const s = sanitizeCare({ enabled: true, plans: [{ name: ' Gold ', ratePercent: '7.5', extraMonths: 12, perks: ['A', ''], appliesTo: 'all' }, { name: 'Bad', ratePercent: 0 }, { name: 'Gold', ratePercent: 5, extraMonths: 6 }] })
    expect(s.plans.map(p => [p.id, p.name, p.ratePercent, p.appliesTo, p.perks])).toEqual([['gold', 'Gold', 7.5, 'all', ['A']], ['gold-2', 'Gold', 5, 'refurbished', []]])
    expect(sanitizeCare(null)).toEqual(DEFAULT_CARE)
  })
})

describe('suggested add-ons', () => {
  const menu = sanitizeStoreMenu({ departments: [
    { id: 'laptops', label: 'Laptops', icon: 'laptop', groups: [{ label: 'Laptops', categories: ['Business laptops'] }] },
    { id: 'parts', label: 'Parts', icon: 'memory', groups: [
      { label: 'Laptop bags & sleeves', categories: ['Bags'] }, { label: 'Input accessories', categories: ['Mice', 'Keyboards'] },
      { label: 'Audio & video', categories: ['Headphones'] }] },
  ] })
  const item = { id: 'lap', name: 'ThinkPad', category: 'Business laptops', price: 100000, inStock: true }
  const x = (id: string, category: string, price: number, stock = 5, inStock = true) => ({ id, name: id, category, price, inStock, stock: { total: stock } })

  it('picks in-stock items from the suggested groups, one per group first, best stocked then cheaper', () => {
    const catalog = [item, x('bag1', 'Bags', 1800, 9), x('bag2', 'Bags', 1500, 2), x('mouse', 'Mice', 900, 20), x('kb', 'Keyboards', 2500, 20),
      x('ear', 'Headphones', 2000, 4), x('gone', 'Headphones', 900, 0, false), x('pricey', 'Headphones', 40000, 50)]
    expect(suggestAddons(item, catalog, menu).map(a => a.id)).toEqual(['bag1', 'mouse', 'ear'])
    expect(suggestAddons(item, catalog, menu, 5).map(a => a.id)).toEqual(['bag1', 'mouse', 'ear', 'bag2', 'kb'])
  })

  it('uses the group’s own list when set, and suggests nothing for groups without a rule', () => {
    const custom = sanitizeStoreMenu({ departments: [{ ...menu.departments[0], groups: [{ label: 'Laptops', categories: ['Business laptops'], suggest: ['Audio & video'] }] }, menu.departments[1]] })
    expect(suggestAddons(item, [x('ear', 'Headphones', 2000), x('mouse', 'Mice', 900)], custom).map(a => a.id)).toEqual(['ear'])
    expect(suggestAddons({ ...item, category: 'Mice' }, [x('bag1', 'Bags', 1800)], menu)).toEqual([])
  })
})
