import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { expect, test } from "vitest"
import type { AgentChanges, ChangedFile } from "../../src/shared/changes.js"
import { remoteRepoSpec } from "../../src/shared/repoSpec.js"
import { gateVerdict } from "../../src/shared/qualityGate.js"
import { gatePrompt } from "../../src/server/gates/gatePrompt.js"
import { classifyCheck, ciResults, parseChecks, readCi, workflowFound } from "../../src/server/gates/gateSources.js"
import { openGateStore } from "../../src/server/gates/gateStore.js"
import { checkGateReport } from "../../src/server/gates/gateTools.js"
import { createQualityGate, raiseCardWhenDone, type GateDeps } from "../../src/server/gates/qualityGate.js"
import type { GhRunner } from "../../src/server/core/gh.js"
import type { NewDecision } from "../../src/server/lead/leadDesk.js"
import { sampleSnapshot } from "./fakes.js"

const agent = sampleSnapshot().agents[0]
if (agent === undefined) throw new Error("no sample agent")
const spec = remoteRepoSpec("https://github.com/acme/shop.git")
if (spec === null) throw new Error("no spec")

const changes = (lines: number, sha = "c1"): AgentChanges => ({
  branch: "feat",
  base: { ref: "main", sha: "b0" },
  files: [{ path: "src/a.ts", oldPath: null, status: "modified", added: lines, removed: 0, binary: false, untracked: false }],
  commits: [{ sha, subject: "x", at: 1 }],
  truncated: false,
})

interface Rig {
  deps: GateDeps
  sent: string[]
  raised: NewDecision[]
  ghCalls: string[][]
}

async function rig(options: { lines?: number; sendOk?: boolean; checks?: string; skills?: { name: string; description: string; command: string }[]; diffText?: string } = {}): Promise<Rig> {
  const sent: string[] = []
  const raised: NewDecision[] = []
  const ghCalls: string[][] = []
  const gh: GhRunner = async (args) => {
    ghCalls.push(args)
    return { code: 0, stdout: options.checks ?? "[]", stderr: "", missing: false }
  }
  const deps: GateDeps = {
    store: await openGateStore(null),
    changes: { locate: async () => "C:/work/alpha", list: async () => changes(options.lines ?? 20), diff: async (_folder, filePath) => (options.diffText === undefined ? null : { path: filePath, binary: false, text: options.diffText, cut: false }) },
    worktrees: { find: () => null },
    readOrigin: async () => "https://github.com/acme/shop.git",
    prOf: () => ({ number: 7, url: "https://github.com/acme/shop/pull/7", state: "open", title: "t", isDraft: false }),
    gh,
    skillFinder: () => async (name) => (options.skills?.some((skill) => skill.name === name) === true ? `/${name}` : null),
    skillLister: () => async () => options.skills ?? [],
    health: async () => null,
    send: async (_agent, text) => {
      sent.push(text)
      return options.sendOk === false ? { ok: false, status: 500, error: "failed" } : { ok: true, message: { id: "m", kind: "prompt", paneId: agent.paneId, workspaceId: agent.workspaceId, agentName: agent.name, agentType: agent.agentType, text, at: "", queued: false } }
    },
    raise: async (card) => void raised.push(card),
    readWorkflows: async () => [],
  }
  return { deps, sent, raised, ghCalls }
}

test("checks are classified by name", () => {
  expect(classifyCheck("OSV scan")).toBe("security")
  expect(classifyCheck("unit tests")).toBe("tests")
  expect(classifyCheck("build")).toBeNull()
})

test("CI checks become one result per slot and a failed security check is severe", () => {
  const checks = parseChecks(JSON.stringify([{ name: "vitest", bucket: "pass" }, { name: "TruffleHog", bucket: "fail" }, { name: "build", bucket: "pass" }]))
  const { found, results } = ciResults(checks ?? [])
  expect(found.map((entry) => entry.slot).sort()).toEqual(["security", "tests"])
  expect(results.find((entry) => entry.slot === "security")).toMatchObject({ state: "fail", severe: true })
  expect(parseChecks("nope")).toBeNull()
})

