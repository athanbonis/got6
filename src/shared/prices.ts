// A static price table, US dollars per million tokens, from https://platform.claude.com/docs/en/about-claude/pricing
// (checked 21 Dec 2026). Dollars made from it are always an ESTIMATE: list prices, no discounts, and the cache write rate is
// a guess (see CacheWrite). Agent-neutral: a model that is not in the table has no price, and shows no dollars.

export interface Price {
  input: number
  output: number
  cacheRead: number
  // Cache writes, by lifetime.
  write5m: number
  write1h: number
}

export type CacheWrite = "5m" | "1h"

// Matched on the family and version in the model's id or label ("claude-opus-5-5[1m]", "Opus 5.5" both give opus 5.5).
const PRICES: ReadonlyArray<readonly [family: string, version: string, Price]> = [
  ["fable", "5.2", { input: 8, write5m: 10, write1h: 16, cacheRead: 0.2, output: 40 }],
  ["fable", "5.1", { input: 10, write5m: 12.5, write1h: 20, cacheRead: 0.25, output: 50 }],
  ["fable", "5", { input: 10, write5m: 12.5, write1h: 20, cacheRead: 1, output: 50 }],
  ["opus", "5.6", { input: 4, write5m: 5, write1h: 8, cacheRead: 0.2, output: 20 }],
  ["opus", "5.5", { input: 4, write5m: 5, write1h: 8, cacheRead: 0.2, output: 20 }],
  ["opus", "5", { input: 5, write5m: 6.25, write1h: 10, cacheRead: 0.5, output: 25 }],
  ["opus", "4.8", { input: 5, write5m: 6.25, write1h: 10, cacheRead: 0.5, output: 25 }],
  ["opus", "4.7", { input: 5, write5m: 6.25, write1h: 10, cacheRead: 0.5, output: 25 }],
  ["opus", "4.6", { input: 5, write5m: 6.25, write1h: 10, cacheRead: 0.5, output: 25 }],
  ["opus", "4.5", { input: 5, write5m: 6.25, write1h: 10, cacheRead: 0.5, output: 25 }],
  ["sonnet", "5.6", { input: 2, write5m: 2.5, write1h: 4, cacheRead: 0.1, output: 10 }],
  ["sonnet", "5.5", { input: 2, write5m: 2.5, write1h: 4, cacheRead: 0.1, output: 10 }],
  ["sonnet", "5", { input: 2, write5m: 2.5, write1h: 4, cacheRead: 0.2, output: 10 }],
  ["sonnet", "4.6", { input: 3, write5m: 3.75, write1h: 6, cacheRead: 0.3, output: 15 }],
  ["sonnet", "4.5", { input: 3, write5m: 3.75, write1h: 6, cacheRead: 0.3, output: 15 }],
  // Haiku 5.5 is cheaper up to 100k tokens of prompt and dearer past it; the lower rows are used (an underestimate for long prompts).
  ["haiku", "5.5", { input: 0.1, write5m: 0.125, write1h: 0.2, cacheRead: 0.01, output: 0.5 }],
  ["haiku", "4.5", { input: 1, write5m: 1.25, write1h: 2, cacheRead: 0.1, output: 5 }],
]

const MODEL = /(fable|opus|sonnet|haiku)[^a-z0-9]*(\d+)(?:[^a-z0-9]+(\d+))?/

// The price of a model id or label; null when it is unknown or names no version ("opus" alone).
export function priceOf(model: string | null | undefined): Price | null {
  if (typeof model !== "string") return null
  const found = MODEL.exec(model.toLowerCase())
  if (found === null) return null
  const version = found[3] === undefined || found[3].length > 1 ? found[2]! : `${found[2]}.${found[3]}`
  return PRICES.find(([family, known]) => family === found[1] && known === version)?.[2] ?? null
}

// A bare family name ("sonnet", an alias for its newest model): that family's newest price; else as priceOf.
export function priceOfAlias(model: string | null | undefined): Price | null {
  const exact = priceOf(model)
  if (exact !== null || typeof model !== "string") return exact
  const family = model.trim().toLowerCase()
  return PRICES.find(([name]) => name === family)?.[2] ?? null
}

export interface Tokens {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

// Dollars for these tokens; an estimate.
export function estimateUsd(price: Price, tokens: Tokens, write: CacheWrite): number {
  const rate = write === "1h" ? price.write1h : price.write5m
  return (tokens.input * price.input + tokens.output * price.output + tokens.cacheRead * price.cacheRead + tokens.cacheWrite * rate) / 1_000_000
}

// "$0.43", "$0.0042", "$12.40"
export function dollars(usd: number): string {
  if (usd > 0 && usd < 0.01) return `$${usd.toFixed(4)}`
  return `$${usd.toFixed(2)}`
}
