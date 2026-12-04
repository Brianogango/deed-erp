/**
 * Forgiving search for things people pick while typing (products above all).
 *
 * Suggestions appear as soon as what you have typed so far fits:
 * - every word you type must fit somewhere, in any order: "840 hp" finds
 *   "HP EliteBook 840 G5";
 * - a word can be the start or any part of a word: "elite" finds EliteBook;
 * - spaces and separators do not matter: "840g5", "elitebook840" and
 *   "HP-840" all find "HP EliteBook 840 G5";
 * - small typos in words of four letters or more are forgiven: "elitbook",
 *   "lenvo", "thinkpda". Numbers are never guessed: "850" does not find 840.
 *
 * Results are ranked: whole-word and start-of-name hits first, typo hits last.
 * Pure.
 */

const lower = (v: unknown) => String(v ?? '').toLowerCase()
const compact = (v: string) => v.replace(/[^\p{L}\p{N}]+/gu, '')
const tokens = (v: string) => v.split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** Typed words; "hp-840" counts as "hp" and "840". */
export function queryWords(query: unknown): string[] {
  return tokens(lower(query))
}

/** Edit distance with swaps counted as one ("thinkpda" → "thinkpad"), stopping past `max`. */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  const prev2 = new Array(b.length + 1).fill(0)
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let rowMin = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1)
      cur.push(v)
      if (v < rowMin) rowMin = v
    }
    for (let j = 0; j <= b.length; j++) prev2[j] = prev[j]
    prev = cur
    if (rowMin > max) return max + 1
  }
  return prev[b.length]
}

/** A typed word that is a slightly misspelt word, or the start of one, in the text. */
function typoFits(word: string, textTokens: string[]): boolean {
  if (word.length < 4 || /\d/.test(word)) return false
  const max = word.length >= 7 ? 2 : 1
  return textTokens.some(t => {
    if (/^\d+$/.test(t) || t.length < word.length - max) return false
    // The whole word, or its start while still typing ("elitbo" → "elitebook").
    for (let len = Math.max(1, word.length - max); len <= Math.min(t.length, word.length + max); len++) {
      if (editDistance(word, t.slice(0, len), max) <= max) return true
    }
    return false
  })
}

/**
 * How well `query` fits `text` (higher is better), or null when it does not.
 * `primary` (usually the name) earns a bonus when it starts with the query.
 */
export function searchScore(query: unknown, text: unknown, primary?: unknown): number | null {
  const words = queryWords(query)
  if (!words.length) return 0
  const hay = lower(text)
  const squeezed = compact(hay)
  const hayTokens = tokens(hay)
  let score = 0
  for (const word of words) {
    const bare = word
    if (hayTokens.includes(bare)) score += 6
    else if (hayTokens.some(t => t.startsWith(bare))) score += 5
    else if (hay.includes(word)) score += 4
    else if (squeezed.includes(bare)) score += 3
    else if (typoFits(bare, hayTokens)) score += 1
    else return null
  }
  const name = compact(lower(primary ?? ''))
  const all = compact(words.join(''))
  if (name && all) {
    if (name === all) score += 20
    else if (name.startsWith(all)) score += 10
  }
  return score
}

export const searchFits = (query: unknown, text: unknown) => searchScore(query, text) !== null

/** The items that fit, best first; ties keep their original order. */
export function rankBySearch<T>(items: T[], query: unknown, textOf: (item: T) => unknown, primaryOf?: (item: T) => unknown): T[] {
  if (!queryWords(query).length) return items
  return items
    .map((item, i) => ({ item, i, s: searchScore(query, textOf(item), primaryOf?.(item)) }))
    .filter((x): x is { item: T; i: number; s: number } => x.s !== null)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map(x => x.item)
}

/** The text a product is found by. */
export function productSearchText(p: {
  name?: string | null; sku?: string | null; barcode?: string | null; modelNumber?: string | null
  brand?: string | null; category?: string | null
}): string {
  return [p.name, p.sku, p.barcode, p.modelNumber, p.brand, p.category].filter(Boolean).join(' ')
}

/**
 * The database version for server searches: every typed word must appear in
 * one of the fields, in any order ("hp 840" finds "HP EliteBook 840 G5").
 * Typos cannot be forgiven here; screens that load the list re-rank locally.
 */
export function wordsWhere(query: unknown, fields: string[]): { AND: Array<{ OR: Array<Record<string, { contains: string; mode: 'insensitive' }>> }> } | null {
  const words = queryWords(query).slice(0, 8)
  if (!words.length) return null
  return { AND: words.map(w => ({ OR: fields.map(f => ({ [f]: { contains: w, mode: 'insensitive' as const } })) })) }
}
