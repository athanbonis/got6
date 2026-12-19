import { spawnSync } from "node:child_process"
import Fastify from "fastify"
import { expect, test } from "vitest"
import { compactionThrash } from "../../src/shared/compactionThrash.js"
import { autoHandoverPercent, shouldAutoHandover, type AutoHandoverFacts } from "../../src/server/handover/autoHandover.js"
import { claudeCompactionPoint, claudeMergeArgs, claudeCompactHookArgs, claudeWorktreeHookArgs, mergeInlineSettings } from "../../src/server/engine/claude/claudeHeadless.js"
import { compactContext, compactInstructions, createCompactHook, MAX_COMPACT_INSTRUCTIONS, parseCompactBody } from "../../src/server/engine/claude/compactHook.js"
import { registerCompactHookRoutes } from "../../src/server/engine/claude/compactHookRoutes.js"
import { compactHookSettings, COMPACT_HOOK_SCRIPT } from "../../src/server/engine/claude/installHook.js"
import { autoAskedNoteText, NOTEBOOK_ASK, notebookFromReply } from "../../src/server/handover/handoverText.js"
import { NOTEBOOK_LIMIT_TEXT } from "../../src/shared/notebook.js"
import { memoryNotebooks } from "../../src/server/handover/notebooks.js"

const AGENT = { workspaceId: "w1", paneId: "w1:p1", name: "Ada" }

function hook(file: string | null = null, text: string | null = null, now: () => number = () => 0) {
  const notebooks = memoryNotebooks()
  const notes: string[] = []
  const handed: unknown[] = []
  const compact = createCompactHook({
    findAgent: (paneId) => (paneId === AGENT.paneId ? AGENT : undefined),
    notebooks,
    notebookFromReply,
    decisionsFileOf: () => file,
    decisionsText: () => text,
    now,
    addNote: async (_source, note, _shift, _lead, handover) => {
      notes.push(note)
      handed.push(handover)
    },
  })
  return { compact, notebooks, notes, handed }
}
const body = (event: "precompact" | "postcompact" | "sessionstart", extra: object = {}) => ({ event, paneId: AGENT.paneId, sessionId: "s1", trigger: "auto", summary: null, ...extra })

test("the compaction instructions use the notebook headings, name the decisions file, and stay under 10K", () => {
  const text = compactInstructions("C:/d/DECISIONS.md", "x".repeat(20_000))
  expect(text.length).toBeLessThanOrEqual(MAX_COMPACT_INSTRUCTIONS)
  expect(text).toContain("C:/d/DECISIONS.md")
  for (const heading of ["Goal", "Decisions", "Open questions", "Current state", "Owner preferences", "Links"]) {
    expect(text).toContain(heading)
    expect(NOTEBOOK_ASK).toContain(heading)
  }
  expect(compactInstructions(null, null)).not.toContain("DECISIONS")
  expect(text).toContain(NOTEBOOK_LIMIT_TEXT)
})

test("compaction context: the notebook, or only a pointer when the summary was just saved as the notebook", () => {
  expect(compactContext("Goal: x", "D.md", false)).toContain("Goal: x")
  expect(compactContext("Goal: x", "D.md", true)).not.toContain("Goal: x")
  expect(compactContext("Goal: x", "D.md", true)).toContain("D.md")
  expect(compactContext(null, null, false)).toBeNull()
})

test("PreCompact answers instructions; PostCompact saves the summary as the notebook and adds a note; SessionStart hands back a pointer once", async () => {
  const { compact, notebooks, notes, handed } = hook("D.md", "Decisions: a")
  expect(await compact.handle(parseCompactBody(body("precompact"))!)).toContain("Decisions: a")
  expect(await compact.handle(parseCompactBody(body("postcompact", { summary: "## Goal\nShip it" }))!)).toBeNull()
  expect(notebooks.files.get(AGENT.paneId)).toBe("## Goal\nShip it")
  expect(notes).toHaveLength(1)
  // No stale reading: the note shows no size.
  expect(handed).toEqual([{ kind: "compact", tokens: null }])
  const first = await compact.handle(parseCompactBody(body("sessionstart"))!)
  expect(first).not.toContain("Ship it")
  // A later session start (no new summary) hands back the saved notebook itself.
  expect(await compact.handle(parseCompactBody(body("sessionstart"))!)).toContain("Ship it")
})

