import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { readOptional, writeAtomically } from "../core/folders.js"
import type { PrSnapshot } from "./prEvents.js"

// The last look at each PR, pr-snapshots.json in the data folder, so a change made while Got6 was down is told once. Agent-neutral.

export const PR_SNAPSHOTS_FILE = "pr-snapshots.json"
// The file's format version. Bump it when the parser or the snapshot shape changes; an older or unversioned file is dropped, so the first poll only saves a new baseline.
export const PR_SNAPSHOT_VERSION = 3
// Version 2 counted every comment from the gh login as quiet; its snapshots are kept without those counts, so the first
// look after the update tells no comments (not known) but still tells state and check changes.
const QUIET_BY_LOGIN_VERSION = 2

export interface PrSnapshotStore {
  initial: ReadonlyMap<string, PrSnapshot>
  save: (all: ReadonlyMap<string, PrSnapshot>) => void
}

const STATES = new Set(["open", "merged", "closed"])
const RESULTS = new Set(["pass", "fail", "running"])
const isText = (value: unknown): value is string => typeof value === "string"
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0

function isSnapshot(value: unknown): value is PrSnapshot {
  if (!isRecord(value)) return false
  const { state, draft, merge, review, head, reviews, comments, inline, checks } = value
  return (
    (value.title === undefined || isText(value.title)) && isText(state) && STATES.has(state) && typeof draft === "boolean" && isText(merge) && isText(review) && isText(head) && isCount(comments) && isCount(inline) && (value.quietComments === undefined || isCount(value.quietComments)) && (value.quietInline === undefined || isCount(value.quietInline)) &&
    Array.isArray(reviews) && reviews.every((one) => isRecord(one) && isText(one.author) && isText(one.state) && isText(one.commit) && isText(one.at)) &&
    Array.isArray(checks) && checks.every((one) => isRecord(one) && isText(one.name) && isText(one.result) && RESULTS.has(one.result))
  )
}

export const serializeSnapshots = (all: ReadonlyMap<string, PrSnapshot>): string => JSON.stringify({ version: PR_SNAPSHOT_VERSION, prs: Object.fromEntries(all) })

// A missing or broken file, a file of another version, or a bad entry, is simply not known: no events, no crash.
export function parseSnapshotFile(raw: string | null): Map<string, PrSnapshot> {
  const found = new Map<string, PrSnapshot>()
  try {
    const parsed: unknown = JSON.parse(raw ?? "")
    if (!isRecord(parsed) || !isRecord(parsed.prs) || (parsed.version !== PR_SNAPSHOT_VERSION && parsed.version !== QUIET_BY_LOGIN_VERSION)) return found
    const old = parsed.version === QUIET_BY_LOGIN_VERSION
    for (const [key, value] of Object.entries(parsed.prs)) {
      if (!isSnapshot(value)) continue
      if (!old) found.set(key, value)
      else {
        const { quietComments: _comments, quietInline: _inline, ...rest } = value
        found.set(key, rest)
      }
    }
  } catch {
    // Nothing known.
  }
  return found
}

export async function openPrSnapshots(dir: string): Promise<PrSnapshotStore> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, PR_SNAPSHOTS_FILE)
  const initial = parseSnapshotFile(await readOptional(file))
  let queue: Promise<unknown> = Promise.resolve()
  return {
    initial,
    // In order, one at a time; a failed write is dropped (the next save carries everything).
    save: (all) => {
      const text = serializeSnapshots(all)
      queue = queue.then(() => writeAtomically(file, text)).catch(() => undefined)
    },
  }
}
