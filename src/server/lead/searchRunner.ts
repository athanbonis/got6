import { mkdtempSync, realpathSync, rmSync, statSync } from "node:fs"
import path from "node:path"
import { createLineSplitter, type HeadlessAgent, type SearchFound } from "../engine/headless.js"
import { startOwned, type OwnedProcess } from "../engine/ownedProcess.js"

// One web search as a process of its own (the agent kind's HeadlessSearch): in a fresh empty folder, without Got6's
// variables, with a time limit. The process, all it started and the folder are gone when it ends, is stopped, or Got6 exits.

export interface SearchSpec {
  query: string
  signal: AbortSignal
  timeoutMs: number
  // The lead's own start arguments (its model).
  args: readonly string[]
  // The login folder of the account the lead runs on; null: the usual login. Never another login in its place.
  accountFolder: string | null
}

export interface SearchRunner {
  // This kind can search this way.
  can(kind: string): boolean
  run(kind: string, spec: SearchSpec): Promise<SearchFound>
  // Ends every running search now; for when Got6 exits.
  killAll(): void
}

export interface SearchRunnerDeps {
  headlessFor: (kind: string) => HeadlessAgent | null
  // The environment the process starts from, without Got6's own secrets.
  env: () => Record<string, string>
  // Where the folders are made.
  tmp: () => string
}

const MAX_LINE = 8 * 1024 * 1024
// After a polite end signal, how long before the whole tree is ended for good.
const KILL_GRACE_MS = 2000
// When Got6 exits: how long a running search has to end by itself.
const EXIT_GRACE_MS = 300

const STOPPED = { ok: false as const, note: "The search was stopped." }
const ACCOUNT_GONE = "The lead's account login folder is gone, so it can't search. Add the account again, or start the lead on another one."

function isFolder(folder: string): boolean {
  try {
    return statSync(folder).isDirectory()
  } catch {
    return false
  }
}

function removeFolder(folder: string): void {
  try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 })
  } catch {
    // Still held open (Windows); it is empty and in the temp folder.
  }
}

// The process leads its own group, so this also ends a child that outlived it. Windows ends the tree by itself (kill).
function endGroup(proc: OwnedProcess): void {
  if (process.platform === "win32" || proc.pid === undefined) return
  try {
    process.kill(-proc.pid, "SIGKILL")
  } catch {
    // Already gone.
  }
}

export function createSearchRunner(deps: SearchRunnerDeps): SearchRunner {
  const live = new Map<OwnedProcess, string>()

  return {
    can: (kind) => deps.headlessFor(kind)?.search !== undefined,
    async run(kind, spec) {
      if (spec.signal.aborted) return STOPPED
      const agent = deps.headlessFor(kind)
      const search = agent?.search
      if (!agent || !search) return { ok: false, note: "This agent can't search this way." }
      const launch = agent.launch ? agent.launch() : { file: agent.command, prefix: [] }
      if (launch === null) return { ok: false, note: `${agent.command} was not found.` }
      const args = [...launch.prefix, ...search.args(spec.args)]
      let account: Record<string, string> = {}
      if (spec.accountFolder !== null) {
        const accountEnv = agent.accountEnv?.(spec.accountFolder)
        if (accountEnv === undefined) return { ok: false, note: "This agent can't search on an added account." }
        if (!isFolder(spec.accountFolder)) return { ok: false, note: ACCOUNT_GONE }
        account = accountEnv
      }
      const env = { ...Object.fromEntries(Object.entries(deps.env()).filter(([name]) => !name.toUpperCase().startsWith("GOT6_"))), ...account }
      const folder = realpathSync(mkdtempSync(path.join(deps.tmp(), "got6-search-")))
      let proc: OwnedProcess
      try {
        proc = startOwned(launch.file, args, folder, env)
      } catch {
        removeFolder(folder)
        return { ok: false, note: `${agent.command} could not start.` }
      }
      live.set(proc, folder)

      return new Promise((resolve) => {
        let found: SearchFound | null = null
        let exited = false
        let force: NodeJS.Timeout | null = null
        // The first outcome counts. The answer waits for the process to be gone.
        const end = (outcome: SearchFound): void => {
          if (found !== null) return
          found = outcome
          clearTimeout(limit)
          spec.signal.removeEventListener("abort", onAbort)
          if (exited) return
          proc.closeInput()
          void proc.kill().catch(() => undefined)
          force = setTimeout(() => {
            endGroup(proc)
            gone()
          }, KILL_GRACE_MS)
        }
        const gone = (): void => {
          if (!live.delete(proc)) return
          if (force !== null) clearTimeout(force)
          removeFolder(folder)
          resolve(found ?? STOPPED)
        }
        const onAbort = (): void => end(STOPPED)
        const limit = setTimeout(() => end({ ok: false, note: `It took too long: over ${Math.round(spec.timeoutMs / 1000)} seconds.` }), spec.timeoutMs)
        spec.signal.addEventListener("abort", onAbort, { once: true })
        proc.onExit((code, error) => {
          exited = true
          endGroup(proc)
          end({ ok: false, note: error === null ? `${agent.command} ended before it answered (exit code ${code ?? "none"}).` : `${agent.command} could not start (${error}).` })
          gone()
        })
        const session = search.session({ query: spec.query, cwd: folder, env }, { write: (text) => proc.write(text), done: end })
        const split = createLineSplitter(MAX_LINE)
        proc.onOutput((chunk) => {
          for (const line of split(chunk)) if (found === null) session.readLine(line)
        })
      })
    },
    killAll() {
      if (live.size === 0) return
      const all = [...live]
      for (const [proc] of all) proc.killNow()
      // Nothing can wait while Got6 exits, so this blocks for a moment, then ends what ignored the polite signal.
      if (process.platform !== "win32") Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, EXIT_GRACE_MS)
      for (const [proc, folder] of all) {
        endGroup(proc)
        removeFolder(folder)
      }
    },
  }
}
