import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { readOptional, writeAtomically } from "../core/folders.js"

// An agent session Got6 started itself, without a terminal. The ids are Got6's own.
export interface EngineSession {
  paneId: string
  tabId: string
  workspaceId: string
  spaceLabel: string
  name: string
  agentType: string
  cwd: string
  sessionId: string | null
  // Earlier sessions a fresh start ended, oldest first; they stay resumable. Left out when none.
  shifts?: Shift[]
}

// endedAt: epoch ms. kind and provider: where it ran (a provider id, or null for the kind's own login); left out by older
// versions, which then count as the session's own kind on its own login.
export interface Shift {
  sessionId: string
  endedAt: number
  kind?: string
  provider?: string | null
}

export const MAX_SHIFTS = 20

function isShift(value: unknown): value is Shift {
  return isRecord(value) && typeof value.sessionId === "string" && typeof value.endedAt === "number" && (value.kind === undefined || typeof value.kind === "string") && (value.provider === undefined || value.provider === null || typeof value.provider === "string")
}

// A hand-edited shift list that does not parse is dropped, the session kept.
function withValidShifts(session: EngineSession): EngineSession {
  const { shifts, ...rest } = session
  return Array.isArray(shifts) && shifts.every(isShift) && shifts.length > 0 ? { ...rest, shifts: shifts.slice(-MAX_SHIFTS) } : rest
}

// Where a fresh start goes: another kind, and an earlier session of it to resume (taken out of the shifts) instead of none.
// provider: where the ended session ran, kept on its shift.
export interface FreshTo {
  kind?: string
  resumeId?: string | null
  provider?: string | null
}

// The session a fresh start leaves: no session yet (or the one resumed), the ended one kept as a shift with where it ran.
export function freshSession(session: EngineSession, endedAt: number, to: FreshTo = {}): EngineSession {
  const resumeId = to.resumeId ?? null
  const kept = (session.shifts ?? []).filter((shift) => shift.sessionId !== resumeId)
  const ended: Shift[] = session.sessionId === null ? [] : [{ sessionId: session.sessionId, endedAt, ...(to.kind === undefined && to.provider === undefined ? {} : { kind: session.agentType, provider: to.provider ?? null }) }]
  const shifts = [...kept, ...ended].slice(-MAX_SHIFTS)
  const { shifts: _old, ...rest } = session
  return { ...rest, agentType: to.kind ?? session.agentType, sessionId: resumeId, ...(shifts.length === 0 ? {} : { shifts }) }
}

export interface EngineSessions {
  list(): EngineSession[]
  // A session with the same pane id is replaced.
  add(session: EngineSession): Promise<void>
  remove(paneId: string): Promise<void>
}

export const MAX_ENGINE_SESSIONS = 200
const SESSIONS_FILE = "engine-sessions.json"

function isEngineSession(value: unknown): value is EngineSession {
  return (
    isRecord(value) &&
    typeof value.paneId === "string" &&
    typeof value.tabId === "string" &&
    typeof value.workspaceId === "string" &&
    typeof value.spaceLabel === "string" &&
    typeof value.name === "string" &&
    typeof value.agentType === "string" &&
    typeof value.cwd === "string" &&
    (value.sessionId === null || typeof value.sessionId === "string")
  )
}

export function parseEngineSessions(raw: string | null): EngineSession[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? "")
    return Array.isArray(parsed) ? parsed.filter(isEngineSession).map(withValidShifts).slice(-MAX_ENGINE_SESSIONS) : []
  } catch {
    return []
  }
}

// A small list kept in memory, written whole on each change, one write at a time.
function createRecordList<T>(keyOf: (item: T) => string, persist: (text: string) => Promise<void>, initial: T[]) {
  let items = initial
  let queue: Promise<unknown> = Promise.resolve()
  const update = (change: (current: T[]) => T[]): Promise<void> => {
    const write = async (): Promise<void> => {
      const next = change(items)
      await persist(JSON.stringify(next))
      items = next
    }
    const next = queue.then(write)
    queue = next.catch(() => undefined)
    return next
  }
  return {
    list: (): T[] => [...items],
    add: (item: T): Promise<void> => update((current) => [...current.filter((s) => keyOf(s) !== keyOf(item)), item].slice(-MAX_ENGINE_SESSIONS)),
    remove: (key: string): Promise<void> => update((current) => current.filter((s) => keyOf(s) !== key)),
  }
}

export function createMemoryEngineSessions(persist: (text: string) => Promise<void> = async () => undefined, initial: EngineSession[] = []): EngineSessions {
  return createRecordList((session: EngineSession) => session.paneId, persist, initial)
}

export async function openEngineSessions(dir: string): Promise<EngineSessions> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, SESSIONS_FILE)
  return createMemoryEngineSessions((text) => writeAtomically(file, text), parseEngineSessions(await readOptional(file)))
}

// A space Got6 made for its own agents; it lasts with no agent in it.
export interface EngineSpaceRecord {
  id: string
  label: string
}

export interface EngineSpaces {
  list(): EngineSpaceRecord[]
  // A space with the same id is replaced.
  add(space: EngineSpaceRecord): Promise<void>
  remove(id: string): Promise<void>
}

const SPACES_FILE = "engine-spaces.json"

export function parseEngineSpaces(raw: string | null): EngineSpaceRecord[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? "")
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((value) => (isRecord(value) && typeof value.id === "string" && typeof value.label === "string" ? [{ id: value.id, label: value.label }] : [])).slice(-MAX_ENGINE_SESSIONS)
  } catch {
    return []
  }
}

export function createMemoryEngineSpaces(persist: (text: string) => Promise<void> = async () => undefined, initial: EngineSpaceRecord[] = []): EngineSpaces {
  return createRecordList((space: EngineSpaceRecord) => space.id, persist, initial)
}

export async function openEngineSpaces(dir: string): Promise<EngineSpaces> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, SPACES_FILE)
  return createMemoryEngineSpaces((text) => writeAtomically(file, text), parseEngineSpaces(await readOptional(file)))
}
