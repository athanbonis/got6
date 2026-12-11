import { expect, test } from "vitest"
import type { GitRunner } from "../../src/server/core/git.js"
import { NO_WORKTREE_NOTE, SETUP_STARTED_NOTE } from "../../src/server/worktrees/setupCommand.js"
import { createSetupGate, runSetupJob, waitForWorktree } from "../../src/server/worktrees/worktreeSetupRun.js"

const listing = (branch: string | null): string =>
  ["worktree C:/repo", "HEAD abc", "branch refs/heads/main", "", ...(branch === null ? [] : [`worktree C:/repo/.claude/worktrees/x`, "HEAD def", `branch refs/heads/${branch}`, ""])].join("\n")

test("waits until git lists the agent's worktree", async () => {
  let calls = 0
  const git: GitRunner = async () => ({ code: 0, stdout: listing(++calls >= 3 ? "worktree-x" : null), stderr: "" })
  const waits: number[] = []
  expect(await waitForWorktree("C:/repo", "worktree-x", git, async (ms) => void waits.push(ms), 5)).toBe("C:/repo/.claude/worktrees/x")
  expect(waits).toHaveLength(2)
})

test("gives up when the worktree never shows", async () => {
  const git: GitRunner = async () => ({ code: 0, stdout: listing(null), stderr: "" })
  expect(await waitForWorktree("C:/repo", "worktree-x", git, async () => undefined, 3)).toBeNull()
})

test("a setup job holds the gate, notes start and end, then opens it", async () => {
  const gate = createSetupGate()
  const notes: string[] = []
  let heldDuringRun = false
  await runSetupJob(
    { paneId: "p1", command: "pnpm i", folder: async () => "C:/wt" },
    {
      gate,
      run: async (command, cwd) => {
        heldDuringRun = gate.running("p1")
        expect([command, cwd]).toEqual(["pnpm i", "C:/wt"])
        return { code: 0, timedOut: false, ms: 5000, tail: "" }
      },
      note: async (text) => void notes.push(text),
      redact: (text) => text,
    },
  )
  expect(heldDuringRun).toBe(true)
  expect(gate.running("p1")).toBe(false)
  expect(notes).toEqual([SETUP_STARTED_NOTE, "Worktree set up in 5s."])
})

test("no folder, a failing note or a failing run still opens the gate", async () => {
  const gate = createSetupGate()
  const notes: string[] = []
  await runSetupJob({ paneId: "p1", command: "x", folder: async () => null }, { gate, run: async () => ({ code: 0, timedOut: false, ms: 0, tail: "" }), note: async (text) => void notes.push(text), redact: (t) => t })
  expect(notes).toEqual([NO_WORKTREE_NOTE])
  expect(gate.running("p1")).toBe(false)

  await runSetupJob({ paneId: "p2", command: "x", folder: async () => "C:/wt" }, { gate, run: async () => Promise.reject(new Error("boom")), note: async () => Promise.reject(new Error("store")), redact: (t) => t })
  expect(gate.running("p2")).toBe(false)

  const said: string[] = []
  await runSetupJob({ paneId: "p3", command: "x", folder: async () => "C:/wt" }, { gate, run: async () => Promise.reject(new Error("boom")), note: async (text) => void said.push(text), redact: (t) => t })
  expect(said.at(-1)).toBe("Worktree setup could not run. The agent started anyway.\n\nboom")
})