test("an empty summary saves nothing; an unknown agent gets nothing", async () => {
  const { compact, notebooks, notes } = hook()
  await compact.handle(parseCompactBody(body("postcompact", { summary: "   " }))!)
  expect(notebooks.files.size).toBe(0)
  expect(notes).toEqual([])
  expect(await compact.handle(parseCompactBody(body("precompact", { paneId: "other" }))!)).toBeNull()
})

test("parseCompactBody rejects an unknown event, a missing pane and a wrong type", () => {
  expect(parseCompactBody({ ...body("precompact"), event: "other" })).toBeNull()
  expect(parseCompactBody({ ...body("precompact"), paneId: "" })).toBeNull()
  expect(parseCompactBody({ ...body("precompact"), summary: 5 })).toBeNull()
  expect(parseCompactBody(null)).toBeNull()
})

test("the route needs the hook token and answers text, nothing, or a refusal", async () => {
  const { compact } = hook()
  const app = Fastify()
  registerCompactHookRoutes(app, { hookToken: "tok", compact })
  await app.ready()
  const post = (payload: object, token = "tok") => app.inject({ method: "POST", url: "/api/hook/compact", headers: { "x-hook-token": token }, payload })
  expect((await post(body("precompact"), "bad")).statusCode).toBe(403)
  expect((await post({ event: "x" })).statusCode).toBe(400)
  expect((await post(body("precompact"))).json().text).toContain("Goal")
  expect((await post(body("postcompact"))).statusCode).toBe(204)
  await app.close()
})

test("compactHookSettings: PreCompact, PostCompact and SessionStart(compact), 30 s, no user settings", () => {
  const settings = JSON.parse(compactHookSettings("C:/f/compact-hook.mjs", "C:/n/node.exe"))
  expect(Object.keys(settings.hooks).sort()).toEqual(["PostCompact", "PreCompact", "SessionStart"])
  expect(settings.hooks.SessionStart[0].matcher).toBe("compact")
  expect(settings.hooks.PreCompact[0].hooks[0]).toMatchObject({ type: "command", timeout: 30 })
  expect(() => compactHookSettings("C:/a$b/x.mjs")).toThrow(/cannot run from a folder/)
})

test("the compact hook and the worktree hooks become one --settings", () => {
  const merged = claudeMergeArgs(["-p", ...claudeWorktreeHookArgs(), "--model", "x", ...claudeCompactHookArgs()])
  expect(merged.filter((arg) => arg === "--settings")).toHaveLength(1)
  const settings = JSON.parse(merged[merged.indexOf("--settings") + 1]!)
  expect(Object.keys(settings.hooks).sort()).toEqual(["PostCompact", "PostToolUse", "PreCompact", "PreToolUse", "SessionStart"])
  expect(merged).toContain("--model")
  expect(mergeInlineSettings(['{"hooks":{"A":[1]}}', '{"hooks":{"A":[2]}}'])).toBe('{"hooks":{"A":[1,2]}}')
  expect(mergeInlineSettings(['{"hooks":{}}', "nope"])).toBe("nope")
})

test("the compaction point is the window less 33k; the env var wins; the lead has none", () => {
  expect(claudeCompactionPoint({ lead: false }, {})).toBe(167_000)
  expect(claudeCompactionPoint({ lead: false, settings: { subagentModel: "", helperCap: 1, cacheTtl: "1h", contextTokens: 400_000 } }, {})).toBe(367_000)
  expect(claudeCompactionPoint({ lead: false }, { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "400000" })).toBe(367_000)
  expect(claudeCompactionPoint({ lead: false }, { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "5" })).toBe(167_000)
  expect(claudeCompactionPoint({ lead: true }, {})).toBeNull()
})

test("handover at 60% of the point, on a window of 1M and 400k", () => {
  expect(autoHandoverPercent(1_000_000, false, 200_000, { point: 367_000, markPercent: 60 })).toBeCloseTo(22.02)
  expect(autoHandoverPercent(400_000, false, 200_000, { point: 367_000, markPercent: 60 })).toBeCloseTo(55.05)
  // No known point: the old token mark.
  expect(autoHandoverPercent(1_000_000, false, 200_000, { point: null, markPercent: 60 })).toBe(20)
  expect(autoHandoverPercent(null, false, 200_000, { point: 367_000, markPercent: 60 })).toBe(85)
  // The lead never compacts: the mark's share of the token setting, whatever the point.
  expect(autoHandoverPercent(1_000_000, true, 200_000, { point: 367_000, markPercent: 60 })).toBeCloseTo(12)
})

