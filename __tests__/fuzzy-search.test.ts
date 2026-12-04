import { describe, expect, it } from 'vitest'
import { editDistance, rankBySearch, searchFits, searchScore } from '@/lib/fuzzy-search'

const NAME = 'HP EliteBook 840 G5 Core i5 8th Gen 8GB 256GB SSD'

describe('fuzzy product search', () => {
  it('suggests from the first letters typed', () => {
    for (const q of ['h', 'hp', 'eli', 'elite', 'elitebook', '84', '840', 'g5', 'i5']) expect(searchFits(q, NAME), q).toBe(true)
  })
  it('takes words in any order', () => {
    expect(searchFits('840 hp', NAME)).toBe(true)
    expect(searchFits('g5 elitebook 256', NAME)).toBe(true)
  })
  it('ignores spaces and separators', () => {
    for (const q of ['840g5', 'elitebook840', 'hp-840', 'HP EliteBook 840 G5', '256gb']) expect(searchFits(q, NAME), q).toBe(true)
  })
  it('forgives small typos in words', () => {
    for (const q of ['elitbook', 'eltiebook', 'elitbo', 'hp elitebok 840']) expect(searchFits(q, NAME), q).toBe(true)
    expect(searchFits('lenvo', 'Lenovo ThinkPad T480')).toBe(true)
    expect(searchFits('thinkpda', 'Lenovo ThinkPad T480')).toBe(true)
    expect(searchFits('batery', '450 G2 battery')).toBe(true)
  })
  it('never guesses numbers or short words', () => {
    expect(searchFits('850', NAME)).toBe(false)
    expect(searchFits('g6', NAME)).toBe(false)
    expect(searchFits('dell', NAME)).toBe(false)
    expect(searchFits('hp 850', NAME)).toBe(false)
  })
  it('puts the best matches first', () => {
    const items = ['HP ProBook 450 G2 Battery', 'Battery 450 G2', 'Dell Latitude battery', 'HP 450 G2']
    expect(rankBySearch(items, '450 g2', s => s, s => s)).toEqual(['HP ProBook 450 G2 Battery', 'Battery 450 G2', 'HP 450 G2'])
    expect(rankBySearch(items, 'hp 450', s => s, s => s)[0]).toBe('HP 450 G2')
    expect(rankBySearch(['Keyboard', 'Batery pack', 'Battery'], 'battery', s => s, s => s)).toEqual(['Battery', 'Batery pack'])
  })
  it('matches everything on an empty query', () => {
    expect(searchScore('  ', NAME)).toBe(0)
  })
  it('counts swapped letters as one edit', () => {
    expect(editDistance('thinkpda', 'thinkpad')).toBe(1)
    expect(editDistance('abc', 'xyz', 1)).toBe(2)
  })
})

describe('pickers and server search', async () => {
  const { searchPickerMatches, searchPickerRank } = await import('@/lib/search-picker-match')
  const { wordsWhere } = await import('@/lib/fuzzy-search')
  it('lets pickers suggest before the name is complete', () => {
    const items = [{ name: 'HP EliteBook 840 G5', sku: 'HP840G5' }, { name: '450 G2 battery', sku: 'BAT-450' }, { name: 'Battery charger', sku: 'CH1' }]
    expect(searchPickerMatches(items[0], 'elitbook 840')).toBe(true)
    expect(searchPickerRank(items, 'batt 450').map(i => i.name)).toEqual(['450 G2 battery'])
    expect(searchPickerRank(items, 'battery').map(i => i.name)).toEqual(['Battery charger', '450 G2 battery'])
  })
  it('asks the database for every word in any field', () => {
    expect(wordsWhere('hp-840', ['name', 'sku'])).toEqual({ AND: [
      { OR: [{ name: { contains: 'hp', mode: 'insensitive' } }, { sku: { contains: 'hp', mode: 'insensitive' } }] },
      { OR: [{ name: { contains: '840', mode: 'insensitive' } }, { sku: { contains: '840', mode: 'insensitive' } }] },
    ] })
    expect(wordsWhere('  ', ['name'])).toBeNull()
  })
})
