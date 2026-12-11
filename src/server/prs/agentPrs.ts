import { stat } from "node:fs/promises"
import path from "node:path"
import { remoteRepoSpec, type RepoSpec } from "../../shared/repoSpec.js"
import type { AgentPr } from "../../shared/types.js"
import { gitDirTarget, isRemotePath, readBoundedFile } from "../core/folders.js"
import type { GhRunner } from "../core/gh.js"
import { ghMergedArgs, ghOutcome, ghPrArgs, isLookupBranch, isStale, mergedOutcome, originUrlOf } from "./prLookup.js"
import { describeAgentFolder } from "../engine/agentFolders.js"
import type { ActivityPlace } from "../messages/activityLog.js"
import type { MergeCheck } from "../messages/activityRetention.js"

export interface PrCheckout {
  cwd: string
  branch: string | null
}

export interface AgentPrs {
  // Starts the lookups that are due in the background; never waits, never throws.
  refresh(checkouts: PrCheckout[]): void
  // undefined when not known.
  get(cwd: string): AgentPr | null | undefined
  // gh is missing or not signed in.
  needsSignIn(): boolean
  // Resolves once no lookup is running.
  idle(): Promise<void>
}

export type ReadOrigin = (cwd: string) => Promise<string | null>
type ReadSmall = (file: string, maxBytes: number) => Promise<string | null>

const TTL_MS = 2 * 60_000
const MAX_RUNNING = 3
const MAX_SMALL_BYTES = 512
const MAX_CONFIG_BYTES = 64 * 1024

export const noAgentPrs: AgentPrs = {
  refresh: () => undefined,
  get: () => undefined,
  needsSignIn: () => false,
  idle: () => Promise.resolve(),
}

// Reads origin's url from the checkout's git config, worktrees included; runs no git.
export async function readOriginUrl(cwd: string, read: ReadSmall = readBoundedFile): Promise<string | null> {
  // Never stat a share: lookups must not open network connections.
  if (cwd === "" || !path.isAbsolute(cwd) || isRemotePath(cwd)) return null
  try {
    const dotGit = path.join(cwd, ".git")
    const info = await stat(dotGit)
    const gitDir = info.isDirectory() ? dotGit : gitDirTarget(cwd, await read(dotGit, MAX_SMALL_BYTES))
    if (gitDir === null) return null
    // A worktree's config lives in the main repo's git dir, named by commondir.
    const common = await read(path.join(gitDir, "commondir"), MAX_SMALL_BYTES)
    const configDir = common ? path.resolve(gitDir, common) : gitDir
    if (isRemotePath(configDir)) return null
    const config = await read(path.join(configDir, "config"), MAX_CONFIG_BYTES)
    return config === null ? null : originUrlOf(config)
  } catch {
    return null
  }
}

// For the activity log's cleanup (messages/activityRetention.ts): the checkout's GitHub repo and branch, read from
// its git files; runs no git.
export async function checkoutPlace(cwd: string, readOrigin: ReadOrigin = readOriginUrl, describe: (cwd: string) => Promise<{ branch: string | null } | null> = describeAgentFolder): Promise<ActivityPlace | null> {
  const folder = await describe(cwd).catch(() => null)
  const branch = folder?.branch ?? null
  if (!isLookupBranch(branch)) return null
  const url = await readOrigin(cwd).catch(() => null)
  const spec = url === null ? null : remoteRepoSpec(url)
  return spec === null ? null : { org: spec.org, repo: spec.repo, branch }
}

// Whether a place's branch is merged, asked with gh.
export function ghMergeCheck(run: GhRunner): MergeCheck {
  return async (place) => {
    if (!isLookupBranch(place.branch)) return null
    const spec = { org: place.org, repo: place.repo }
    try {
      return mergedOutcome(await run(ghMergedArgs(spec, place.branch)), spec)
    } catch {
      return null
    }
  }
}

function prKey(spec: RepoSpec, branch: string): string {
  return `${spec.org.toLowerCase()}/${spec.repo.toLowerCase()}#${branch}`
}