test("never mid-task: any open step stops an automatic handover", () => {
  const ready: AutoHandoverFacts = { switchOn: true, canStartFresh: true, sessionId: "s", percent: 90, readingAt: 2, idle: true, lastPromptAt: 1, tried: false, handingOver: false }
  expect(shouldAutoHandover({ ...ready, openSteps: 0 })).toBe(true)
  expect(shouldAutoHandover({ ...ready, openSteps: null })).toBe(true)
  expect(shouldAutoHandover({ ...ready, openSteps: 2 })).toBe(false)
})

test("the hook script prints the notebook headings when Got6 cannot be reached, and nothing without a pane", () => {
  const run = (env: Record<string, string>) =>
    spawnSync(process.execPath, [COMPACT_HOOK_SCRIPT], { input: JSON.stringify({ hook_event_name: "PreCompact", trigger: "auto" }), env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GOT6_"))), GOT6_HOOK_HOME: "C:/does/not/exist", ...env }, encoding: "utf8" })
  const lost = run({ GOT6_PANE_ID: "w1:p1" })
  expect(lost.status).toBe(0)
  for (const heading of ["Goal", "Decisions", "Open questions", "Current state", "Owner preferences", "Links"]) expect(lost.stdout).toContain(heading)
  // The same words as when Got6 answers.
  expect(lost.stdout.trim()).toBe(compactInstructions(null, null))
  // A helper's own compaction is not the agent's: no instructions from Got6, no call.
  const helper = spawnSync(process.execPath, [COMPACT_HOOK_SCRIPT], { input: JSON.stringify({ hook_event_name: "PreCompact", trigger: "auto", agent_id: "a5c6" }), env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GOT6_"))), GOT6_HOOK_HOME: "C:/does/not/exist", GOT6_PANE_ID: "w1:p1" }, encoding: "utf8" })
  expect(helper.status).toBe(0)
  expect(helper.stdout).toBe("")
  const none = run({ GOT6_PANE_ID: "" })
  expect(none.status).toBe(0)
  expect(none.stdout).toBe("")
})

test("two compactions of one session within ten minutes are thrashing; older ones, other sessions and a handover's new session are not", async () => {
  let at = 0
  const { compact } = hook(null, null, () => at)
  const done = (session: string) => compact.handle(parseCompactBody(body("postcompact", { sessionId: session, summary: "## Goal\nx" }))!)
  expect(compact.thrashing(AGENT.paneId, "s1")).toBe(false)
  await done("s1")
  expect(compact.thrashing(AGENT.paneId, "s1")).toBe(false)
  at = 4 * 60_000
  await done("s1")
  expect(compact.thrashing(AGENT.paneId, "s1")).toBe(true)
  expect(compact.thrashing(AGENT.paneId, "s2")).toBe(false)
  // Ten minutes after the first, only one is recent.
  at = 10 * 60_000 + 1
  expect(compact.thrashing(AGENT.paneId, "s1")).toBe(false)
})

test("compactionThrash counts compactions within ten minutes", () => {
  expect(compactionThrash([], 0)).toBe(false)
  expect(compactionThrash([1_000, 2_000], 60_000)).toBe(true)
  expect(compactionThrash([0, 2_000], 10 * 60_000 + 1)).toBe(false)
})

test("a thrashing session hands over at the turn end whatever the reading, even mid-task; never mid-turn or twice", () => {
  const base = { switchOn: true, canStartFresh: true, sessionId: "s1", percent: null, readingAt: null, idle: true, lastPromptAt: null, tried: false, handingOver: false, openSteps: 3 }
  expect(shouldAutoHandover({ ...base, thrashing: true })).toBe(true)
  expect(shouldAutoHandover(base)).toBe(false)
  expect(shouldAutoHandover({ ...base, thrashing: true, idle: false })).toBe(false)
  expect(shouldAutoHandover({ ...base, thrashing: true, tried: true })).toBe(false)
  expect(shouldAutoHandover({ ...base, thrashing: true, switchOn: false })).toBe(false)
})

test("the thrash handover's note says it keeps compacting, not a percent", () => {
  expect(autoAskedNoteText("Ada", 0)).toMatch(/compacted twice in ten minutes.*instead of compacting again/)
  expect(autoAskedNoteText("Ada", 72.4)).toContain("72% full")
})
