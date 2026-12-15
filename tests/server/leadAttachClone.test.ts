import { expect, test, vi } from "vitest"
import { createCloneJobs } from "../../src/server/repos/cloneJobs.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { createLeadSpaces } from "../../src/server/lead/leadSpaces.js"
import { createStructural, createStructuralLimiter } from "../../src/server/lead/leadStructural.js"
import { createSendLimiter } from "../../src/server/lead/leadTasks.js"
import { findAgent } from "../../src/server/lead/leadTools.js"
import type { CloneResult } from "../../src/server/repos/managedRepo.js"
import type { NewDoneEntry } from "../../src/shared/leadDone.js"

const SNAP: EngineSnapshot = {
  spaces: [
    { id: "w2", label: "docs" },
    { id: "desk", label: "Lead desk" },
  ],
  agents: [{ paneId: "lead", tabId: "t9", workspaceId: "desk", name: "Got6", agentType: "claude", status: "idle", sessionId: "s9", cwd: "C:/d" }],
}

// attach_repo in the background: returns at once, holds the approval until the clone ends, one clone per repo.
function setup(options: { present?: boolean; approved?: boolean; repoSpace?: boolean; clone: () => Promise<CloneResult> }) {
  const calls: { method: string; url: string; body: unknown }[] = []
  const done: NewDoneEntry[] = []
  const route = async (method: string, url: string, body: unknown) => {
    calls.push({ method, url, body })
    return { status: 201, body: { id: "r-3" } }
  }
  const structural = createStructural({
    route,
    active: () => null,
    leadPaneId: () => "lead",
    deskWorkspaceId: () => "desk",
    isMine: () => false,
    sends: createSendLimiter(() => 0),
    structural: createStructuralLimiter(() => 0),
    note: async () => undefined,
    done: async (entry) => void done.push(entry),
  })
  const jobs = createCloneJobs()
  const taken: string[] = []
  const notices: string[] = []
  const spaces = createLeadSpaces({
    route,
    structural,
    deskWorkspaceId: () => "desk",
    leadPaneId: () => "lead",
    isMine: () => false,
    findAgent: (snapshot, agent, space) => findAgent(snapshot, "desk", agent, space),
    groups: () => [],
    about: () => ({ topic: "", links: [] }),
    attached: () => [],
    clones: { allowed: () => options.approved !== false && !taken.includes("acme/web"), take: (repo) => (taken.push(repo), true) },
    ...(options.repoSpace === undefined ? {} : { repoSpace: async () => options.repoSpace === true }),
    background: { jobs, present: async () => options.present === true, clone: options.clone, notice: (text) => void notices.push(text) },
  })
  return { spaces, calls, done, jobs, taken, notices }
}

test("attach_repo clones in the background, tells the lead when done, and uses the approval up only then", async () => {
  let finish: (result: CloneResult) => void = () => undefined
  const { spaces, calls, jobs, taken, notices, done } = setup({ clone: () => new Promise((resolve) => (finish = resolve)) })
  expect(await spaces.attachRepo({ space: "docs", repo: "acme/web" }, SNAP)).toEqual({ ok: true, text: "Cloning acme/web… I'll tell you when it's done." })
  expect(calls).toEqual([])
  expect(taken).toEqual([])
  expect(jobs.forSpace("w2")).toEqual(["acme/web"])
  // A second call while it runs starts nothing.
  expect(await spaces.attachRepo({ space: "docs", repo: "acme/web" }, SNAP)).toEqual({ ok: true, text: "Already cloning acme/web." })
  finish({ ok: true, path: "C:/m/acme/web", cloned: true })
  await vi.waitFor(() => expect(notices).toHaveLength(1))
  expect(calls).toEqual([{ method: "POST", url: "/api/spaces/w2/repos", body: { repo: "acme/web" } }])
  expect(notices[0]).toContain("Cloned acme/web and attached it to docs")
  expect(taken).toEqual(["acme/web"])
  expect(jobs.forSpace("w2")).toEqual([])
  expect(done).toEqual([expect.objectContaining({ tool: "attach_repo", result: "attached" })])
})

test("a failed background clone attaches nothing and tells the lead why", async () => {
  const { spaces, calls, jobs, taken, notices } = setup({ clone: async () => ({ ok: false, error: "clone_failed", stderr: "error: unable to create file a: Filename too long\nfatal: checkout failed" }) })
  await spaces.attachRepo({ space: "docs", repo: "acme/web" }, SNAP)
  await vi.waitFor(() => expect(notices).toHaveLength(1))
  expect(notices[0]).toContain("Cloning acme/web failed")
  expect(notices[0]).toContain("too long")
  expect(notices[0]).toContain("fatal: checkout failed")
  expect(calls).toEqual([])
  expect(taken).toEqual(["acme/web"])
  expect(jobs.running("acme/web")).toBe(false)
})

test("a repo already there is attached at once, as before", async () => {
  const { spaces, calls, taken, notices } = setup({ present: true, clone: async () => ({ ok: false, error: "clone_failed" }) })
  expect(await spaces.attachRepo({ space: "docs", repo: "acme/web" }, SNAP)).toEqual({ ok: true, text: "Attached acme/web to docs." })
  expect(calls).toHaveLength(1)
  expect(taken).toEqual([])
  expect(notices).toEqual([])
})

test("a repo already there needs no clone card; one not there still does", async () => {
  const here = setup({ present: true, clone: async () => ({ ok: false, error: "clone_failed" }), approved: false })
  expect(await here.spaces.attachRepo({ space: "docs", repo: "acme/web" }, SNAP)).toEqual({ ok: true, text: "Attached acme/web to docs." })
  const missing = setup({ clone: async () => ({ ok: false, error: "clone_failed" }), approved: false })
  const refused = await missing.spaces.attachRepo({ space: "docs", repo: "acme/web" }, SNAP)
  expect(refused.ok).toBe(false)
  expect(missing.calls).toEqual([])
})

test("for a repo space attach_repo clones nothing and points to a card with the attach_repo action", async () => {
  const clone = vi.fn(async (): Promise<CloneResult> => ({ ok: true, path: "C:/m/acme/web", cloned: true }))
  const { spaces, calls, jobs, taken } = setup({ repoSpace: true, clone })
  const result = await spaces.attachRepo({ space: "docs", repo: "acme/web" }, SNAP)
  expect(result.ok).toBe(false)
  expect(JSON.stringify(result)).toContain("attach_repo")
  expect(clone).not.toHaveBeenCalled()
  expect(calls).toEqual([])
  expect(taken).toEqual([])
  expect(jobs.forSpace("w2")).toEqual([])
})
