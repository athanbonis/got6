import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import type { LimitWindow } from "../../shared/types.js"
import { readBoundedFile, writeAtomically } from "../core/folders.js"

// The last known plan limits per account, kept so usage shows as soon as the app opens.
export interface SavedLimits {
  agentType: string
  // The account label; absent in files from before accounts, where the agent type names it.
  owner?: string | null
  fiveHour: LimitWindow | null
  sevenDay: LimitWindow | null
  at: number
}

export interface LimitsFile {
  load(): Promise<SavedLimits[]>
  // Writes in order; a failed write is logged and dropped.
  save(accounts: readonly SavedLimits[]): void
  // Settles once every save asked for so far is done.
  flushed(): Promise<void>
}

const LIMITS_FILE = "limits.json"
const MAX_BYTES = 16 * 1024
const MAX_TYPE_LENGTH = 200
export const MAX_SAVED_ACCOUNTS = 20

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

function parseWindow(value: unknown): LimitWindow | null | undefined {
  if (value === null) return null
  if (!isRecord(value) || !isFiniteNumber(value.percent) || !isFiniteNumber(value.resetsAt)) return undefined
  return { percent: value.percent, resetsAt: value.resetsAt }
}

function isShortString(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_TYPE_LENGTH
}

function parseEntry(value: unknown): SavedLimits | null {
  if (!isRecord(value) || !isShortString(value.agentType) || !isFiniteNumber(value.at)) return null
  const fiveHour = parseWindow(value.fiveHour)
  const sevenDay = parseWindow(value.sevenDay)
  if (fiveHour === undefined || sevenDay === undefined) return null
  const base = { agentType: value.agentType, fiveHour, sevenDay, at: value.at }
  if (value.owner === undefined) return base
  return value.owner === null || isShortString(value.owner) ? { ...base, owner: value.owner } : null
}

// Reads both the list format and the older single entry; anything malformed reads as nothing.
export function parseSavedLimits(text: string | null): SavedLimits[] {
  if (text === null) return []
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return []
  }
  if (isRecord(value) && Array.isArray(value.accounts)) {
    const entries = value.accounts.slice(0, MAX_SAVED_ACCOUNTS).map(parseEntry)
    return entries.every((entry) => entry !== null) ? entries.filter((entry) => entry !== null) : []
  }
  const single = parseEntry(value)
  return single === null ? [] : [single]
}

export function openLimitsFile(dir: string): LimitsFile {
  const file = path.join(dir, LIMITS_FILE)
  let queue: Promise<void> = Promise.resolve()
  return {
    load: async () => parseSavedLimits(await readBoundedFile(file, MAX_BYTES)),
    save(accounts) {
      const text = JSON.stringify({ accounts: accounts.slice(0, MAX_SAVED_ACCOUNTS) })
      queue = queue
        .then(() => writeAtomically(file, text))
        .catch((error: unknown) => console.error(`Could not save usage limits: ${error instanceof Error ? error.message : String(error)}`))
    },
    flushed: () => queue,
  }
}
