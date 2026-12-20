import { expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import type { NewDoneEntry } from "../../src/shared/leadDone.js"
import type { SpaceGroup } from "../../src/shared/spaceGroups.js"
import { createCloneJobs } from "../../src/server/repos/cloneJobs.js"
import { createLeadSpaces } from "../../src/server/lead/leadSpaces.js"
import { createStructural, createStructuralLimiter, LEAD_TOOL_TIERS, STRUCTURAL_PER_HOUR, STRUCTURAL_WINDOW_MS } from "../../src/server/lead/leadStructural.js"
import { createSendLimiter } from "../../src/server/lead/leadTasks.js"
import { findAgent } from "../../src/server/lead/leadTools.js"
import { LEAD_TOOL_NAMES } from "../../src/server/engine/toolNames.js"

const SNAP: EngineSnapshot = {
  spaces: [
    { id: "w1", label: "payments" },
    { id: "w2", label: "docs" },
    { id: "desk", label: "Lead desk" },
  ],
  agents: [
    { paneId: "p1", tabId: "t1", workspaceId: "w1", name: "athena", agentType: "codex", status: "idle", sessionId: "s1", cwd: "C:/a" },
    { paneId: "p2", tabId: "t2", workspaceId: "w1", name: "minerva", agentType: "claude", status: "idle", sessionId: "s2", cwd: "C:/b" },
    { paneId: "lead", tabId: "t9", workspaceId: "desk", name: "Got6", agentType: "claude", status: "idle", sessionId: "s9", cwd: "C:/d" },
  ],
}

type Call = { method: string; url: string; body: unknown }

function structuralSetup(answer: (call: Call) => { status: number; body?: unknown } = () => ({ status: 204 }), options: { paused?: boolean; now?: () => number } = {}) {
  const calls: Call[] = []
  const done: NewDoneEntry[] = []
  const notes: { workspaceId: string; text: string }[] = []
  const route = async (method: string, url: string, body: unknown) => {
    const call = { method, url, body }
    calls.push(call)
    const reply = answer(call)
    return { status: reply.status, body: reply.body ?? null }
  }
  const structural = createStructural({
    route,
    active: () => (options.paused ? "paused" : null),
    leadPaneId: () => "lead",
    deskWorkspaceId: () => "desk",
    isMine: () => false,
    sends: createSendLimiter(() => 0),
    structural: createStructuralLimiter(options.now ?? (() => 0)),
    note: async (source, text) => void notes.push({ workspaceId: source.workspaceId, text }),
    done: async (entry) => void done.push(entry),
  })
  return { calls, done, notes, route, structural }
}

function setup(answer?: (call: Call) => { status: number; body?: unknown }, options: { present?: boolean; approved?: boolean; taken?: string[]; mine?: string[]; groups?: SpaceGroup[]; paused?: boolean; accounts?: boolean } = {}) {
  const base = structuralSetup(answer, options)
  const spaces = createLeadSpaces({
    route: base.route,
    structural: base.structural,
    deskWorkspaceId: () => "desk",
    leadPaneId: () => "lead",
    isMine: (agent) => (options.mine ?? []).includes(agent.name),
    findAgent: (snapshot, agent, space) => findAgent(snapshot, "desk", agent, space),
    groups: () => options.groups ?? [],
    about: () => ({ topic: "old topic", links: [{ label: "Board", url: "https://example.com/" }] }),
    attached: () => [
      { id: "r-1", name: "api", path: "C:/managed/acme/api", github: "acme/api" },
      { id: "r-2", name: "tools", path: "D:/code/tools" },
    ],
    // The owner already picked a clone card; the gate itself is in repoTrust.test.ts.
    clones: { allowed: () => options.approved !== false, take: (repo) => (options.approved === false ? false : (options.taken?.push(repo), true)) },
    ...(options.present === undefined ? {} : { background: { jobs: createCloneJobs(), present: async () => options.present === true, clone: async () => ({ ok: false as const, error: "clone_failed" as const }), notice: () => undefined } }),
    ...(options.accounts ? { accounts: () => [{ kind: "claude", label: "Claude", defaultId: null, accounts: [{ id: "work01", label: "Work" }] }] } : {}),
  })
  return { ...base, spaces }
}

test("every lead tool has a tier in code", () => {
  for (const name of LEAD_TOOL_NAMES) expect(LEAD_TOOL_TIERS[name], name).toBeDefined()
})

test("create_space clones the repo, makes the space through the owner's routes and logs it", async () => {
  const { spaces, calls, done, notes } = setup((call) =>
    call.url === "/api/repos/clone" ? { status: 201, body: { path: "C:/managed/acme/api" } } : call.url === "/api/spaces" ? { status: 201, body: { workspaceId: "w9" } } : { status: 204 },
  )
  const made = await spaces.createSpace({ name: "api", emoji: "🚀", topic: "The API", repo: "acme/api" }, SNAP)
  expect(made).toEqual({ ok: true, text: "Created api with acme/api." })
  expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual(["POST /api/repos/clone", "POST /api/spaces", "PUT /api/spaces/w9/emoji", "PUT /api/spaces/w9/about"])
  expect(calls[1]?.body).toEqual({ name: "api", cwd: "C:/managed/acme/api" })
  expect(done).toEqual([expect.objectContaining({ tool: "create_space", result: "created", targets: [expect.objectContaining({ kind: "space", id: "w9" })], undo: expect.any(String) })])
  expect(notes.map((note) => note.workspaceId)).toEqual(["desk", "w9"])
})

test("create_space on a repo already on disk needs no card; one not on disk still does and uses it up", async () => {
  const answer = (call: Call) => (call.url === "/api/repos/clone" ? { status: 200, body: { path: "C:/managed/acme/api" } } : call.url === "/api/spaces" ? { status: 201, body: { workspaceId: "w9" } } : { status: 204 })
  const here = setup(answer, { present: true, approved: false })
  expect((await here.spaces.createSpace({ name: "api", repo: "acme/api" }, SNAP)).ok).toBe(true)
  const missing = setup(answer, { present: false, approved: false })
  expect(await missing.spaces.createSpace({ name: "api", repo: "acme/api" }, SNAP)).toEqual({ ok: false, error: expect.stringContaining("needs the owner") })
  expect(missing.calls).toEqual([])
  const taken: string[] = []
  const cloned = setup(answer, { present: false, taken })
  expect((await cloned.spaces.createSpace({ name: "api", repo: "acme/api" }, SNAP)).ok).toBe(true)
  expect(taken).toEqual(["acme/api"])
})

test("create_space refuses a local path and route errors, and logs nothing", async () => {
  const { spaces, done } = setup(() => ({ status: 409, body: { error: "name_taken" } }))
  expect(await spaces.createSpace({ name: "api", repo: "C:/code/api" }, SNAP)).toEqual({ ok: false, error: expect.stringContaining("Decisions") })
  expect(await spaces.createSpace({ name: "payments" }, SNAP)).toEqual({ ok: false, error: expect.stringContaining("taken") })
  expect(done).toEqual([])
})

test("rename: a space or an agent, never the desk, the lead or a mine agent", async () => {
  const { spaces, calls, done } = setup(undefined, { mine: ["minerva"] })
  expect(await spaces.rename({ space: "payments", name: "billing" }, SNAP)).toEqual({ ok: true, text: "Renamed payments to billing." })
  expect(await spaces.rename({ agent: "athena", name: "hermes" }, SNAP)).toEqual({ ok: true, text: "Renamed athena to hermes." })
  expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual(["PATCH /api/spaces/w1", "PATCH /api/agents/p1"])
  expect(done.map((entry) => entry.undo)).toEqual(["rename space billing to payments", "rename agent hermes to athena"])
  expect((await spaces.rename({ space: "Lead desk", name: "x" }, SNAP)).ok).toBe(false)
  expect(await spaces.rename({ agent: "minerva", name: "x" }, SNAP)).toEqual({ ok: false, error: expect.stringContaining("mine") })
  expect((await spaces.rename({ agent: "Got6", name: "x" }, SNAP)).ok).toBe(false)
  expect((await spaces.rename({ space: "payments", agent: "athena", name: "x" }, SNAP)).ok).toBe(false)
  expect(calls).toHaveLength(2)
})

test("set_space_about passes a local design page path on, for the route to check", async () => {
  const { spaces, calls } = setup()
  const url = "C:\\x\\proj\\.superpowers\\design\\reports\\a.html"
  const links = [
    { label: "Report", url },
    { label: "Web", url: "https://example.com/" },
  ]
  expect((await spaces.setAbout({ space: "docs", links }, SNAP)).ok).toBe(true)
  expect(calls[0]).toMatchObject({ method: "PUT", url: "/api/spaces/w2/about", body: { links } })
})

test("set_space_about says which link the route refused, and that local .html pages are allowed", async () => {
  const { spaces } = setup(() => ({ status: 400, body: { error: "bad_url", index: 1 } }))
  const links = [
    { label: "Web", url: "https://example.com/" },
    { label: "Page", url: "/home/me/proj/.git/x.html" },
  ]
  const result = await spaces.setAbout({ space: "docs", links }, SNAP)
  expect(result).toEqual({ ok: false, error: expect.stringMatching(/^Link 2: .*\.html page/) })
  expect(result.ok ? "" : result.error).not.toContain("http or https addresses only")
})

test("set_space_about keeps what isn't given and logs the old topic as undo", async () => {
  const { spaces, calls, done } = setup()
  expect((await spaces.setAbout({ space: "docs", topic: "New docs site" }, SNAP)).ok).toBe(true)
  expect(calls[0]).toEqual({ method: "PUT", url: "/api/spaces/w2/about", body: { topic: "New docs site", links: [{ label: "Board", url: "https://example.com/" }] } })
  expect(done[0]?.undo).toContain("old topic")
  expect((await spaces.setAbout({ space: "docs" }, SNAP)).ok).toBe(false)
  expect((await spaces.setAbout({ space: "desk", topic: "x" }, SNAP)).ok).toBe(false)
})

test("group: create with a space, rename, move, place, delete keeps spaces", async () => {
  const groups: SpaceGroup[] = [{ id: "g1", name: "Work", emoji: "", collapsed: false, spaceIds: ["w1"] }]
  const { spaces, calls, done } = setup((call) => (call.method === "POST" ? { status: 201, body: { id: "g2" } } : { status: 204 }), { groups })
  expect((await spaces.group({ op: "create", group: "Side", space: "docs" }, SNAP)).ok).toBe(true)
  expect((await spaces.group({ op: "rename", group: "Work", name: "Job" }, SNAP)).ok).toBe(true)
  expect((await spaces.group({ op: "move", group: "Work", space: "docs" }, SNAP)).ok).toBe(true)
  expect((await spaces.group({ op: "place", group: "Work", place: "up" }, SNAP)).ok).toBe(true)
  expect(await spaces.group({ op: "delete", group: "Work" }, SNAP)).toEqual({ ok: true, text: "Deleted group Work; its spaces stay (payments)." })
  expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual(["POST /api/groups", "PUT /api/spaces/w2/group", "PATCH /api/groups/g1", "PUT /api/spaces/w2/group", "PATCH /api/groups/g1", "DELETE /api/groups/g1"])
  expect(done.map((entry) => entry.tool)).toEqual(["group", "group", "group", "group", "group"])
  expect((await spaces.group({ op: "move", group: "Nope", space: "docs" }, SNAP)).ok).toBe(false)
  expect((await spaces.group({ op: "move", group: "Work", space: "Lead desk" }, SNAP)).ok).toBe(false)
  expect((await spaces.group({ op: "place", group: "Work", place: "left" }, SNAP)).ok).toBe(false)
})

test("paused, nothing is changed", async () => {
  const { spaces, calls } = setup(undefined, { paused: true })
  expect(await spaces.rename({ space: "payments", name: "billing" }, SNAP)).toEqual({ ok: false, error: "paused" })
  expect(calls).toEqual([])
})

test("at most the structural limit an hour", async () => {
  let clock = 0
  const { structural } = structuralSetup(undefined, { now: () => clock })
  for (let index = 0; index < STRUCTURAL_PER_HOUR; index++) {
    expect(structural.limited()).toBeNull()
    await structural.made(SNAP, { tool: "rename", targets: [], summary: "x", result: "renamed" }, null)
  }
  expect(structural.limited()).toContain("Limit reached")
  clock = STRUCTURAL_WINDOW_MS + 1
  expect(structural.limited()).toBeNull()
})

test("attach_repo: a GitHub org/repo through the owner's route; a local path goes on Decisions", async () => {
  const { spaces, calls, done } = setup(() => ({ status: 201, body: { id: "r-3" } }))
  expect(await spaces.attachRepo({ space: "docs", repo: "https://github.com/acme/web" }, SNAP)).toEqual({ ok: true, text: "Attached acme/web to docs." })
  expect(calls).toEqual([{ method: "POST", url: "/api/spaces/w2/repos", body: { repo: "acme/web" } }])
  expect(done).toEqual([expect.objectContaining({ tool: "attach_repo", result: "attached", undo: "detach_repo docs acme/web" })])
  expect(await spaces.attachRepo({ space: "docs", repo: "C:/code/web" }, SNAP)).toEqual({ ok: false, error: expect.stringContaining("Decisions") })
  expect((await spaces.attachRepo({ space: "Lead desk", repo: "acme/web" }, SNAP)).ok).toBe(false)
  expect(calls).toHaveLength(1)
})

test("attach_repo passes on the route's refusal and logs nothing", async () => {
  const { spaces, done } = setup(() => ({ status: 400, body: { error: "not_folder_space" } }))
  expect(await spaces.attachRepo({ space: "docs", repo: "acme/web" }, SNAP)).toEqual({ ok: false, error: expect.stringContaining("plain folder") })
  expect(done).toEqual([])
})

test("attach_repo new: true creates an empty local repo through the owner's route and logs it; no clone card", async () => {
  const { spaces, calls, done } = setup(() => ({ status: 201, body: { id: "r-3", name: "billing-api", path: "/home/sam/Got6/repos/billing-api" } }), { approved: false })
  expect(await spaces.attachRepo({ space: "docs", repo: " billing-api ", new: true }, SNAP)).toEqual({ ok: true, text: "Created repo billing-api at /home/sam/Got6/repos/billing-api (empty first commit) and attached it to docs." })
  expect(calls).toEqual([{ method: "POST", url: "/api/spaces/w2/repos/new", body: { name: "billing-api" } }])
  expect(done).toEqual([expect.objectContaining({ tool: "attach_repo", result: "attached", undo: "detach_repo docs billing-api" })])
  expect((await spaces.attachRepo({ space: "docs", repo: "", new: true }, SNAP)).ok).toBe(false)
  expect(calls).toHaveLength(1)
})

test("attach_repo new: true says plainly when git is missing, offers an existing repo via Decisions, and logs nothing", async () => {
  const noGit = setup(() => ({ status: 400, body: { error: "no_git" } }))
  expect(await noGit.spaces.attachRepo({ space: "docs", repo: "billing-api", new: true }, SNAP)).toEqual({ ok: false, error: expect.stringContaining("needs git") })
  expect(noGit.done).toEqual([])
  const there = setup(() => ({ status: 409, body: { error: "exists_repo", path: "/home/sam/Got6/repos/billing-api" } }))
  expect(await there.spaces.attachRepo({ space: "docs", repo: "billing-api", new: true }, SNAP)).toEqual({ ok: false, error: "A repo is already at /home/sam/Got6/repos/billing-api. A local folder needs the owner: put it on Decisions." })
  expect(there.done).toEqual([])
})

test("detach_repo detaches without confirm; live worktrees go on Decisions", async () => {
  const { spaces, calls, done } = setup()
  expect(await spaces.detachRepo({ space: "docs", repo: "acme/api" }, SNAP)).toEqual({ ok: true, text: "Detached acme/api from docs." })
  expect(calls).toEqual([{ method: "DELETE", url: "/api/spaces/w2/repos/r-1", body: {} }])
  expect(done[0]).toEqual(expect.objectContaining({ tool: "detach_repo", undo: "attach_repo docs acme/api" }))
  expect((await spaces.detachRepo({ space: "docs", repo: "nope" }, SNAP)).ok).toBe(false)
  const busy = setup(() => ({ status: 409, body: { error: "in_use", agents: ["athena"] } }))
  expect(await busy.spaces.detachRepo({ space: "docs", repo: "tools" }, SNAP)).toEqual({ ok: false, error: "athena still have worktrees in tools: put it on Decisions." })
  expect(busy.done).toEqual([])
})

test("space_link adds one link and keeps the topic and the other links", async () => {
  const { spaces, calls, done } = setup()
  expect(await spaces.spaceLink({ space: "docs", op: "add", label: "Wiki", url: "https://example.com/wiki" }, SNAP)).toEqual({ ok: true, text: "Added link Wiki on docs; 2 links now." })
  expect(calls).toEqual([
    { method: "PUT", url: "/api/spaces/w2/about", body: { topic: "old topic", links: [{ label: "Board", url: "https://example.com/" }, { label: "Wiki", url: "https://example.com/wiki" }] } },
  ])
  expect(done[0]).toEqual(expect.objectContaining({ tool: "space_link", undo: "space_link remove https://example.com/wiki in docs" }))
})

test("space_link refuses a duplicate url, a missing field, the desk and a bad op, and changes nothing", async () => {
  const { spaces, calls } = setup()
  expect((await spaces.spaceLink({ space: "docs", op: "add", label: "Again", url: "https://example.com/" }, SNAP)).ok).toBe(false)
  expect((await spaces.spaceLink({ space: "docs", op: "add", label: "No url" }, SNAP)).ok).toBe(false)
  expect((await spaces.spaceLink({ space: "desk", op: "add", label: "x", url: "https://x.example/" }, SNAP)).ok).toBe(false)
  expect((await spaces.spaceLink({ space: "docs", op: "swap", label: "x", url: "https://x.example/" }, SNAP)).ok).toBe(false)
  expect(calls).toEqual([])
})

test("space_link removes one link by url or by a unique label; an unknown one is refused", async () => {
  const byUrl = setup()
  expect(await byUrl.spaces.spaceLink({ space: "docs", op: "remove", url: "https://example.com/" }, SNAP)).toEqual({ ok: true, text: "Removed link Board on docs; 0 links now." })
  expect(byUrl.calls[0]).toEqual({ method: "PUT", url: "/api/spaces/w2/about", body: { topic: "old topic", links: [] } })
  const byLabel = setup()
  expect((await byLabel.spaces.spaceLink({ space: "docs", op: "remove", label: "board" }, SNAP)).ok).toBe(true)
  const none = setup()
  expect(await none.spaces.spaceLink({ space: "docs", op: "remove", label: "Nope" }, SNAP)).toMatchObject({ ok: false, error: expect.stringContaining("No such link") })
  expect(none.calls).toEqual([])
  expect(none.done).toEqual([])
})

test("space_link passes on the route's refusal and logs nothing", async () => {
  const bad = setup(() => ({ status: 400, body: { error: "bad_url" } }))
  expect((await bad.spaces.spaceLink({ space: "docs", op: "add", label: "x", url: "http://nope" }, SNAP)).ok).toBe(false)
  expect(bad.done).toEqual([])
})

function deleteSetup(options: { allowed?: boolean; idle?: boolean; delete?: { status: number; body?: unknown } } = {}) {
  let allowed = options.allowed ?? true
  const worktrees = [
    { paneId: "p1", agentName: "athena", branch: "feat/a", path: "C:/wt/a", removable: true, reason: null },
    { paneId: "p2", agentName: "minerva", branch: "feat/b", path: "C:/wt/b", removable: false, reason: "2 unpushed commits" },
  ]
  const base = structuralSetup((call) =>
    call.method === "GET" ? { status: 200, body: { worktrees } } : call.method === "DELETE" ? (options.delete ?? { status: 204 }) : { status: 204 },
  )
  const spaces = createLeadSpaces({
    route: base.route,
    structural: base.structural,
    deskWorkspaceId: () => "desk",
    leadPaneId: () => "lead",
    isMine: () => false,
    isIdle: () => options.idle ?? true,
    findAgent: (snapshot, agent, space) => findAgent(snapshot, "desk", agent, space),
    groups: () => [],
    about: () => ({ topic: "", links: [] }),
    attached: () => [],
    deletes: { allowed: () => allowed, take: () => (allowed ? ((allowed = false), true) : false), allow: () => ((allowed = true), "done" as const) },
  })
  return { ...base, spaces }
}

const deletes = (calls: Call[]) => calls.filter((call) => call.method === "DELETE")

test("delete_space preview lists what goes and what is kept, and deletes nothing", async () => {
  const { spaces, calls } = deleteSetup({ allowed: false })
  const result = await spaces.deleteSpace({ space: "payments", preview: true }, SNAP)
  expect(result).toMatchObject({ ok: true, text: expect.stringContaining("athena, minerva") })
  expect(result).toMatchObject({ text: expect.stringContaining("Clean worktrees removed: athena (feat/a)") })
  expect(result).toMatchObject({ text: expect.stringContaining("minerva on feat/b at C:/wt/b: 2 unpushed commits") })
  expect(deletes(calls)).toEqual([])
})

test("delete_space without the owner's card is refused and deletes nothing", async () => {
  const { spaces, calls, done } = deleteSetup({ allowed: false })
  expect(await spaces.deleteSpace({ space: "payments" }, SNAP)).toMatchObject({ ok: false, error: expect.stringContaining("needs the owner") })
  expect(deletes(calls)).toEqual([])
  expect(done).toEqual([])
})

test("delete_space refuses while an agent is running and deletes nothing", async () => {
  const { spaces, calls } = deleteSetup({ idle: false })
  expect(await spaces.deleteSpace({ space: "payments" }, SNAP)).toMatchObject({ ok: false, error: expect.stringContaining("still running") })
  expect(deletes(calls)).toEqual([])
})

test("delete_space with the card deletes once, lists kept worktrees and logs it", async () => {
  const { spaces, calls, done } = deleteSetup()
  const result = await spaces.deleteSpace({ space: "payments" }, SNAP)
  expect(result).toMatchObject({ ok: true, text: expect.stringContaining("Deleted payments") })
  expect(result).toMatchObject({ text: expect.stringContaining("Kept, not deleted: minerva on feat/b") })
  expect(deletes(calls)).toEqual([{ method: "DELETE", url: "/api/spaces/w1", body: { confirmName: "payments" } }])
  expect(done[0]).toEqual(expect.objectContaining({ tool: "delete_space" }))
  expect((await spaces.deleteSpace({ space: "payments" }, SNAP)).ok).toBe(false)
  expect(deletes(calls)).toHaveLength(1)
})

test("delete_space: the route's 409 agents_running refuses and the owner's pick stays", async () => {
  const { spaces, done } = deleteSetup({ delete: { status: 409, body: { error: "agents_running", agents: ["athena"] } } })
  expect(await spaces.deleteSpace({ space: "payments" }, SNAP)).toMatchObject({ ok: false, error: expect.stringContaining("athena still running") })
  expect(done).toEqual([])
  expect(await spaces.deleteSpace({ space: "payments", preview: true }, SNAP)).toMatchObject({ ok: true, text: expect.stringContaining("already picked") })
})

test("delete_space refuses the desk and an unknown space", async () => {
  const { spaces, calls } = deleteSetup()
  expect((await spaces.deleteSpace({ space: "desk" }, SNAP)).ok).toBe(false)
  expect((await spaces.deleteSpace({ space: "nope" }, SNAP)).ok).toBe(false)
  expect(calls).toEqual([])
})

test("create_space with an account sets the space's account through the owner's route; a bad name refuses before anything is made", async () => {
  const answer = (call: Call) => (call.url === "/api/spaces" ? { status: 201, body: { workspaceId: "w9" } } : { status: 204 })
  const { spaces, calls } = setup(answer, { accounts: true })
  expect(await spaces.createSpace({ name: "Project X", account: "2nd" }, SNAP)).toEqual({ ok: true, text: "Created Project X, Claude on Work." })
  expect(calls).toContainEqual({ method: "PUT", url: "/api/spaces/w9/account", body: { kind: "claude", accountId: "work01" } })
  const other = setup(answer, { accounts: true })
  expect(await other.spaces.createSpace({ name: "Project Y", account: "5th" }, SNAP)).toMatchObject({ ok: false })
  expect(other.calls).toEqual([])
  const none = setup(answer)
  expect(await none.spaces.createSpace({ name: "Project Z", account: "Work" }, SNAP)).toMatchObject({ ok: false })
})

test("set_space_about sets only the account when only that is given, and logs it", async () => {
  const { spaces, calls, done } = setup(undefined, { accounts: true })
  expect(await spaces.setAbout({ space: "docs", account: "Work" }, SNAP)).toEqual({ ok: true, text: "Set Claude account Work on docs." })
  expect(calls).toEqual([{ method: "PUT", url: "/api/spaces/w2/account", body: { kind: "claude", accountId: "work01" } }])
  expect(done).toEqual([expect.objectContaining({ tool: "set_space_about" })])
})
