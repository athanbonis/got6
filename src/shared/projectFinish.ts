import { isRecord } from "./guards.js"
import type { SpaceFinish, SpacePr } from "./types.js"

// The owner's "Finished" and "Keep" on a project with nothing running, as the shell view shows it. Pure.

const MAX_SEEN = 200
const MAX_URL = 300

// The PR addresses the owner's page showed; null when it is not such a list.
export function parseSeen(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_SEEN) return null
  return value.every((url): url is string => typeof url === "string" && url.length <= MAX_URL && url.startsWith("https://")) ? [...new Set(value)] : null
}

// A stored or sent answer; null for anything else.
export function parseFinish(value: unknown): SpaceFinish | null {
  if (!isRecord(value) || (value.said !== "finished" && value.said !== "keep")) return null
  const seen = parseSeen(value.seen)
  return seen === null ? null : { said: value.said, seen }
}

const allIn = (prs: readonly SpacePr[], finish: SpaceFinish): boolean => prs.every((pr) => finish.seen.includes(pr.url))

// Marked finished, and no PR came since. New agents, plans and follow-ups take the answer off on the server.
export function isFinished(prs: readonly SpacePr[], finish: SpaceFinish | undefined): boolean {
  return finish?.said === "finished" && allIn(prs, finish)
}

export function allMerged(prs: readonly SpacePr[]): boolean {
  return prs.length > 0 && prs.every((pr) => pr.state === "merged")
}

// Ask "Finished?": everything is merged, and the owner did not say Keep to these same PRs.
export function asksFinished(prs: readonly SpacePr[], finish: SpaceFinish | undefined): boolean {
  return allMerged(prs) && !(finish?.said === "keep" && allIn(prs, finish))
}
