import { randomBytes } from "node:crypto"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { checkPrefix } from "../../shared/branchPrefix.js"
import { checkExtraRepoPath } from "../../shared/extraRepos.js"
import { parseRepoSpec } from "../../shared/repoSpec.js"
import { checkSetupCommand } from "../../shared/worktreeSetup.js"
import { readOptional, writeAtomically } from "../core/folders.js"
import { isInside } from "../worktrees/worktreeCleanup.js"

// Spaces as folders (beta): repos as records of their own (repos.json), and which plain-folder spaces they are attached to.
// A repo is the top of a main checkout: a clone Got6 made or a local clone. One repo may be attached to several spaces.

export interface RepoRecord {
  id: string
  // The main checkout's top folder, real path.
  path: string
  // org/repo when it is a GitHub clone Got6 made.
  github?: string
  // Run once in each new worktree in this repo; left out when none.
  setup?: string
  // When the clone was last fetched (ms); left out when never.
  fetchedAt?: number
}

// A duplicate clone kept after its repo was merged into the shared one: nothing points there; Got6 never deletes it.
export interface OldCopy {
  path: string
  at: number
}

export type AttachResult = "attached" | "already" | "too_many"

export interface RepoRecords {
  get(id: string): RepoRecord | null
  // The record for this folder, made when there is none (same folder, same record).
  ensure(folder: string, github?: string): Promise<RepoRecord>
  setSetup(id: string, command: string): Promise<void>
  // In attach order; records gone missing are left out.
  attached(spaceId: string): RepoRecord[]
  attach(spaceId: string, id: string): Promise<AttachResult>
  // False when it was not attached.
  detach(spaceId: string, id: string): Promise<boolean>
  forgetSpace(spaceId: string): Promise<void>
  all(): RepoRecord[]
  // The record of this GitHub org/repo (case-insensitive), or null.
  findGithub(github: string): RepoRecord | null
  // Ids of the spaces this repo is attached to.
  users(id: string): string[]
  setFetched(id: string, at: number): Promise<void>
  // A space's branch prefix for shared repos; null when none yet. Kept when the space has no repos.
  prefixOf(spaceId: string): string | null
  prefixes(): Record<string, string>
  setPrefix(spaceId: string, prefix: string): Promise<void>
  // Merges a duplicate record into the kept one: its spaces now use the kept one; the duplicate record goes. The kept setup wins.
  merge(fromId: string, toId: string): Promise<void>
  // Drops a record and takes it out of every space's list; false when there is none.
  forget(id: string): Promise<boolean>
  oldCopies(): OldCopy[]
  addOldCopy(folder: string, at: number): Promise<void>
  dismissOldCopy(folder: string): Promise<void>
}

export const MAX_ATTACHED = 20
export const MAX_REPO_RECORDS = 200
const REPOS_FILE = "repos.json"
const REPO_ID = /^r-[a-f0-9]{12}$/

type Attachment = { space: string; repos: string[]; prefix?: string }
type RepoFile = { repos: RepoRecord[]; spaces: Attachment[]; oldCopies?: OldCopy[] }

const same = (a: string, b: string): boolean => isInside(a, b) && isInside(b, a)

function toRepo(value: unknown): RepoRecord | null {
  if (!isRecord(value) || typeof value.id !== "string" || !REPO_ID.test(value.id) || typeof value.path !== "string") return null
  if (checkExtraRepoPath(value.path) !== value.path) return null
  const github = typeof value.github === "string" && parseRepoSpec(value.github) !== null ? value.github : undefined
  const setup = typeof value.setup === "string" ? (checkSetupCommand(value.setup) ?? "") : ""
  const fetchedAt = typeof value.fetchedAt === "number" && Number.isFinite(value.fetchedAt) ? value.fetchedAt : undefined
  return { id: value.id, path: value.path, ...(github === undefined ? {} : { github }), ...(setup === "" ? {} : { setup }), ...(fetchedAt === undefined ? {} : { fetchedAt }) }
}

function toAttachment(value: unknown): Attachment | null {
  if (!isRecord(value) || typeof value.space !== "string" || value.space === "" || !Array.isArray(value.repos)) return null
  const repos = value.repos.filter((id): id is string => typeof id === "string" && REPO_ID.test(id))
  const prefix = typeof value.prefix === "string" && checkPrefix(value.prefix, []).ok ? value.prefix : undefined
  return { space: value.space, repos: [...new Set(repos)].slice(0, MAX_ATTACHED), ...(prefix === undefined ? {} : { prefix }) }
}

