import { existsSync } from "node:fs"
import { realpath } from "node:fs/promises"
import path from "node:path"
import { adapterFor, type AgentAdapter } from "../engine/adapters.js"
import type { EngineSnapshot, EngineSpace } from "../engine/engine.js"
import { extraFailureNote, extraWorktreesText, makeExtraWorktrees } from "./extraWorktrees.js"
import type { GitRunner } from "../core/git.js"
import type { RunSetup } from "./setupCommand.js"
import type { WorktreeCleaner } from "./worktreeCleanup.js"
import { copyIntoWorktree, includedFiles, mainCheckout } from "./worktreeFiles.js"
import type { WorktreeRecord, WorktreeRecords } from "./worktreeRecords.js"
import { runSetupJob, type SetupGate } from "./worktreeSetupRun.js"
import { guardDecision, isInsideFolder, type Checkout, type GuardAction } from "./writeGuard.js"

// Agents that start in the main checkout: the guard on their writes, and the setup when they enter their worktree.

type SnapshotAgent = EngineSnapshot["agents"][number]

export interface DeferredWorktreeDeps {
  findAgent: (paneId: string) => SnapshotAgent | undefined
  spaceOf: (agent: SnapshotAgent) => EngineSpace | undefined
  worktrees: WorktreeRecords
  worktreeCleaner: Pick<WorktreeCleaner, "prepare">
  git: GitRunner
  gate: SetupGate
  run: RunSetup
  redact: (text: string) => string
  addNote: (source: { workspaceId: string; paneId: string; name: string }, text: string) => Promise<void>
  commandOf: (space: EngineSpace) => string
  extraReposOf: (space: EngineSpace) => string[]
  now: () => number
  windows?: boolean
  adapterOf?: (kind: string) => AgentAdapter | null
}

export interface DeferredWorktrees {
  // Why the call is denied, or null to let it run.
  guard(paneId: string, cwd: string, action: GuardAction): Promise<string | null>
  // What the agent is told once it entered its worktree; null when Got6 has nothing to do with it.
  enter(paneId: string, cwd: string): Promise<string | null>
}

export const MAIN_CHECKOUT_DENIED = "That path is outside your own worktree: a repo's main checkout or another agent's worktree. Make the change in your worktree."
export const TOO_LONG_DENIED = "That call is too long for Got6 to check. Make it shorter."

// The real path of a file that may not exist yet: its nearest existing folder resolved, the rest kept.
export async function realish(file: string): Promise<string> {
  const resolved = path.resolve(file)
  try {
    return await realpath(resolved)
  } catch {
    const parent = path.dirname(resolved)
    return parent === resolved ? resolved : path.join(await realish(parent), path.basename(resolved))
  }
}

function setupSummary(notes: readonly string[]): string | null {
  const last = notes.at(-1)
  return last === undefined ? null : `The space's setup command ran: ${last.split("\n")[0]}`
}

