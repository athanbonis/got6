import { realpath } from "node:fs/promises"
import path from "node:path"
import { parseRepoSpec, sameRepo } from "../../shared/repoSpec.js"
import { DEFAULT_PERMISSION_MODE, stricterMode, type PermissionMode } from "../../shared/permissionMode.js"

// Where a repo stands with Got6, worked out from Got6's own records and never from the repo: is it known, is it trusted,
// and how strict is the mode of the spaces that own it. Auto's changes run the repo's hooks, so they need all three.
// A repo is "known" when a space has it as its home or an extra repo, or a repo record (an attached or cloned repo) has its folder.
// Trusted only when known and nothing recorded for it says untrusted: not a space that owns it, not its recorded source.
// Anything that can't be worked out is "no": null.

export interface StandingSpace {
  id: string
  home: string | null
  extraRepos: readonly string[]
  trusted: boolean
  mode: PermissionMode
  // The recorded clone source of its home folder ("org/repo"), null when none.
  source: string | null
}

export interface StandingRecord {
  path: string
  github?: string
  // Ids of the spaces it is attached to.
  users: readonly string[]
}

export interface StandingFacts {
  spaces: () => readonly StandingSpace[]
  records: () => readonly StandingRecord[]
  // Is the owner of this recorded "org/repo" trusted (repoTrust)? Any error means no.
  sourceTrusted: (source: string) => Promise<boolean>
}

export interface Standing {
  trusted: boolean
  // The strictest mode of the spaces that own it; Auto's default when none does.
  mode: PermissionMode
  // The "org/repo" every record and every space with this repo as its home that names a source agree on; null when none does
  // or they differ. Never from the folder's own remote.
  source: string | null
}

// The one source all of them name (case does not matter on GitHub); null for none, a difference or one that can't be read.
function agreed(named: readonly string[]): string | null {
  const specs = named.map(parseRepoSpec)
  const first = specs[0] ?? null
  return first !== null && specs.every((spec) => spec !== null && sameRepo(spec, first)) ? `${first.org}/${first.repo}` : null
}

const real = async (folder: string): Promise<string> => realpath(folder).catch(() => path.resolve(folder))

// top: the main checkout's top folder (never a linked worktree).
export async function repoStanding(top: string, facts: StandingFacts): Promise<Standing | null> {
  try {
    const want = await real(top)
    const owners: StandingSpace[] = []
    // sources: all that must be trusted. named: those that say what this very repo is.
    const sources = new Set<string>()
    const named: string[] = []
    let known = false
    const records: StandingRecord[] = []
    for (const record of facts.records()) if ((await real(record.path)) === want) records.push(record)
    for (const record of records) {
      known = true
      if (record.github === undefined) continue
      sources.add(record.github)
      named.push(record.github)
    }
    const attached = new Set(records.flatMap((record) => record.users))
    for (const space of facts.spaces()) {
      const isHome = space.home !== null && (await real(space.home)) === want
      let owns = attached.has(space.id) || isHome
      for (const extra of space.extraRepos) if (!owns && (await real(extra)) === want) owns = true
      if (!owns) continue
      known = true
      owners.push(space)
      if (space.source === null) continue
      sources.add(space.source)
      // A space's source is its home folder's, not an extra repo's.
      if (isHome) named.push(space.source)
    }
    if (!known) return null
    const trusted = owners.every((space) => space.trusted)
    const mode = owners.reduce<PermissionMode | undefined>((all, space) => stricterMode(all, space.mode), undefined) ?? DEFAULT_PERMISSION_MODE
    const source = agreed(named)
    for (const each of sources) if (!(await facts.sourceTrusted(each))) return { trusted: false, mode, source }
    return { trusted, mode, source }
  } catch {
    return null
  }
}
