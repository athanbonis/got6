import { estimateUsd, priceOf, type CacheWrite } from "../../shared/prices.js"
import { stepOfLine } from "../messages/activityLog.js"

// Dollars (an ESTIMATE, from the static price table) next to the tokens, the lead's last turn, and tokens per merged PR.
// Agent-neutral; reads the same usage lines as tokenReadout.

export interface DetailRecord {
  paneId: string
  // Epoch ms.
  at: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

function count(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0
}

export function detailRecordsOf(paneId: string, lines: readonly string[]): DetailRecord[] {
  const out: DetailRecord[] = []
  for (const raw of lines) {
    if (!raw.includes('"usage"')) continue
    const line = stepOfLine(raw)
    if (line === null || line.step.kind !== "usage") continue
    const at = Date.parse(line.at)
    if (!Number.isFinite(at)) continue
    const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens } = line.step
    out.push({ paneId, at, input: count(inputTokens), output: count(outputTokens), cacheRead: count(cacheReadTokens), cacheWrite: count(cacheWriteTokens) })
  }
  return out
}

export interface CostTurn {
  at: number
  // Fresh tokens: input plus output.
  fresh: number
  cacheRead: number
  cacheWrite: number
  // null when the lead's model has no price.
  usd: number | null
}

export interface CostPeriod {
  // Estimated dollars over the agents whose model has a price; null when none has.
  usd: number | null
  // Some agents were left out for lack of a price.
  partial: boolean
}

export interface CostReadout {
  // The lead's latest turn; null when there is none.
  leadTurn: CostTurn | null
  today: CostPeriod
  week: CostPeriod
  // Fresh tokens over 7 days per merged PR; null when unknown or none merged.
  perMergedPr: { tokensPerPr: number; prs: number; tokens: number } | null
  // Always "estimate": the figures use list prices and a guessed cache write rate.
  label: "estimate"
}

export interface CostInput {
  records: readonly DetailRecord[]
  leadPaneId: string | null
  // The model id or label of an agent now; null when unknown (a closed agent).
  modelOf: (paneId: string) => string | null
  // The cache lifetime asked for; decides the write rate.
  cacheTtl: CacheWrite
  // Merged PRs the week's work reached; null when it could not be told.
  mergedPrs: number | null
  now: number
}

function startOfDay(now: number, back: number): number {
  const d = new Date(now)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime()
}

const fresh = (record: DetailRecord): number => record.input + record.output

// Estimated dollars over the records that have a price; the rest make it partial.
export function periodCost(records: readonly DetailRecord[], modelOf: (paneId: string) => string | null, cacheTtl: CacheWrite): CostPeriod {
  let usd = 0
  let any = false
  let partial = false
  for (const record of records) {
    const price = priceOf(modelOf(record.paneId))
    if (price === null) partial = true
    else {
      usd += estimateUsd(price, record, cacheTtl)
      any = true
    }
  }
  return { usd: any ? usd : null, partial }
}

export function costReadout(input: CostInput): CostReadout {
  const priced = (record: DetailRecord): number | null => {
    const price = priceOf(input.modelOf(record.paneId))
    return price === null ? null : estimateUsd(price, record, input.cacheTtl)
  }
  const period = (from: number): CostPeriod => periodCost(input.records.filter((record) => record.at >= from && record.at <= input.now), input.modelOf, input.cacheTtl)
  const mine = input.leadPaneId === null ? [] : input.records.filter((record) => record.paneId === input.leadPaneId && record.at <= input.now)
  const last = mine.reduce<DetailRecord | null>((best, record) => (best === null || record.at >= best.at ? record : best), null)
  const weekFrom = startOfDay(input.now, 6)
  const weekTokens = input.records.filter((record) => record.at >= weekFrom && record.at <= input.now).reduce((sum, record) => sum + fresh(record), 0)
  return {
    leadTurn: last === null ? null : { at: last.at, fresh: fresh(last), cacheRead: last.cacheRead, cacheWrite: last.cacheWrite, usd: priced(last) },
    today: period(startOfDay(input.now, 0)),
    week: period(weekFrom),
    perMergedPr: input.mergedPrs === null || input.mergedPrs <= 0 ? null : { tokensPerPr: Math.round(weekTokens / input.mergedPrs), prs: input.mergedPrs, tokens: weekTokens },
    label: "estimate",
  }
}

export interface MergedPlace {
  org: string
  repo: string
  branch: string
}

// The number of distinct branches that are merged, among agents active since from. checkOf: true merged, false not, null unknown.
export async function countMergedPrs(summaries: readonly { lastAt: number; places: readonly MergedPlace[] }[], from: number, checkOf: (place: MergedPlace) => Promise<boolean | null>): Promise<number> {
  const keys = new Map<string, MergedPlace>()
  for (const summary of summaries) {
    if (summary.lastAt < from) continue
    for (const place of summary.places) keys.set(`${place.org}/${place.repo}#${place.branch}`, place)
  }
  const results = await Promise.all([...keys.values()].map((place) => checkOf(place).catch(() => null)))
  return results.filter((merged) => merged === true).length
}

// Merged stays merged; a "not yet" is asked again after this long, so a poll does not call gh for every branch each time.
export const NOT_MERGED_RECHECK_MS = 10 * 60_000

export function cachedMergeCheck(check: (place: MergedPlace) => Promise<boolean | null>, now: () => number): (place: MergedPlace) => Promise<boolean | null> {
  const known = new Map<string, { merged: boolean | null; at: number }>()
  return async (place) => {
    const key = `${place.org}/${place.repo}#${place.branch}`
    const hit = known.get(key)
    if (hit !== undefined && (hit.merged === true || now() - hit.at < NOT_MERGED_RECHECK_MS)) return hit.merged
    const merged = await check(place)
    known.set(key, { merged, at: now() })
    return merged
  }
}
