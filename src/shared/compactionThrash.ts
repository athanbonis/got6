// Compacting this often means the context refills as fast as it is cut: two compactions within ten minutes.
export const COMPACT_THRASH_COUNT = 2
export const COMPACT_THRASH_MS = 10 * 60_000

// True when at least COMPACT_THRASH_COUNT of the compaction times (epoch ms) fall within COMPACT_THRASH_MS before now.
export function compactionThrash(times: readonly number[], now: number): boolean {
  return times.filter((at) => at <= now && now - at <= COMPACT_THRASH_MS).length >= COMPACT_THRASH_COUNT
}