test("a failed or missing gh read is not a pass", async () => {
  expect(await readCi(async () => ({ code: 1, stdout: "", stderr: "", missing: false }), spec, 7)).toEqual({ ok: false })
  expect(await readCi(async () => ({ code: 0, stdout: "[]", stderr: "", missing: true }), spec, 7)).toEqual({ ok: false })
  const pending = await readCi(async () => ({ code: 8, stdout: JSON.stringify([{ name: "tests", bucket: "pending" }]), stderr: "", missing: false }), spec, 7)
  expect(pending.ok && pending.results[0]?.state).toBe("running")
})

test("a workflow that scans fills security", () => {
  expect(workflowFound([{ file: "ci.yml", text: "jobs:\n  s:\n    steps:\n      - uses: google/osv-scanner-action@v1" }]).map((entry) => entry.slot)).toContain("security")
})

test("the store asks once per commit and releases after a failed send", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "gate-"))
  try {
    const store = await openGateStore(dir)
    const wanted = [{ slot: "tests" as const, source: { kind: "got6" as const } }]
    expect(await store.claim("r", "c1", wanted)).toHaveLength(1)
    expect(await store.claim("r", "c1", wanted)).toHaveLength(0)
    await store.release("r", "c1", ["tests"])
    expect(await store.claim("r", "c1", wanted)).toHaveLength(1)
    expect(await store.carded("r", "c1")).toBe(true)
    expect(await store.carded("r", "c1")).toBe(false)
    await store.put("r", "c1", { slot: "tests", state: "pass", summary: "ok", source: { kind: "got6" } })
    const again = await openGateStore(dir)
    expect(again.results("r", "c1")).toHaveLength(1)
    expect(await again.claim("r", "c1", wanted)).toHaveLength(0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a report is checked", () => {
  expect(checkGateReport({ slot: "tests", state: "pass", summary: "212 pass" })).toMatchObject({ ok: true })
  expect(checkGateReport({ slot: "tests", state: "bad", summary: "x" })).toMatchObject({ ok: false })
  expect(checkGateReport({ slot: "tests", state: "fail", summary: "x", severe: true })).toMatchObject({ ok: false })
  expect(checkGateReport({ assumptions: ["a", "b", "c", "d"] })).toMatchObject({ ok: false })
  expect(checkGateReport({})).toMatchObject({ ok: false })
})

test("one skill that fills two slots is run once", () => {
  const source = { kind: "skill" as const, name: "code-review", command: "/code-review" }
  const text = gatePrompt([{ slot: "review", source }, { slot: "health", source }, { slot: "tests", source: { kind: "got6" } }])
  expect(text.match(/\/code-review/g)).toHaveLength(1)
  expect(text).toContain("tests")
})

test("asking twice sends once, and a small PR asks only for tests", async () => {
  const { deps, sent } = await rig()
  const gate = createQualityGate(deps)
  expect(await gate.ask(agent)).toEqual({ ok: true, asked: ["tests"] })
  expect(await gate.ask(agent)).toEqual({ ok: false, error: "nothing_to_ask" })
  expect(sent).toHaveLength(1)
})

test("a failed send releases the ask so a retry can send", async () => {
  const failing = await rig({ sendOk: false })
  const gate = createQualityGate(failing.deps)
  expect(await gate.ask(agent)).toEqual({ ok: false, error: "send_failed" })
  const ok = await rig()
  const retry = createQualityGate({ ...ok.deps, store: failing.deps.store })
  expect(await retry.ask(agent)).toMatchObject({ ok: true })
})

test("a big PR asks for more, and a skill the repo has fills its slot first", async () => {
  const { deps, sent } = await rig({ lines: 400, skills: [{ name: "security-review", description: "Security review of the diff", command: "/security-review" }] })
  const result = await createQualityGate(deps).ask(agent)
  expect(result.ok && result.asked).toContain("security")
  expect(sent[0]).toContain("/security-review")
})

test("CI is read once per commit", async () => {
  const { deps, ghCalls } = await rig({ checks: JSON.stringify([{ name: "vitest", bucket: "pass" }]) })
  const gate = createQualityGate(deps)
  await gate.view(agent)
  await gate.view(agent)
  expect(ghCalls).toHaveLength(1)
  expect(ghCalls[0]).toEqual(expect.arrayContaining(["pr", "checks", "7"]))
  expect(await gate.ask(agent)).toEqual({ ok: false, error: "nothing_to_ask" })
})

