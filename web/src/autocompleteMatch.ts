// Prefix first, then camel-hump ("CIMOPC"), then loose letters; ranked by recency and frequency.
export type MatchKind = "prefix" | "hump" | "loose"

export interface Entry {
  text: string
  lower: string
  // Lower-case first letters of each hump: CustomerInfo.ManualOpenPortCalls -> "cimopc".
  initials: string
  starts: Uint8Array
  kind: "chat" | "agent" | "space" | "repo" | "ticket"
  count: number
  last: number
  // False for kebab words seen once in prose; they only count after a second sighting.
  strong: boolean
}

export interface Hit {
  entry: Entry
  match: MatchKind
}

const BASE: Record<MatchKind, number> = { prefix: 30, hump: 20, loose: 10 }
const MAX_HUMP_TEXT = 80
const MIN_LOOSE = 4
// Hump and loose tiers look at this many of the newest candidates at most, which keeps a keystroke under budget on huge repos.
const MAX_SCAN = 4000

const isUpper = (c: number): boolean => c >= 65 && c <= 90
const isDigit = (c: number): boolean => c >= 48 && c <= 57
const isLowerOrDigit = (c: number): boolean => (c >= 97 && c <= 122) || isDigit(c)
const isSeparator = (c: number): boolean => c === 46 || c === 95 || c === 45 || c === 47

// 1 where a hump starts: the first letter, after . _ - /, at a capital after a lower-case letter or digit, or at a number.
export function humpStarts(text: string): Uint8Array {
  const starts = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    const p = i === 0 ? 0 : text.charCodeAt(i - 1)
    starts[i] = i === 0 || isSeparator(p) || (isUpper(c) && isLowerOrDigit(p)) || (isDigit(c) && !isDigit(p)) ? 1 : 0
  }
  return starts
}

export function initialsOf(text: string): string {
  const starts = humpStarts(text)
  let out = ""
  for (let i = 0; i < text.length; i++) if (starts[i] === 1) out += text[i].toLowerCase()
  return out
}

function isSubsequence(query: string, text: string): boolean {
  let at = 0
  for (let i = 0; i < text.length && at < query.length; i++) if (text.charCodeAt(i) === query.charCodeAt(at)) at++
  return at === query.length
}

// Each query letter is at a hump start, or follows the previous match inside the same hump.
function humpMatch(query: string, entry: Entry): boolean {
  const { lower, starts } = entry
  if (lower.length > MAX_HUMP_TEXT) return false
  const go = (qi: number, si: number, inHump: boolean): boolean => {
    if (qi === query.length) return true
    for (let j = si; j < lower.length; j++) {
      if (lower.charCodeAt(j) !== query.charCodeAt(qi)) continue
      if ((j === si && inHump) || starts[j] === 1) if (go(qi + 1, j + 1, true)) return true
    }
    return false
  }
  return go(0, 0, false)
}

// What a search needs: entries grouped by their first letter and by the letters that start a hump.
export interface Lookup {
  byFirst: ReadonlyMap<string, readonly Entry[]>
  byInitial: ReadonlyMap<string, readonly Entry[]>
  clock: number
}

function score(entry: Entry, base: number, clock: number): number {
  return base + Math.log2(1 + entry.count) + 2 * (entry.last / Math.max(clock, 1))
}

// The best entry for what is typed, tier by tier: a prefix match beats a camel-hump one, which beats loose letters.
// Entries equal to the query are skipped. Each tier looks only at entries that can fit, so a keystroke stays cheap.
export function bestMatch(query: string, lookup: Lookup, kinds?: readonly Entry["kind"][]): Hit | null {
  const q = query.toLowerCase()
  const usable = (entry: Entry): boolean => entry.text !== query && (entry.strong || entry.count >= 2) && (kinds === undefined || kinds.includes(entry.kind))
  const tiers: { kind: MatchKind; pool: readonly Entry[] | undefined; fits: (entry: Entry) => boolean }[] = [
    { kind: "prefix", pool: lookup.byFirst.get(q[0]), fits: (entry) => entry.lower.startsWith(q) },
    { kind: "hump", pool: q.length >= 2 ? lookup.byInitial.get(q[0]) : undefined, fits: (entry) => isSubsequence(q, entry.lower) && humpMatch(q, entry) },
    { kind: "loose", pool: q.length >= MIN_LOOSE ? lookup.byFirst.get(q[0]) : undefined, fits: (entry) => isSubsequence(q, entry.lower) },
  ]
  for (const tier of tiers) {
    let top: Entry | null = null
    let topScore = -Infinity
    const pool = tier.pool ?? []
    const floor = tier.kind === "prefix" ? 0 : Math.max(0, pool.length - MAX_SCAN)
    for (let at = pool.length - 1; at >= floor; at--) {
      const entry = pool[at]
      if (!usable(entry) || !tier.fits(entry)) continue
      const value = score(entry, BASE[tier.kind], lookup.clock)
      if (value > topScore) {
        top = entry
        topScore = value
      }
    }
    if (top !== null) return { entry: top, match: tier.kind }
  }
  return null
}