export function createAgentPrs(options: { run: GhRunner; readOrigin?: ReadOrigin; now?: () => number; ttlMs?: number; maxRunning?: number }): AgentPrs {
  const { run } = options
  const readOrigin = options.readOrigin ?? ((cwd: string) => readOriginUrl(cwd))
  const now = options.now ?? Date.now
  const ttlMs = options.ttlMs ?? TTL_MS
  const maxRunning = options.maxRunning ?? MAX_RUNNING
  const repos = new Map<string, { at: number; spec: RepoSpec | null }>()
  const prs = new Map<string, { at: number; pr: AgentPr | null | undefined }>()
  const branches = new Map<string, string>()
  const pendingRepos = new Map<string, Promise<void>>()
  const pendingPrs = new Set<string>()
  const inFlight = new Set<Promise<void>>()
  const waiting: (() => void)[] = []
  let running = 0
  let unavailableAt: number | undefined

  const unavailable = (): boolean => !isStale(unavailableAt, now(), ttlMs)

  const limited = async <T>(work: () => Promise<T>): Promise<T> => {
    if (running >= maxRunning) await new Promise<void>((resolve) => waiting.push(resolve))
    running++
    try {
      return await work()
    } finally {
      running--
      waiting.shift()?.()
    }
  }

  const lookUpRepo = (cwd: string): Promise<void> => {
    const pending = pendingRepos.get(cwd)
    if (pending) return pending
    if (!isStale(repos.get(cwd)?.at, now(), ttlMs)) return Promise.resolve()
    const at = now()
    const work = readOrigin(cwd)
      .catch(() => null)
      .then((url) => {
        repos.set(cwd, { at, spec: url === null ? null : remoteRepoSpec(url) })
        pendingRepos.delete(cwd)
      })
    pendingRepos.set(cwd, work)
    return work
  }

  const lookUpPr = async (spec: RepoSpec, branch: string): Promise<void> => {
    const key = prKey(spec, branch)
    const previous = prs.get(key)
    if (pendingPrs.has(key) || !isStale(previous?.at, now(), ttlMs) || unavailable()) return
    pendingPrs.add(key)
    try {
      const at = now()
      const result = await limited(() => run(ghPrArgs(spec, branch)))
      const outcome = ghOutcome(result, spec)
      if (outcome.kind === "unavailable") {
        unavailableAt = at
        return
      }
      unavailableAt = undefined
      // A failed lookup keeps what was known and waits a full ttl before asking again.
      prs.set(key, { at, pr: outcome.kind === "ok" ? outcome.pr : previous?.pr })
    } finally {
      pendingPrs.delete(key)
    }
  }

  const lookUp = async (cwd: string, branch: string): Promise<void> => {
    await lookUpRepo(cwd)
    const spec = repos.get(cwd)?.spec
    if (spec) await lookUpPr(spec, branch)
  }

  const track = (work: Promise<void>): void => {
    const safe = work.catch(() => undefined)
    inFlight.add(safe)
    void safe.then(() => inFlight.delete(safe))
  }

  return {
    refresh(checkouts) {
      try {
        const wanted = new Map<string, string>()
        for (const { cwd, branch } of checkouts) if (cwd !== "" && isLookupBranch(branch)) wanted.set(cwd, branch)
        for (const cwd of [...repos.keys()]) if (!wanted.has(cwd)) repos.delete(cwd)
        branches.clear()
        for (const [cwd, branch] of wanted) branches.set(cwd, branch)
        const keys = new Set<string>()
        for (const [cwd, branch] of wanted) {
          const spec = repos.get(cwd)?.spec
          if (spec) keys.add(prKey(spec, branch))
        }
        for (const key of [...prs.keys()]) if (!keys.has(key) && isStale(prs.get(key)?.at, now(), ttlMs)) prs.delete(key)
        for (const [cwd, branch] of wanted) track(lookUp(cwd, branch))
      } catch {
        // The state poll must never fail because of PRs.
      }
    },
    get(cwd) {
      const branch = branches.get(cwd)
      const spec = repos.get(cwd)?.spec
      if (branch === undefined || !spec || unavailable()) return undefined
      return prs.get(prKey(spec, branch))?.pr
    },
    needsSignIn: unavailable,
    async idle() {
      while (inFlight.size > 0) await Promise.all([...inFlight])
    },
  }
}