test("a report from another session is refused, and the card is raised once all are back", async () => {
  const { deps, raised } = await rig()
  const gate = createQualityGate(deps)
  await gate.ask(agent)
  expect(await gate.record(agent.paneId, "other", { slot: "tests", state: "pass", summary: "ok" })).not.toBeNull()
  expect(await raiseCardWhenDone(deps, gate, agent)).toBe(false)
  expect(await gate.record(agent.paneId, agent.sessionId, { slot: "tests", state: "pass", summary: "12 pass", assumptions: ["uses UTC"] })).toBeNull()
  expect(await raiseCardWhenDone(deps, gate, agent)).toBe(true)
  expect(await raiseCardWhenDone(deps, gate, agent)).toBe(false)
  expect(raised).toHaveLength(1)
  expect(raised[0]?.assumed).toEqual(["uses UTC"])
  expect(raised[0]?.options[0]).toBe("Open PR")
})

test("a failed test offers only the owner's override", async () => {
  const { deps, raised } = await rig()
  const gate = createQualityGate(deps)
  await gate.ask(agent)
  await gate.record(agent.paneId, agent.sessionId, { slot: "tests", state: "fail", summary: "3 failed" })
  await raiseCardWhenDone(deps, gate, agent)
  expect(raised[0]?.options[0]).toBe("Open PR anyway")
  expect(raised[0]?.pick).toBe(1)
})

test("the slop check warns on the diff, once per commit, and never blocks", async () => {
  const { deps } = await rig({ diffText: "@@ -1 +1,2 @@\n keep\n+console.log(1)\n+// TODO x" })
  const gate = createQualityGate(deps)
  const view = await gate.view(agent)
  expect(view?.results.find((entry) => entry.slot === "slop")).toMatchObject({ state: "warn", summary: "1 debug print, 1 TODO", source: { kind: "got6" } })
  expect(view?.card.verdict.blocked).toEqual([])
  expect(view?.pending).not.toContain("slop")
  await gate.view(agent)
  expect(deps.store.results("acme/shop", "c1").filter((entry) => entry.slot === "slop")).toHaveLength(1)
})

test("a UI change without screenshots blocks the card; adding one clears it", async () => {
  const { deps } = await rig()
  const ui = { path: "web/src/Pane.tsx", oldPath: null, status: "modified" as const, added: 3, removed: 0, binary: false, untracked: false }
  const shot = { path: "shots/after.png", oldPath: null, status: "added" as const, added: null, removed: null, binary: true, untracked: true }
  let files: ChangedFile[] = [ui]
  const gate = createQualityGate({ ...deps, changes: { ...deps.changes, list: async () => ({ ...changes(20), files }) } })
  const blocked = await gate.view(agent)
  expect(blocked?.card.verdict.blocked).toEqual(["visual"])
  expect(blocked?.pending).not.toContain("visual")
  files = [ui, shot]
  expect((await gate.view(agent))?.card.verdict.blocked).toEqual([])
})

const uiFile: ChangedFile = { path: "web/src/Pane.tsx", oldPath: null, status: "modified", added: 3, removed: 0, binary: false, untracked: false }

test("workflow pack off: no screenshot check, an old Got6 fail is ignored, a repo's own check in that slot still blocks", async () => {
  const { deps } = await rig()
  let pack = true
  const gate = createQualityGate({ ...deps, workflowPackOf: () => pack, changes: { ...deps.changes, list: async () => ({ ...changes(20), files: [uiFile] }) } })
  // On: blocks as before, and the fail is stored.
  expect((await gate.view(agent))?.card.verdict.blocked).toEqual(["visual"])
  expect(deps.store.results("acme/shop", "c1").some((entry) => entry.slot === "visual" && entry.state === "fail")).toBe(true)
  // Off: the stored fail is left out and nothing new is checked.
  pack = false
  const off = await gate.view(agent)
  expect(off?.card.verdict.blocked).toEqual([])
  expect(off?.results.some((entry) => entry.slot === "visual")).toBe(false)
  // A repo's CI check that lands in the visual slot is the repo's rule: it still blocks.
  await deps.store.put("acme/shop", "c1", { slot: "visual", state: "fail", summary: "visual-regression failed", source: { kind: "ci", name: "visual-regression" } })
  expect((await gate.view(agent))?.card.verdict.blocked).toEqual(["visual"])
})