export function createDeferredWorktrees(deps: DeferredWorktreeDeps): DeferredWorktrees {
  const windows = deps.windows ?? process.platform === "win32"
  const adapterOf = deps.adapterOf ?? adapterFor
  // A repo's main checkout does not move while Got6 runs.
  const tops = new Map<string, string | null>()
  const inFlight = new Map<string, Promise<string | null>>()

  const topOf = async (repo: string): Promise<string | null> => {
    if (!tops.has(repo)) {
      const top = await mainCheckout(repo, deps.git).catch(() => null)
      if (top === null) return null
      tops.set(repo, await realish(top))
    }
    return tops.get(repo) ?? null
  }

  type Found = { agent: SnapshotAgent; record: WorktreeRecord & { deferred: { addDirs: string[] } }; adapter: AgentAdapter; worktreeFolder: (top: string, name: string) => string; top: string }

  const lookUp = async (paneId: string): Promise<Found | null> => {
    const agent = deps.findAgent(paneId)
    if (!agent) return null
    const record = deps.worktrees.find(agent)
    const adapter = adapterOf(agent.agentType)
    if (!record?.deferred || !adapter?.worktreeFolder) return null
    const top = await topOf(record.repo)
    return top === null ? null : { agent, record: { ...record, deferred: record.deferred }, adapter, worktreeFolder: adapter.worktreeFolder, top }
  }

  const guard = async (paneId: string, cwd: string, action: GuardAction): Promise<string | null> => {
    const found = await lookUp(paneId)
    if (found === null) return null
    const { record, adapter, worktreeFolder, top } = found
    const extraTops = await Promise.all(record.deferred.addDirs.map(realish))
    const checkouts: Checkout[] = [top, ...extraTops].map((repoTop) => ({ top: repoTop, own: worktreeFolder(repoTop, record.name) }))
    const real = await realish(cwd)
    const resolved: GuardAction = action.kind === "edit" ? { kind: "edit", path: await realish(path.resolve(real, action.path)) } : action
    const decision = guardDecision(resolved, { cwd: real, checkouts, windows })
    if (decision.allow) return null
    if (decision.why === "main_checkout") return MAIN_CHECKOUT_DENIED
    if (decision.why === "too_long") return TOO_LONG_DENIED
    const folder = worktreeFolder(top, record.name)
    const how = record.enteredAt !== undefined && adapter.returnToWorktreeText ? adapter.returnToWorktreeText(folder) : adapter.enterWorktreeText?.(record.name)
    return ["Not yet: this agent works in its own worktree and has not entered it.", how].filter((part) => part !== undefined).join(" ")
  }

  const setUp = async (found: Found, folder: string): Promise<string> => {
    const { agent, record, adapter } = found
    const source = { workspaceId: agent.workspaceId, paneId: agent.paneId, name: agent.name }
    const note = (text: string): Promise<void> => deps.addNote(source, text).catch(() => undefined)
    const include = adapter.worktreeIncludeFile
    const files = include ? await includedFiles(found.top, include, deps.git).catch(() => []) : []
    // The agent may have copied some itself; only a file still missing counts as skipped.
    const copy = await copyIntoWorktree(found.top, folder, files).catch(() => ({ copied: 0, skipped: files }))
    const missing = copy.skipped.filter((file) => !existsSync(path.join(folder, ...file.split("/"))))
    if (missing.length > 0) await note(`Could not copy into the worktree: ${missing.join(", ")}.`)
    const space = deps.spaceOf(agent)
    const repos = space ? deps.extraReposOf(space) : []
    const extras =
      repos.length > 0
        ? await makeExtraWorktrees(repos, record.name, record.branch, {
            git: deps.git,
            prepare: (repo, branch) => deps.worktreeCleaner.prepare(agent, repo, branch),
            folderFor: found.worktreeFolder,
            includeFile: include ?? null,
          })
        : { made: [], failed: [] }
    const entered: WorktreeRecord = {
      ...record,
      enteredAt: deps.now(),
      ...(extras.made.length > 0 ? { extras: extras.made } : {}),
      ...(extras.failed.length > 0 ? { skipped: extras.failed } : {}),
    }
    await deps.worktrees.started(agent.paneId, entered).catch(() => undefined)
    const failed = extraFailureNote(extras.failed)
    if (failed !== null) await note(failed)
    const command = space ? deps.commandOf(space) : ""
    const setupNotes: string[] = []
    if (command !== "") {
      await runSetupJob(
        { paneId: agent.paneId, command, folder: async () => folder },
        {
          gate: deps.gate,
          run: deps.run,
          redact: deps.redact,
          note: (text) => {
            setupNotes.push(text)
            return note(text)
          },
        },
      )
    }
    return [`Got6 set up your worktree at ${folder}.`, setupSummary(setupNotes), extraWorktreesText(entered)].filter((part) => part !== null).join("\n\n")
  }

  const enterOnce = async (paneId: string, cwd: string): Promise<string | null> => {
    const found = await lookUp(paneId)
    if (found === null) return null
    const folder = found.worktreeFolder(found.top, found.record.name)
    const real = await realish(cwd)
    if (!isInsideFolder(real, folder, windows)) return `Got6 expected this agent's worktree at ${folder}, so it set nothing up here.`
    if (found.record.enteredAt !== undefined) return `Back in your worktree at ${folder}.`
    // Nothing is copied or run until git says the folder is a worktree of its own, on the agent's branch.
    if (!(await isWorktreeOn(folder, found.record.branch))) return `Got6 found no worktree on branch ${found.record.branch} at ${folder}, so it set nothing up.`
    return setUp(found, folder)
  }

  const isWorktreeOn = async (folder: string, branch: string): Promise<boolean> => {
    const shown = await deps.git(folder, ["rev-parse", "--show-toplevel"]).catch(() => null)
    if (shown?.code !== 0) return false
    const shownTop = await realish(shown.stdout.trim()).catch(() => null)
    if (shownTop === null || !isInsideFolder(shownTop, folder, windows) || !isInsideFolder(folder, shownTop, windows)) return false
    const head = await deps.git(folder, ["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(() => null)
    return head?.code === 0 && head.stdout.trim() === branch
  }

  // Claude Code may run the hook twice when it is both installed and passed for the run; the second waits for the first.
  const enter = (paneId: string, cwd: string): Promise<string | null> => {
    const running = inFlight.get(paneId)
    if (running) return running
    const next = enterOnce(paneId, cwd).finally(() => inFlight.delete(paneId))
    inFlight.set(paneId, next)
    return next
  }

  return { guard, enter }
}
