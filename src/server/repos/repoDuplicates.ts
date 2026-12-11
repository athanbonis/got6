import path from "node:path"
import { remoteRepoSpec } from "../../shared/repoSpec.js"
import type { GitRunner } from "../core/git.js"
import { checkDedupe, mergeInto, parseWorktreeList, type MergeDeps, type MergeWorktree } from "./projectsDedupe.js"
import { isAtOrUnder, type Move } from "../core/pathRewrite.js"
import type { RepoRecord, RepoRecords } from "./repoRecords.js"
import type { FolderAgents } from "../worktrees/folderAgents.js"

// Existing duplicate clones of one GitHub repo (older Got6 made one per space): find them, say what a merge would do, and
// merge them into one shared clone. The old copy is KEPT: Got6 never deletes it. Reuses projectsDedupe's checks and worktree
// remake. Agent-neutral.

export const REMIND_AFTER_MS = 7 * 24 * 60 * 60 * 1000

export interface DupClone {
  id: string
  path: string
  // Linked worktrees git lists for it, not counting the main checkout.
  worktrees: number
}

export interface DupGroup {
  // org/repo as the clones' origin says, lower-case.
  github: string
  clones: DupClone[]
}

// Clones (one per record) grouped by origin repo; only groups of two or more.
export function groupDuplicates(found: ReadonlyArray<DupClone & { github: string }>): DupGroup[] {
  const groups = new Map<string, DupClone[]>()
  for (const clone of found) {
    const key = clone.github.toLowerCase()
    groups.set(key, [...(groups.get(key) ?? []), { id: clone.id, path: clone.path, worktrees: clone.worktrees }])
  }
  return [...groups.entries()].filter(([, clones]) => clones.length >= 2).map(([github, clones]) => ({ github, clones }))
}

// The clone to keep: ~/Got6/<org>/<repo> when it is one of them, else the one with most worktrees, else the first.
export function chooseKeep(group: DupGroup, target: string, win: boolean): DupClone {
  const wanted = group.clones.find((clone) => isAtOrUnder(target, clone.path, win) && isAtOrUnder(clone.path, target, win))
  if (wanted !== undefined) return wanted
  return [...group.clones].sort((a, b) => b.worktrees - a.worktrees)[0] ?? group.clones[0]!
}

// The old copy as a reminder: due once it has been kept for 7 days.
export function reminderDue(at: number, now: number): boolean {
  return now - at >= REMIND_AFTER_MS
}

export interface DupFacts {
  git: GitRunner
  win: boolean
  exists: (folder: string) => boolean
  // Folders of live agents (any kind) and of spaces: nothing may sit inside a clone being merged.
  liveFolders: readonly string[]
  spaceFolders: readonly string[]
}

async function originOf(folder: string, git: GitRunner): Promise<string | null> {
  const remote = await git(folder, ["remote", "get-url", "origin"]).catch(() => null)
  const spec = remote !== null && remote.code === 0 ? remoteRepoSpec(remote.stdout) : null
  return spec === null ? null : `${spec.org}/${spec.repo}`.toLowerCase()
}

// Every record's clone with its origin repo and worktree count; records that are gone or have no GitHub origin are left out.
export async function findClones(records: readonly RepoRecord[], facts: Pick<DupFacts, "git" | "exists">): Promise<Array<DupClone & { github: string }>> {
  const out: Array<DupClone & { github: string }> = []
  for (const record of records) {
    if (!facts.exists(record.path)) continue
    const github = await originOf(record.path, facts.git)
    if (github === null) continue
    const listed = await facts.git(record.path, ["worktree", "list", "--porcelain"])
    const linked = listed.code === 0 ? parseWorktreeList(listed.stdout).slice(1).length : 0
    out.push({ id: record.id, path: record.path, github, worktrees: linked })
  }
  return out
}

export type MergePlan =
  | { ok: true; keep: DupClone; from: DupClone; worktrees: MergeWorktree[] }
  | { ok: false; from: DupClone; why: string }

// Changes nothing: whether one duplicate can give way to the kept clone, and which worktrees would be remade.
export async function planMerge(keep: DupClone, from: DupClone, records: Pick<RepoRecords, "get">, facts: DupFacts): Promise<MergePlan> {
  const { git, win } = facts
  const blocked = (why: string): MergePlan => ({ ok: false, from, why })
  const keepRecord = records.get(keep.id)
  const fromRecord = records.get(from.id)
  if (keepRecord === null || fromRecord === null) return blocked("a repo record is gone")
  if (keepRecord.setup !== undefined && fromRecord.setup !== undefined && keepRecord.setup !== fromRecord.setup) return blocked("the setup commands differ")
  const live = facts.liveFolders.find((folder) => isAtOrUnder(from.path, folder, win))
  if (live !== undefined) return blocked("an agent is running in it")
  const space = facts.spaceFolders.find((folder) => isAtOrUnder(from.path, folder, win))
  if (space !== undefined) return blocked("a space's folder is inside it")
  const listed = await git(from.path, ["worktree", "list", "--porcelain"])
  if (listed.code !== 0) return blocked("git could not list its worktrees")
  const targetOf = (folder: string): string => path.join(keep.path, path.relative(from.path, folder))
  const checked = await checkDedupe(from.path, parseWorktreeList(listed.stdout), { oldRoot: from.path, git, exists: facts.exists, targetOf, win })
  return checked.ok ? { ok: true, keep, from, worktrees: checked.worktrees } : blocked(checked.why)
}

export interface ApplyDeps extends MergeDeps {
  records: RepoRecords
  agents: FolderAgents
  win: boolean
  now: () => number
}

export interface MergeOutcome {
  // Worktrees remade in the kept clone, and ones that could not be (they keep their old folder).
  moved: string[]
  failed: string[]
}

// Remakes the worktrees in the kept clone, then points the records and agents there. The old copy stays where it is.
export async function applyMerge(plan: Extract<MergePlan, { ok: true }>, deps: ApplyDeps): Promise<MergeOutcome> {
  const { keep, from, worktrees } = plan
  const result = await mergeInto(keep.path, worktrees, deps)
  const failed = new Set(result.failed)
  const moves: Move[] = worktrees.filter((worktree) => !failed.has(path.basename(worktree.to))).map((worktree) => ({ from: worktree.from, to: worktree.to }))
  await deps.agents.moved(from.id, keep.id, keep.path, moves, deps.win)
  await deps.records.merge(from.id, keep.id)
  await deps.records.addOldCopy(from.path, deps.now())
  return { moved: moves.map((move) => path.basename(move.to)), failed: result.failed }
}