test("workflow pack off: a UI change without screenshots checks nothing and stores nothing", async () => {
  const { deps } = await rig()
  const gate = createQualityGate({ ...deps, workflowPackOf: () => false, changes: { ...deps.changes, list: async () => ({ ...changes(20), files: [uiFile] }) } })
  expect((await gate.view(agent))?.card.verdict.blocked).toEqual([])
  expect(deps.store.results("acme/shop", "c1").some((entry) => entry.slot === "visual")).toBe(false)
})

test("a UI change passes with screenshots in the worktree's design reports folder for its branch", async () => {
  const { deps } = await rig()
  const folder = await mkdtemp(path.join(os.tmpdir(), "gate-shots-"))
  try {
    const gate = createQualityGate({ ...deps, changes: { ...deps.changes, locate: async () => folder, list: async () => ({ ...changes(20), files: [uiFile] }) } })
    expect((await gate.view(agent))?.card.verdict.blocked).toEqual(["visual"])
    await mkdir(path.join(folder, ".superpowers", "design", "reports", "feat"), { recursive: true })
    await writeFile(path.join(folder, ".superpowers", "design", "reports", "feat", "after.png"), "x")
    const view = await gate.view(agent)
    expect(view?.card.verdict.blocked).toEqual([])
    expect(view?.results.find((entry) => entry.slot === "visual")).toMatchObject({ state: "pass", summary: "1 in .superpowers/design/reports." })
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test("a UI change passes with a screenshot link in the PR body", async () => {
  const { deps } = await rig()
  let body = "No pictures."
  const gh: GhRunner = async (args) => (args[1] === "view" ? { code: 0, stdout: JSON.stringify({ body }), stderr: "", missing: false } : { code: 0, stdout: "[]", stderr: "", missing: false })
  const gate = createQualityGate({ ...deps, gh, changes: { ...deps.changes, list: async () => ({ ...changes(20), files: [uiFile] }) } })
  expect((await gate.view(agent))?.card.verdict.blocked).toEqual(["visual"])
  body = "Screenshots: https://example.com/screenshots/42/index.html"
  const view = await gate.view(agent)
  expect(view?.card.verdict.blocked).toEqual([])
  expect(view?.results.find((entry) => entry.slot === "visual")).toMatchObject({ state: "pass", summary: "PR link." })
})

test("a gate running at shutdown shows as interrupted on start, and can be run again", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "gate-"))
  try {
    const first = await openGateStore(dir)
    const got6 = { kind: "got6" as const }
    await first.claim("acme/shop", "c1", [{ slot: "tests", source: got6 }, { slot: "review", source: got6 }])
    await first.put("acme/shop", "c1", { slot: "review", state: "pass", summary: "fine", source: got6 })
    await first.put("acme/shop", "c1", { slot: "security", state: "running", summary: "Asked.", source: got6 })
    await first.put("acme/shop", "c1", { slot: "tests", state: "running", summary: "Failed; running once more.", source: got6 })
    expect(await first.startRetry("acme/shop", "c1")).toBe(true)
    const second = await openGateStore(dir)
    const results = second.results("acme/shop", "c1")
    expect(results.find((entry) => entry.slot === "review")?.state).toBe("pass")
    for (const slot of ["tests", "security"]) expect(results.find((entry) => entry.slot === slot)).toMatchObject({ state: "skipped", summary: "Interrupted. Run again." })
    expect(second.retry("acme/shop", "c1")).toBe("done")
    expect(await second.claim("acme/shop", "c1", [{ slot: "tests", source: got6 }])).toHaveLength(1)
    expect(gateVerdict(results)).toMatchObject({ ready: false, interrupted: 2, label: "Interrupted: run the checks again" })
    expect(gateVerdict([{ slot: "tests", state: "pass", summary: "ok", source: got6 }]).interrupted).toBe(0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("an interrupted check is pending again and blocks the PR card until it is run", async () => {
  const { deps, raised } = await rig()
  await deps.store.put("acme/shop", "c1", { slot: "tests", state: "skipped", summary: "Interrupted. Run again.", source: { kind: "got6" } })
  const gate = createQualityGate(deps)
  const view = await gate.view(agent)
  expect(view?.pending).toContain("tests")
  expect(view?.card.openPr).toBe("wait")
  expect(await raiseCardWhenDone(deps, gate, agent)).toBe(false)
  expect(raised).toHaveLength(0)
  expect(await gate.ask(agent)).toEqual({ ok: true, asked: ["tests"] })
})

test("the lead gets one summary line per commit when the gate finishes", async () => {
  const { deps } = await rig()
  const lines: string[] = []
  const withSay: GateDeps = { ...deps, say: async (_agent, line) => void lines.push(line) }
  const gate = createQualityGate(withSay)
  await gate.ask(agent)
  await raiseCardWhenDone(withSay, gate, agent)
  expect(lines).toHaveLength(0)
  await gate.record(agent.paneId, agent.sessionId, { slot: "tests", state: "pass", summary: "12 pass" })
  await raiseCardWhenDone(withSay, gate, agent)
  await raiseCardWhenDone(withSay, gate, agent)
  expect(lines).toEqual(["Checks for feat: 2 passed, 0 warnings, 0 blocking."])
})

test("the Settings default applies to a repo with no setting of its own and is kept", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "gate-"))
  try {
    const store = await openGateStore(dir)
    await store.setDefaults({ tests: "got6", security: "both", health: "company", review: "company", fresh: "company", slop: "company", visual: "company" })
    await store.setSettings("own/repo", { tests: "both", security: "company", health: "company", review: "company", fresh: "company", slop: "company", visual: "company" })
    const again = await openGateStore(dir)
    expect(again.settings("other/repo")).toMatchObject({ tests: "got6", security: "both" })
    expect(again.settings("own/repo").tests).toBe("both")
    expect((await openGateStore(null)).settings("x").tests).toBe("company")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

async function retryRig(sendOk = true): Promise<{ gate: ReturnType<typeof createQualityGate>; retries: string[]; deps: GateDeps }> {
  const { deps } = await rig()
  const retries: string[] = []
  const withRetry: GateDeps = { ...deps, sendRetry: async (_pane, _session, text) => (retries.push(text), sendOk) }
  const gate = createQualityGate(withRetry)
  await gate.ask(agent)
  return { gate, retries, deps: withRetry }
}

const testsResult = (deps: GateDeps) => deps.store.results("acme/shop", "c1").find((entry) => entry.slot === "tests")

test("a failed test run is retried once; a pass on retry is a warning", async () => {
  const { gate, retries, deps } = await retryRig()
  await gate.record(agent.paneId, agent.sessionId, { slot: "tests", state: "fail", summary: "2 failed" })
  expect(retries).toHaveLength(1)
  expect(testsResult(deps)?.state).toBe("running")
  await gate.record(agent.paneId, agent.sessionId, { slot: "tests", state: "pass", summary: "212 pass" })
  expect(testsResult(deps)).toMatchObject({ state: "warn" })
  expect(testsResult(deps)?.summary).toContain("Passed on retry")
  expect((await gate.view(agent))?.card.verdict.blocked).toEqual([])
})

test("a second failure stays failed and is never retried again", async () => {
  const { gate, retries, deps } = await retryRig()
  for (let index = 0; index < 3; index += 1) await gate.record(agent.paneId, agent.sessionId, { slot: "tests", state: "fail", summary: "2 failed" })
  expect(retries).toHaveLength(1)
  expect(testsResult(deps)?.state).toBe("fail")
})

test("a retry that could not be sent leaves the failure standing", async () => {
  const { gate, deps } = await retryRig(false)
  await gate.record(agent.paneId, agent.sessionId, { slot: "tests", state: "fail", summary: "2 failed" })
  expect(testsResult(deps)).toMatchObject({ state: "fail", summary: "2 failed" })
})

test("a pass the first time is just a pass", async () => {
  const { gate, retries, deps } = await retryRig()
  await gate.record(agent.paneId, agent.sessionId, { slot: "tests", state: "pass", summary: "212 pass" })
  expect(retries).toHaveLength(0)
  expect(testsResult(deps)?.state).toBe("pass")
})
