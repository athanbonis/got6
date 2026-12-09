import type { ReplyTraffic } from "./leadReplies.js"

// Counts of the lead's read_reply on replies that carry a digest block, so the re-fetch rate can be measured. In memory.

export interface ReplyTrafficCounts {
  digestReads: number
  refetches: number
  // refetches / (digestReads + refetches); null before any read.
  refetchRate: number | null
}

export interface ReplyTrafficCounter extends ReplyTraffic {
  counts(): ReplyTrafficCounts
}

export function createReplyTraffic(): ReplyTrafficCounter {
  let digestReads = 0
  let refetches = 0
  return {
    digestRead: () => void (digestReads += 1),
    refetch: () => void (refetches += 1),
    counts: () => ({ digestReads, refetches, refetchRate: digestReads + refetches === 0 ? null : refetches / (digestReads + refetches) }),
  }
}
