import type { GitRunner } from "../core/git.js"
import { NO_WORKTREE_NOTE, SETUP_STARTED_NOTE, setupDoneNote, type RunSetup } from "./setupCommand.js"
import { linkedWorktreePath } from "./worktreeCleanup.js"

// Agents whose new worktree is still being set up; nothing is sent to them until it ends.
export interface SetupGate {
  running(paneId: string): boolean
  begin(paneId: string): void
  end(paneId: string): void
}

export function createSetupGate(): SetupGate {
  const panes = new Set<string>()
  return {
    running: (paneId) => panes.has(paneId),
    begin: (paneId) => {
      panes.add(paneId)
    },
    end: (paneId) => {
      panes.delete(paneId)
    },
  }
}

export const WORKTREE_WAIT_TRIES = 120
export const WORKTREE_WAIT_MS = 1000

// The agent makes its own worktree as it starts; this waits for git to list it.
export async function waitForWorktree(repo: string, branch: string, git: GitRunner, wait: (ms: number) => Promise<void>, tries: number = WORKTREE_WAIT_TRIES): Promise<string | null> {
  for (let attempt = 0; attempt < tries; attempt++) {
    if (attempt > 0) await wait(WORKTREE_WAIT_MS)
    const listed = await git(repo, ["worktree", "list", "--porcelain"]).catch(() => null)
    const found = listed !== null && listed.code === 0 ? linkedWorktreePath(listed.stdout, branch) : null
    if (found !== null) return found
  }
  return null
}

export interface SetupJob {
  paneId: string
  command: string
  // The worktree folder, found once it exists; null when it never appeared.
  folder: () => Promise<string | null>
}

export interface SetupJobDeps {
  gate: SetupGate
  run: RunSetup
  note: (text: string) => Promise<void>
  // Takes Got6's own secrets out of the output.
  redact: (text: string) => string
}

// Runs once, with the gate held throughout; a lost note never stops it, and the gate always opens again.
export async function runSetupJob(job: SetupJob, deps: SetupJobDeps): Promise<void> {
  const { gate, run, redact } = deps
  const note = (text: string): Promise<void> => deps.note(text).catch(() => undefined)
  gate.begin(job.paneId)
  try {
    const folder = await job.folder().catch(() => null)
    if (folder === null) {
      await note(NO_WORKTREE_NOTE)
      return
    }
    await note(SETUP_STARTED_NOTE)
    const result = await run(job.command, folder).catch((error: unknown) => ({ code: null, timedOut: false, ms: 0, tail: error instanceof Error ? error.message : String(error) }))
    await note(setupDoneNote(result, redact))
  } finally {
    gate.end(job.paneId)
  }
}
