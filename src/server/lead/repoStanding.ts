import { realpath } from "node:fs/promises"
import path from "node:path"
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
  // The recorded clone source ("org/repo"), null when none.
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
}

const real = async (folder: string): Promise<string> => realpath(folder).catch(() => path.resolve(folder))

// top: the main checkout's top folder (never a linked worktree).
export async function repoStanding(top: string, facts: StandingFacts): Promise<Standing | null> {
  try {
    const want = await real(top)
    const owners: StandingSpace[] = []
    const sources = new Set<string>()
    let known = false
    const records: StandingRecord[] = []
    for (const record of facts.records()) if ((await real(record.path)) === want) records.push(record)
    for (const record of records) {
      known = true
      if (record.github !== undefined) sources.add(record.github)
    }
    const attached = new Set(records.flatMap((record) => record.users))
    for (const space of facts.spaces()) {
      let owns = attached.has(space.id) || (space.home !== null && (await real(space.home)) === want)
      for (const extra of space.extraRepos) if (!owns && (await real(extra)) === want) owns = true
      if (!owns) continue
      known = true
      owners.push(space)
      if (space.source !== null) sources.add(space.source)
    }
    if (!known) return null
    const trusted = owners.every((space) => space.trusted)
    const mode = owners.reduce<PermissionMode | undefined>((all, space) => stricterMode(all, space.mode), undefined) ?? DEFAULT_PERMISSION_MODE
    for (const source of sources) if (!(await facts.sourceTrusted(source))) return { trusted: false, mode }
    return { trusted, mode }
  } catch {
    return null
  }
}
