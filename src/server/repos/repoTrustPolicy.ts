import path from "node:path"
import { checkOwnerName, parseRepoSpec, remoteRepoSpec, sameOwner, type RepoSpec } from "../../shared/repoSpec.js"
import type { GhResult, GhRunner } from "../core/gh.js"
import type { GitRunner } from "../core/git.js"
import { GH_CHECK_TIMEOUT_MS, withTimeout } from "../settings/setupChecks.js"
import type { TrustedOrgs } from "./trustedOrgs.js"

// Whether a new space's clone starts trusted (owner, 8 Dec): the trust-all switch, or its GitHub owner is the owner's
// own gh login or a trusted org. Anything unknown counts as untrusted. Agent-neutral.

export interface OwnerFacts {
  trustAll: boolean
  // The repo's GitHub owner; null when its remote is not a github.com one.
  owner: string | null
  // The owner's own gh login on github.com; null when not signed in or gh could not say.
  ownLogin: string | null
  trustedOrgs: readonly string[]
}

export function repoOwnerTrusted(facts: OwnerFacts): boolean {
  if (facts.trustAll) return true
  const owner = facts.owner
  if (owner === null) return false
  if (facts.ownLogin !== null && sameOwner(owner, facts.ownLogin)) return true
  return facts.trustedOrgs.some((org) => sameOwner(org, owner))
}

// Only github.com, over https or ssh: an enterprise or look-alike host has no owner here.
export function ownerOfRemote(remote: string): string | null {
  return remoteRepoSpec(remote)?.org ?? null
}

// The folder's origin URL; null when there is none.
export function gitRemoteOf(git: GitRunner): (folder: string) => Promise<string | null> {
  return async (folder) => {
    const result = await git(folder, ["remote", "get-url", "origin"])
    return result.code === 0 ? result.stdout.trim() : null
  }
}

const LOGIN_KEPT_MS = 5 * 60 * 1000
const FAILURE_KEPT_MS = 60 * 1000

// The owner's gh login on github.com. A good answer is kept 5 minutes, a failure 1 minute, so a space start under
// the shared guard waits on gh at most once in a while.
export function createGhLogin(gh: GhRunner | null, options: { now?: () => number; timeoutMs?: number } = {}): () => Promise<string | null> {
  const now = options.now ?? Date.now
  const timeoutMs = options.timeoutMs ?? GH_CHECK_TIMEOUT_MS
  let kept: { login: string | null; at: number; for: number } | null = null
  return async () => {
    if (kept !== null && now() - kept.at < kept.for) return kept.login
    if (gh === null) return null
    const answer = await withTimeout<GhResult | null>(gh(["api", "--hostname", "github.com", "user", "--jq", ".login"]).catch(() => null), timeoutMs, null)
    const login = answer !== null && answer.code === 0 && !answer.missing ? checkOwnerName(answer.stdout.replace(/\r?\n$/, "")) : null
    kept = { login, at: now(), for: login === null ? FAILURE_KEPT_MS : LOGIN_KEPT_MS }
    return login
  }
}

// The GitHub repo ("org/repo") Got6 itself cloned a folder from. Org trust uses only this, never the folder's current
// origin, which an agent working there can change. In memory; after a restart recordedSource (repo records) fills in. No source: fail closed.
export interface CloneSources {
  record(folder: string, spec: RepoSpec): void
  of(folder: string): string | null
}

export function createCloneSources(platform: NodeJS.Platform = process.platform): CloneSources {
  const sources = new Map<string, string>()
  const key = (folder: string): string => (platform === "win32" ? path.resolve(folder).toLowerCase() : path.resolve(folder))
  return {
    record: (folder, spec) => void sources.set(key(folder), `${spec.org}/${spec.repo}`),
    of: (folder) => sources.get(key(folder)) ?? null,
  }
}

// The owner of a recorded source; null for none or a bad one.
export function ownerOfSource(source: string | null | undefined): string | null {
  return parseRepoSpec(source)?.org ?? null
}

// A folder's source from the repo records: the github of the record whose folder it is. Used when the in-memory source is
// missing (a reused clone, or any clone after a restart). A record's github is only set by Got6 for a clone it checked
// or made, and is never read from the folder's current origin. No record or no github: null (untrusted).
export function recordedSource(records: readonly { path: string; github?: string }[], folder: string, platform: NodeJS.Platform = process.platform): string | null {
  const key = (value: string): string => (platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value))
  const wanted = key(folder)
  const found = records.find((record) => key(record.path) === wanted)
  const spec = parseRepoSpec(found?.github)
  return spec === null ? null : `${spec.org}/${spec.repo}`
}

export interface NewRepoTrustDeps {
  trustAll: () => boolean
  trustedOrgs: () => readonly string[]
  ownLogin: () => Promise<string | null>
}

export interface NewRepoTrust {
  // source: the recorded "org/repo" Got6 cloned from (CloneSources); null when none. Fails closed: any error means untrusted.
  trusted(source: string | null): Promise<boolean>
}

export function createNewRepoTrust(deps: NewRepoTrustDeps): NewRepoTrust {
  return {
    async trusted(source) {
      try {
        if (deps.trustAll()) return true
        const owner = ownerOfSource(source)
        if (owner === null) return false
        const trustedOrgs = deps.trustedOrgs()
        // gh is asked only when the org list alone does not decide it.
        if (repoOwnerTrusted({ trustAll: false, owner, ownLogin: null, trustedOrgs })) return true
        return repoOwnerTrusted({ trustAll: false, owner, ownLogin: await deps.ownLogin(), trustedOrgs })
      } catch {
        return false
      }
    },
  }
}

// Once: the orgs of spaces that were trusted before the list existed, so their orgs stay trusted for new clones.
// Reads the folders' current remotes, as those spaces predate recorded sources; only already-trusted spaces are read,
// whose agents could already run the repo's hooks as the owner. The list it makes only affects new clones.
export async function seedTrustedOrgs(deps: { orgs: TrustedOrgs; folders: readonly string[]; remoteOf: (folder: string) => Promise<string | null> }): Promise<void> {
  if (deps.orgs.seeded()) return
  const found: string[] = []
  for (const folder of deps.folders) {
    const remote = await deps.remoteOf(folder).catch(() => null)
    const owner = remote === null ? null : ownerOfRemote(remote)
    if (owner !== null) found.push(owner)
  }
  await deps.orgs.seed(found)
}
