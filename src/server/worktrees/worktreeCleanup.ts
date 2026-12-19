import { realpath, rename, rm } from "node:fs/promises"
import path from "node:path"
import type { WorktreeInfo } from "../../shared/types.js"
import type { GitRunner } from "../core/git.js"
import { freeKeptRef, keptRefFor } from "./keptRef.js"
import { inspectNested, nestedPhrase, parseStatus, untrackedFolders } from "./nestedRepos.js"
import { judgeWorktree, planCleanup, type CleanupChoice, type WorktreeCheck } from "./worktreeDecision.js"
import type { WorktreeRecord } from "./worktreeRecords.js"

export interface LiveAgent {
  paneId: string
  cwd: string
}

// kept: the folder is still there (the save failed or could not be done), so the record must stay.
export interface Retired {
  note: string
  kept: boolean
  // There was nothing there to save: the worktree was already gone.
  gone?: boolean
}

export interface WorktreeCleaner {
  // A record only when the branch does not exist yet, so the worktree will be the agent's own.
  prepare(agent: { paneId: string; name: string }, repo: string, branch: string): Promise<WorktreeRecord | null>
  inspect(record: WorktreeRecord, live: readonly LiveAgent[]): Promise<WorktreeInfo>
  // Returns the note for the channel. Call only after the agent's pane is gone.
  cleanUp(record: WorktreeRecord, choice: CleanupChoice, live: readonly LiveAgent[]): Promise<string>
  // On end: saves the worktree's full state to refs/got6/kept/<agent>, then always removes the folder (the branch stays). Only a
  // failed save, work that cannot be saved, or another agent inside it keeps the folder, and the note says so.
  retire(record: WorktreeRecord, live: readonly LiveAgent[], extra?: string): Promise<Retired>
}

const REMOVE_ATTEMPTS = 3
const RETRY_DELAY_MS = 1000
const MAX_DETAIL = 200

type Found = { kind: "found"; path: string } | { kind: "gone" } | { kind: "error" }

function comparable(folder: string): string {
  const resolved = path.resolve(folder).replace(/\\/g, "/").replace(/\/+$/, "")
  return process.platform === "win32" ? resolved.toLowerCase() : resolved
}

export function isInside(folder: string, root: string): boolean {
  const a = comparable(folder)
  const b = comparable(root)
  return a === b || a.startsWith(`${b}/`)
}

function realOrResolved(folder: string): Promise<string> {
  return realpath(folder).catch(() => path.resolve(folder))
}

// Like isInside, on real paths: a folder given in Windows short 8.3 form or through a link still counts.
export async function isInsideReal(folder: string, root: string): Promise<boolean> {
  const [a, b] = await Promise.all([realOrResolved(folder), realOrResolved(root)])
  return isInside(a, b)
}

// The first entry is the main checkout, which is never one of ours.
export function linkedWorktreePath(porcelain: string, branch: string): string | null {
  const blocks = porcelain.replace(/\r\n/g, "\n").split(/\n\n+/).slice(1)
  for (const block of blocks) {
    const lines = block.split("\n")
    const tree = lines.find((line) => line.startsWith("worktree "))
    if (tree && lines.includes(`branch refs/heads/${branch}`)) return tree.slice("worktree ".length)
  }
  return null
}

function count(stdout: string): number {
  return stdout.split("\n").filter((line) => line.trim() !== "").length
}

function firstLine(text: string): string {
  return (text.split("\n").find((line) => line.trim() !== "") ?? "git failed").trim().slice(0, MAX_DETAIL)
}

// Takes the folder out of the way at once; the slow delete runs in the background.
export type Dispose = (folder: string) => Promise<void>

export const disposeInBackground: Dispose = async (folder) => {
  const aside = `${folder}.removing-${Date.now().toString(36)}`
  await rename(folder, aside)
  void rm(aside, { recursive: true, force: true }).catch(() => undefined)
}

const IDENTITY = ["-c", "user.name=Got6", "-c", "user.email=got6@localhost"]

