import { randomBytes } from "node:crypto"
import { mkdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { checkPersonInput, MAX_PEOPLE, type Person, type PersonInput, type SpaceAccess } from "../../shared/people.js"
import { isPermissionMode, type PermissionMode } from "../../shared/permissionMode.js"
import { readOptional, writeAtomically } from "../core/folders.js"

// People: people.json (people and their live jobs; an old `enabled` field is ignored), people/<id>/memory.md and people/<id>/jobs/<date>.md in the data folder.
// Nothing else reads these files; deleting them returns Got6 to how it was.

export interface PersonJob {
  paneId: string
  personId: string
  workspaceId: string
  access: SpaceAccess
  mode: PermissionMode
  // Epoch ms when the job was set up, before its agent started.
  at: number
  // ISO time the handoff was asked for; its reply is the first one after it.
  handoffAskedAt?: string
  handedOff?: boolean
}

// What the engine applies to a job's agent at each start and resume; null for a plain agent.
export function jobLimits(job: PersonJob | undefined): { mode: PermissionMode; readOnly: boolean } | null {
  return job ? { mode: job.mode, readOnly: job.access === "read" } : null
}

export type PersonChange = { ok: true; person: Person } | { ok: false; error: "not_found" | "name_taken" | "too_many" }

export interface People {
  list(): Person[]
  get(id: string): Person | undefined
  add(input: PersonInput): Promise<PersonChange>
  update(id: string, input: PersonInput): Promise<PersonChange>
  // The memory file stays on disk; only the record goes.
  remove(id: string): Promise<boolean>
  // "" when there is none yet.
  memory(id: string): Promise<string>
  setMemory(id: string, text: string): Promise<void>
  keepJobNotebook(id: string, date: string, text: string): Promise<void>
  job(paneId: string): PersonJob | undefined
  jobs(): PersonJob[]
  addJob(job: PersonJob): Promise<void>
  updateJob(paneId: string, change: Partial<PersonJob>): Promise<void>
  removeJobs(paneIds: readonly string[]): Promise<void>
}

interface Data {
  people: Person[]
  jobs: PersonJob[]
}

const PEOPLE_FILE = "people.json"
const EMPTY: Data = { people: [], jobs: [] }

function parseJob(value: unknown): PersonJob | null {
  if (!isRecord(value)) return null
  const { paneId, personId, workspaceId, access, mode, at, handoffAskedAt, handedOff } = value
  if (typeof paneId !== "string" || typeof personId !== "string" || typeof workspaceId !== "string" || typeof at !== "number") return null
  if ((access !== "read" && access !== "edit") || !isPermissionMode(mode)) return null
  return { paneId, personId, workspaceId, access, mode, at, ...(typeof handoffAskedAt === "string" ? { handoffAskedAt } : {}), ...(handedOff === true ? { handedOff } : {}) }
}

export function parsePeople(raw: string | null): Data {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw ?? "")
  } catch {
    return EMPTY
  }
  if (!isRecord(parsed)) return EMPTY
  const people: Person[] = []
  for (const value of Array.isArray(parsed.people) ? parsed.people : []) {
    const input = checkPersonInput(value)
    if (input === null || !isRecord(value) || typeof value.id !== "string" || !/^[a-f0-9]{12}$/.test(value.id)) continue
    if (!people.some((person) => person.id === value.id || person.name.toLowerCase() === input.name.toLowerCase())) people.push({ id: value.id, ...input })
  }
  const jobs = (Array.isArray(parsed.jobs) ? parsed.jobs : []).flatMap((value) => parseJob(value) ?? [])
  return { people: people.slice(0, MAX_PEOPLE), jobs }
}

function nameTaken(people: readonly Person[], name: string, except: string | null): boolean {
  return people.some((person) => person.id !== except && person.name.toLowerCase() === name.toLowerCase())
}

export interface PeopleFiles {
  load(): Promise<string | null>
  save(text: string): Promise<void>
  readMemory(id: string): Promise<string | null>
  writeMemory(id: string, text: string): Promise<void>
  // Removes the person's whole folder; nothing there outlives them.
  deleteMemory(id: string): Promise<void>
  // Keeps a job's notebook as jobs/<date>.md in the person's folder; a second one that day gets -2, -3 and so on.
  writeJobNotebook(id: string, date: string, text: string): Promise<void>
}

const MAX_SAME_DAY = 50