export function parseRepoFile(raw: string | null): RepoFile {
  try {
    const parsed: unknown = JSON.parse(raw ?? "")
    if (!isRecord(parsed)) return { repos: [], spaces: [] }
    const repos = Array.isArray(parsed.repos) ? parsed.repos.flatMap((value) => toRepo(value) ?? []).slice(-MAX_REPO_RECORDS) : []
    const spaces = Array.isArray(parsed.spaces) ? parsed.spaces.flatMap((value) => toAttachment(value) ?? []) : []
    const oldCopies = Array.isArray(parsed.oldCopies) ? parsed.oldCopies.flatMap((value) => (isRecord(value) && typeof value.path === "string" && typeof value.at === "number" ? [{ path: value.path, at: value.at }] : [])) : []
    return { repos, spaces, ...(oldCopies.length === 0 ? {} : { oldCopies }) }
  } catch {
    return { repos: [], spaces: [] }
  }
}

export function createMemoryRepoRecords(persist: (text: string) => Promise<void> = async () => undefined, initial: RepoFile = { repos: [], spaces: [] }, newId: () => string = () => `r-${randomBytes(6).toString("hex")}`): RepoRecords {
  let current = initial
  let queue: Promise<unknown> = Promise.resolve()
  const update = <T>(change: (file: RepoFile) => { next: RepoFile | null; out: T }): Promise<T> => {
    const write = async (): Promise<T> => {
      const { next, out } = change(current)
      if (next !== null) {
        await persist(JSON.stringify(next))
        current = next
      }
      return out
    }
    const next = queue.then(write)
    queue = next.catch(() => undefined)
    return next
  }
  const byId = (file: RepoFile, id: string): RepoRecord | undefined => file.repos.find((repo) => repo.id === id)
  const listOf = (file: RepoFile, spaceId: string): string[] => file.spaces.find((entry) => entry.space === spaceId)?.repos ?? []
  const withList = (file: RepoFile, spaceId: string, repos: string[]): RepoFile => {
    const prefix = file.spaces.find((entry) => entry.space === spaceId)?.prefix
    const entry: Attachment = { space: spaceId, repos, ...(prefix === undefined ? {} : { prefix }) }
    return { ...file, spaces: [...file.spaces.filter((other) => other.space !== spaceId), ...(repos.length === 0 && prefix === undefined ? [] : [entry])] }
  }

  return {
    get: (id) => {
      const found = byId(current, id)
      return found === undefined ? null : { ...found }
    },
    ensure: (folder, github) =>
      update((file) => {
        const byGithub = github === undefined ? undefined : file.repos.find((repo) => repo.github?.toLowerCase() === github.toLowerCase())
        // One shared clone per GitHub repo: its record is used whatever folder is asked for.
        if (byGithub !== undefined) return { next: null, out: { ...byGithub } }
        const found = file.repos.find((repo) => same(repo.path, folder))
        if (found !== undefined) {
          if (github === undefined || found.github !== undefined) return { next: null, out: { ...found } }
          const named = { ...found, github }
          return { next: { ...file, repos: file.repos.map((repo) => (repo === found ? named : repo)) }, out: { ...named } }
        }
        const made: RepoRecord = { id: newId(), path: folder, ...(github === undefined ? {} : { github }) }
        // The oldest records not attached anywhere go first when the list is full.
        const inUse = new Set(file.spaces.flatMap((entry) => entry.repos))
        let repos = [...file.repos, made]
        while (repos.length > MAX_REPO_RECORDS) {
          const drop = repos.findIndex((repo) => !inUse.has(repo.id))
          if (drop === -1) break
          repos = repos.filter((_, index) => index !== drop)
        }
        return { next: { ...file, repos }, out: { ...made } }
      }),
    setSetup: (id, command) =>
      update((file) => {
        const found = byId(file, id)
        if (found === undefined) return { next: null, out: undefined }
        const { setup: _old, ...rest } = found
        const next = command === "" ? rest : { ...rest, setup: command }
        return { next: { ...file, repos: file.repos.map((repo) => (repo === found ? next : repo)) }, out: undefined }
      }),
    attached: (spaceId) => listOf(current, spaceId).flatMap((id) => byId(current, id) ?? []).map((repo) => ({ ...repo })),
    attach: (spaceId, id) =>
      update<AttachResult>((file) => {
        const list = listOf(file, spaceId)
        if (list.includes(id)) return { next: null, out: "already" }
        if (list.length >= MAX_ATTACHED) return { next: null, out: "too_many" }
        return { next: withList(file, spaceId, [...list, id]), out: "attached" }
      }),
    detach: (spaceId, id) =>
      update((file) => {
        const list = listOf(file, spaceId)
        if (!list.includes(id)) return { next: null, out: false }
        return { next: withList(file, spaceId, list.filter((other) => other !== id)), out: true }
      }),
    // The prefix goes with the space: a deleted space gives its prefix back.
    forgetSpace: (spaceId) =>
      update((file) => ({ next: file.spaces.some((entry) => entry.space === spaceId) ? { ...file, spaces: file.spaces.filter((entry) => entry.space !== spaceId) } : null, out: undefined })),
    all: () => current.repos.map((repo) => ({ ...repo })),
    findGithub: (github) => {
      const found = current.repos.find((repo) => repo.github?.toLowerCase() === github.toLowerCase())
      return found === undefined ? null : { ...found }
    },
    users: (id) => current.spaces.filter((entry) => entry.repos.includes(id)).map((entry) => entry.space),
    setFetched: (id, at) =>
      update((file) => {
        const found = byId(file, id)
        return { next: found === undefined ? null : { ...file, repos: file.repos.map((repo) => (repo === found ? { ...found, fetchedAt: at } : repo)) }, out: undefined }
      }),
    prefixOf: (spaceId) => current.spaces.find((entry) => entry.space === spaceId)?.prefix ?? null,
    prefixes: () => Object.fromEntries(current.spaces.flatMap((entry) => (entry.prefix === undefined ? [] : [[entry.space, entry.prefix] as const]))),
    setPrefix: (spaceId, prefix) =>
      update((file) => {
        const entry = file.spaces.find((candidate) => candidate.space === spaceId) ?? { space: spaceId, repos: [] }
        return { next: { ...file, spaces: [...file.spaces.filter((other) => other.space !== spaceId), { ...entry, prefix }] }, out: undefined }
      }),
    merge: (fromId, toId) =>
      update((file) => {
        const from = byId(file, fromId)
        const to = byId(file, toId)
        if (from === undefined || to === undefined || from === to) return { next: null, out: undefined }
        const repos = file.repos.flatMap((repo) => (repo === from ? [] : [repo === to && to.setup === undefined && from.setup !== undefined ? { ...to, setup: from.setup } : repo]))
        const spaces = file.spaces.map((entry) => ({ ...entry, repos: [...new Set(entry.repos.map((id) => (id === fromId ? toId : id)))] }))
        return { next: { ...file, repos, spaces }, out: undefined }
      }),
    forget: (id) =>
      update((file) => {
        const found = byId(file, id)
        if (found === undefined) return { next: null, out: false }
        const spaces = file.spaces.map((entry) => ({ ...entry, repos: entry.repos.filter((other) => other !== id) }))
        return { next: { ...file, repos: file.repos.filter((repo) => repo !== found), spaces }, out: true }
      }),
    oldCopies: () => (current.oldCopies ?? []).map((copy) => ({ ...copy })),
    addOldCopy: (folder, at) =>
      update((file) => ({ next: (file.oldCopies ?? []).some((copy) => same(copy.path, folder)) ? null : { ...file, oldCopies: [...(file.oldCopies ?? []), { path: folder, at }] }, out: undefined })),
    dismissOldCopy: (folder) =>
      update((file) => ({ next: (file.oldCopies ?? []).some((copy) => same(copy.path, folder)) ? { ...file, oldCopies: (file.oldCopies ?? []).filter((copy) => !same(copy.path, folder)) } : null, out: undefined })),
  }
}

export async function openRepoRecords(dir: string): Promise<RepoRecords> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, REPOS_FILE)
  return createMemoryRepoRecords((text) => writeAtomically(file, text), parseRepoFile(await readOptional(file)))
}

// The name agents and the owner see: the repo part of org/repo, else the folder's last part.
export function repoLabel(repo: Pick<RepoRecord, "path" | "github">): string {
  if (repo.github !== undefined) return repo.github.split("/")[1] ?? repo.github
  const parts = repo.path.replace(/[\\/]+$/, "").split(/[\\/]/)
  return parts.at(-1) || repo.path
}