export function createWorktreeCleaner(
  git: GitRunner,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  dispose: Dispose = disposeInBackground,
): WorktreeCleaner {
  const find = async (record: WorktreeRecord): Promise<Found> => {
    const listed = await git(record.repo, ["worktree", "list", "--porcelain"])
    if (listed.code !== 0) return { kind: "error" }
    const found = linkedWorktreePath(listed.stdout, record.branch)
    return found === null ? { kind: "gone" } : { kind: "found", path: path.resolve(found) }
  }

  const check = async (record: WorktreeRecord, worktree: string, live: readonly LiveAgent[]): Promise<WorktreeCheck> => {
    const inside = await Promise.all(live.map((agent) => agent.cwd !== "" && isInsideReal(agent.cwd, worktree)))
    const inUse = live.some((agent, index) => agent.paneId === record.paneId || inside[index] === true)
    const status = await git(worktree, ["status", "--porcelain=v1", "-z", "--untracked-files=all"])
    const entries = status.code === 0 ? parseStatus(status.stdout) : null
    const nested = entries === null ? [] : await inspectNested(git, worktree, untrackedFolders(entries))
    const safeClones = nested.filter((repo) => repo.state === "safe").length
    const baseKnown = record.base !== null && (await git(record.repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${record.base}`])).code === 0
    const notOn = ["--remotes", ...(baseKnown ? [`refs/heads/${record.base}`] : [])]
    // A kept branch keeps its commits, so only uncommitted work counts.
    const ahead = record.keepBranch ? { code: 0, stdout: "0" } : await git(record.repo, ["rev-list", "--count", `refs/heads/${record.branch}`, "--not", ...notOn])
    const unpushed = Number.parseInt(ahead.stdout.trim(), 10)
    return {
      changes: entries === null ? null : entries.length - safeClones,
      unpushed: ahead.code === 0 && Number.isInteger(unpushed) ? unpushed : null,
      inUse,
      safeClones,
      clones: nested.filter((repo) => repo.state !== "safe").map(nestedPhrase),
    }
  }

  const remove = async (record: WorktreeRecord, worktree: string, force: boolean): Promise<string | null> => {
    let detail = ""
    for (let attempt = 1; attempt <= REMOVE_ATTEMPTS; attempt++) {
      // An agent that just ended may still hold files for a moment.
      if (attempt > 1) await wait(RETRY_DELAY_MS)
      const removed = await git(record.repo, ["worktree", "remove", ...(force ? ["--force"] : []), worktree])
      if (removed.code === 0) return null
      detail = firstLine(removed.stderr)
    }
    return detail
  }

  // HEAD, plus uncommitted and untracked work as one commit on top, under the agent's kept ref. Null when saved, else why not.
  const save = async (record: WorktreeRecord, worktree: string, base: string): Promise<{ ok: true; ref: string } | { ok: false; why: string }> => {
    const step = async (cwd: string, args: string[]): Promise<{ ok: true; out: string } | { ok: false; why: string }> => {
      const result = await git(cwd, args)
      return result.code === 0 ? { ok: true, out: result.stdout.trim() } : { ok: false, why: firstLine(result.stderr) }
    }
    const head = await step(worktree, ["rev-parse", "--verify", "HEAD"])
    if (!head.ok) return head
    const added = await step(worktree, ["add", "-A"])
    if (!added.ok) return added
    const tree = await step(worktree, ["write-tree"])
    if (!tree.ok) return tree
    const headTree = await step(worktree, ["rev-parse", "--verify", "HEAD^{tree}"])
    if (!headTree.ok) return headTree
    let target = head.out
    if (tree.out !== headTree.out) {
      const made = await step(worktree, [...IDENTITY, "commit-tree", tree.out, "-p", head.out, "-m", `Got6: saved state of ${record.name}`])
      if (!made.ok) return made
      target = made.out
    }
    const free = await freeKeptRef(git, record.repo, base, target)
    if (free === null) return { ok: false, why: "no free kept ref" }
    const ref = free.ref
    if (free.reuse) return { ok: true, ref }
    // An empty old value: only create it, so a ref made meanwhile is never overwritten.
    const updated = await step(record.repo, ["update-ref", ref, target, ""])
    return updated.ok ? { ok: true, ref } : { ok: false, why: updated.why }
  }

  return {
    async prepare(agent, repo, branch) {
      const exists = await git(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])
      // 1 is "no such branch"; anything else means git could not tell.
      if (exists.code !== 1) return null
      const head = await git(repo, ["symbolic-ref", "--quiet", "--short", "HEAD"])
      const base = head.code === 0 && head.stdout.trim() !== "" ? head.stdout.trim() : null
      return { paneId: agent.paneId, name: agent.name, repo, branch, base }
    },

    async inspect(record, live) {
      const info = { paneId: record.paneId, agentName: record.name, branch: record.branch }
      const found = await find(record)
      if (found.kind === "gone") return { ...info, path: null, removable: false, reason: null, canForce: false }
      if (found.kind === "error") return { ...info, path: null, removable: false, reason: "could not be checked", canForce: false }
      const verdict = judgeWorktree(await check(record, found.path, live))
      if (verdict.clean) return { ...info, path: found.path, removable: true, reason: null, canForce: false }
      return { ...info, path: found.path, removable: false, reason: verdict.reason, canForce: verdict.overridable }
    },

    async cleanUp(record, choice, live) {
      const found = await find(record)
      if (found.kind === "error") return `Could not check its worktree on ${record.branch}. Nothing was removed.`
      if (found.kind === "gone") return `Its worktree on ${record.branch} was already gone.`
      const worktree = found.path
      const plan = planCleanup(await check(record, worktree, live), choice)
      if (plan.action === "keep") return plan.reason === null ? `Kept its worktree at ${worktree}.` : `Kept its worktree at ${worktree}: it ${plan.reason}.`
      const failed = await remove(record, worktree, plan.force)
      if (failed !== null) return `Could not remove its worktree at ${worktree}: ${failed}`
      if (record.keepBranch) return `Removed its worktree at ${worktree}. Kept branch ${record.branch}: it existed before.`
      // -d only: a branch with commits not merged anywhere stays.
      const branch = await git(record.repo, ["branch", "-d", record.branch])
      return branch.code === 0
        ? `Removed its worktree at ${worktree} and branch ${record.branch}.`
        : `Removed its worktree at ${worktree}. Kept branch ${record.branch}: not fully merged.`
    },

    async retire(record, live, extra) {
      const found = await find(record)
      if (found.kind === "error") return { kept: true, note: `Could not check its worktree on ${record.branch}. Nothing was saved or removed.` }
      if (found.kind === "gone") return { kept: false, gone: true, note: `Its worktree on ${record.branch} was already gone.` }
      const worktree = found.path
      const state = await check(record, worktree, live)
      if (state.inUse) return { kept: true, note: `Kept its worktree at ${worktree}: another agent is working in it.` }
      const clones = state.clones ?? []
      if (clones.length > 0) return { kept: true, note: `Kept its worktree at ${worktree}: it holds ${clones.join(", ")} that cannot be saved.` }
      const saved = await save(record, worktree, keptRefFor(extra === undefined ? record.name : `${record.name}-${extra}`))
      if (!saved.ok) return { kept: true, note: `Could not save its worktree at ${worktree}, so it was kept: ${saved.why}` }
      const ref = saved.ref
      try {
        await dispose(worktree)
      } catch {
        const removed = await remove(record, worktree, true)
        if (removed !== null) return { kept: true, note: `Saved its worktree to ${ref} but could not remove ${worktree}: ${removed}` }
      }
      await git(record.repo, ["worktree", "prune"])
      return { kept: false, note: `Saved its worktree to ${ref} and removed ${worktree}. Branch ${record.branch} stays. Start from it again with from_kept.` }
    },
  }
}