export function diskPeopleFiles(dir: string): PeopleFiles {
  const file = path.join(dir, PEOPLE_FILE)
  const memoryFile = (id: string): string => path.join(dir, "people", id, "memory.md")
  return {
    load: () => readOptional(file),
    save: (text) => writeAtomically(file, text),
    readMemory: (id) => readOptional(memoryFile(id)),
    async writeMemory(id, text) {
      await mkdir(path.dirname(memoryFile(id)), { recursive: true })
      await writeAtomically(memoryFile(id), text)
    },
    deleteMemory: (id) => rm(path.dirname(memoryFile(id)), { recursive: true, force: true }),
    async writeJobNotebook(id, date, text) {
      const folder = path.join(dir, "people", id, "jobs")
      await mkdir(folder, { recursive: true })
      for (let n = 1; n <= MAX_SAME_DAY; n++) {
        try {
          await writeFile(path.join(folder, `${n === 1 ? date : `${date}-${n}`}.md`), text, { encoding: "utf8", flag: "wx" })
          return
        } catch (error) {
          if (!(isRecord(error) && error.code === "EEXIST")) throw error
        }
      }
    },
  }
}

export function memoryPeopleFiles(): PeopleFiles & { saved: () => string | null; memories: Map<string, string>; jobNotebooks: Map<string, string> } {
  let saved: string | null = null
  const memories = new Map<string, string>()
  const jobNotebooks = new Map<string, string>()
  return {
    saved: () => saved,
    memories,
    jobNotebooks,
    writeJobNotebook: async (id, date, text) => {
      jobNotebooks.set(`${id}/jobs/${date}.md`, text)
    },
    load: async () => saved,
    save: async (text) => {
      saved = text
    },
    readMemory: async (id) => memories.get(id) ?? null,
    writeMemory: async (id, text) => {
      memories.set(id, text)
    },
    deleteMemory: async (id) => {
      memories.delete(id)
    },
  }
}

export async function openPeople(files: PeopleFiles, newId: () => string = () => randomBytes(6).toString("hex")): Promise<People> {
  let data = parsePeople(await files.load())
  let queue: Promise<unknown> = Promise.resolve()
  function enqueue<T>(write: () => Promise<T>): Promise<T> {
    const next = queue.then(write)
    queue = next.catch(() => undefined)
    return next
  }
  // Saved first, kept only once saved, so memory and disk never disagree.
  const change = <T>(edit: (current: Data) => { next: Data | null; result: T }): Promise<T> =>
    enqueue(async () => {
      const { next, result } = edit(data)
      if (next !== null) {
        await files.save(JSON.stringify(next, null, 2))
        data = next
      }
      return result
    })

  return {
    list: () => data.people.map((person) => structuredClone(person)),
    get: (id) => {
      const found = data.people.find((person) => person.id === id)
      return found ? structuredClone(found) : undefined
    },
    add: (input) =>
      change((current): { next: Data | null; result: PersonChange } => {
        if (current.people.length >= MAX_PEOPLE) return { next: null, result: { ok: false, error: "too_many" } }
        if (nameTaken(current.people, input.name, null)) return { next: null, result: { ok: false, error: "name_taken" } }
        const person: Person = { id: newId(), ...input }
        return { next: { ...current, people: [...current.people, person] }, result: { ok: true, person } }
      }),
    update: (id, input) =>
      change((current): { next: Data | null; result: PersonChange } => {
        if (!current.people.some((person) => person.id === id)) return { next: null, result: { ok: false, error: "not_found" } }
        if (nameTaken(current.people, input.name, id)) return { next: null, result: { ok: false, error: "name_taken" } }
        const person: Person = { id, ...input }
        return { next: { ...current, people: current.people.map((old) => (old.id === id ? person : old)) }, result: { ok: true, person } }
      }),
    // The record goes first; a failed folder delete only leaves an unused folder behind.
    remove: async (id) => {
      const removed = await change((current) => {
        if (!current.people.some((person) => person.id === id)) return { next: null, result: false }
        return { next: { ...current, people: current.people.filter((person) => person.id !== id) }, result: true }
      })
      if (removed) await enqueue(() => files.deleteMemory(id))
      return removed
    },
    memory: async (id) => (await files.readMemory(id)) ?? "",
    setMemory: (id, text) => enqueue(() => files.writeMemory(id, text)),
    keepJobNotebook: (id, date, text) => enqueue(() => files.writeJobNotebook(id, date, text)),
    job: (paneId) => data.jobs.find((job) => job.paneId === paneId),
    jobs: () => [...data.jobs],
    addJob: (job) => change((current) => ({ next: { ...current, jobs: [...current.jobs.filter((old) => old.paneId !== job.paneId), job] }, result: undefined })),
    updateJob: (paneId, edit) =>
      change((current) => {
        if (!current.jobs.some((job) => job.paneId === paneId)) return { next: null, result: undefined }
        return { next: { ...current, jobs: current.jobs.map((job) => (job.paneId === paneId ? { ...job, ...edit, paneId } : job)) }, result: undefined }
      }),
    removeJobs: (paneIds) =>
      change((current) => {
        const jobs = current.jobs.filter((job) => !paneIds.includes(job.paneId))
        return { next: jobs.length === current.jobs.length ? null : { ...current, jobs }, result: undefined }
      }),
  }
}
