import { expect, test } from "vitest"
import { createUsageTracker, parseUsageBody, type UsageBody } from "../../src/server/usage/usage.js"

const RESETS_S = 1_800_000_000
const BODY = {
  paneId: "w1:p1",
  sessionId: "s-1",
  modelId: "invented-model",
  context: { size: 200_000, usedPercentage: 62.5 },
  limits: { fiveHour: { usedPercentage: 41.2, resetsAt: RESETS_S }, sevenDay: null },
  costUsd: 1.25,
}
const AGENT = { paneId: "w1:p1", workspaceId: "w1", name: "api", sessionId: "s-1", agentType: "claude" }

function body(overrides: Record<string, unknown> = {}): UsageBody {
  const parsed = parseUsageBody({ ...BODY, ...overrides })
  if (parsed === null) throw new Error("bad test body")
  return parsed
}

function withContext(percent: number | null): UsageBody {
  return body({ context: { size: 200_000, usedPercentage: percent } })
}

const NO_TOKENS = { inputTokens: null, outputTokens: null, compactWindow: null }

test("accepts a full body and one with every optional part null", () => {
  expect(parseUsageBody(BODY)).toEqual({ ...BODY, context: { ...BODY.context, ...NO_TOKENS } })
  const bare = { paneId: "w1:p1", sessionId: null, modelId: null, context: { size: null, usedPercentage: null }, limits: { fiveHour: null, sevenDay: null }, costUsd: null }
  expect(parseUsageBody(bare)).toEqual({ ...bare, context: { ...bare.context, ...NO_TOKENS } })
})

test("accepts token counts and an auto-compact window from newer hooks", () => {
  const context = { size: 1_000_000, usedPercentage: 55, inputTokens: 550_000, outputTokens: 2_000, compactWindow: 800_000 }
  expect(parseUsageBody({ ...BODY, context })?.context).toEqual(context)
  expect(parseUsageBody({ ...BODY, context: { ...context, compactWindow: null } })?.context.compactWindow).toBeNull()
})

test("rejects anything outside the strict shape", () => {
  const bad: unknown[] = [
    null,
    "x",
    {},
    { ...BODY, paneId: 1 },
    { ...BODY, paneId: "" },
    { ...BODY, paneId: "p".repeat(201) },
    { ...BODY, sessionId: 5 },
    { ...BODY, sessionId: undefined },
    { ...BODY, sessionId: "s".repeat(201) },
    { ...BODY, modelId: "m".repeat(201) },
    { ...BODY, context: null },
    { ...BODY, context: { size: 200_000, usedPercentage: 101 } },
    { ...BODY, context: { size: 200_000, usedPercentage: -1 } },
    { ...BODY, context: { size: 200_000, usedPercentage: "62" } },
    { ...BODY, context: { size: -5, usedPercentage: 1 } },
    { ...BODY, context: { size: 1e12, usedPercentage: 1 } },
    { ...BODY, context: { size: 200_000 } },
    { ...BODY, context: { ...BODY.context, inputTokens: -1 } },
    { ...BODY, context: { ...BODY.context, outputTokens: "5" } },
    { ...BODY, context: { ...BODY.context, inputTokens: 1e12 } },
    { ...BODY, context: { ...BODY.context, compactWindow: 0 } },
    { ...BODY, limits: null },
    { ...BODY, limits: { fiveHour: { usedPercentage: 200, resetsAt: RESETS_S }, sevenDay: null } },
    { ...BODY, limits: { fiveHour: { usedPercentage: 20, resetsAt: 12 }, sevenDay: null } },
    { ...BODY, limits: { fiveHour: { usedPercentage: 20, resetsAt: 1e13 }, sevenDay: null } },
    { ...BODY, limits: { fiveHour: { usedPercentage: 20 }, sevenDay: null } },
    { ...BODY, limits: { fiveHour: null } },
    { ...BODY, costUsd: -1 },
    { ...BODY, costUsd: "1" },
  ]
  for (const value of bad) expect(parseUsageBody(value)).toBeNull()
  // JSON cannot carry NaN or Infinity, but a guard must not trust that.
  expect(parseUsageBody({ ...BODY, context: { size: Number.POSITIVE_INFINITY, usedPercentage: 1 } })).toBeNull()
  expect(parseUsageBody({ ...BODY, costUsd: Number.NaN })).toBeNull()
})

test("records an agent's context and the latest limits", () => {
  const tracker = createUsageTracker()
  expect(tracker.usage("w1:p1", "s-1")).toBeNull()
  expect(tracker.limits()).toBeNull()
  tracker.report(AGENT, body(), 1000)
  expect(tracker.usage("w1:p1", "s-1")).toEqual({ contextPercent: 62.5, contextSize: 200_000, contextCompactAt: null, at: 1000 })
  expect(tracker.limits()).toEqual({ fiveHour: { percent: 41.2, resetsAt: RESETS_S * 1000 }, sevenDay: null, at: 1000, owner: "Claude" })
})

test("a report without limits, or with one window, keeps the other known window", () => {
  const tracker = createUsageTracker()
  tracker.report(AGENT, body(), 1000)
  tracker.report({ ...AGENT, paneId: "w1:p2" }, body({ paneId: "w1:p2", limits: { fiveHour: null, sevenDay: null } }), 2000)
  expect(tracker.limits()?.at).toBe(1000)
  tracker.report({ ...AGENT, paneId: "w1:p2" }, body({ paneId: "w1:p2", limits: { fiveHour: null, sevenDay: { usedPercentage: 5, resetsAt: RESETS_S } } }), 3000)
  expect(tracker.limits()).toEqual({ fiveHour: { percent: 41.2, resetsAt: RESETS_S * 1000 }, sevenDay: { percent: 5, resetsAt: RESETS_S * 1000 }, at: 3000, owner: "Claude" })
})

test("usage from another session of the pane is hidden; a null session on either side is not", () => {
  const tracker = createUsageTracker()
  tracker.report(AGENT, body(), 1000)
  expect(tracker.usage("w1:p1", "s-2")).toBeNull()
  expect(tracker.usage("w1:p1", null)).not.toBeNull()
  tracker.report(AGENT, body({ sessionId: null }), 2000)
  expect(tracker.usage("w1:p1", "s-2")?.at).toBe(2000)
})

test("context alerts fire once per upward crossing and re-arm", () => {
  const tracker = createUsageTracker()
  for (const [percent, at] of [[50, 1], [81, 2], [85, 3], [96, 4], [40, 5], [82, 6]]) tracker.report(AGENT, withContext(percent), at)
  expect(tracker.alerts().map((alert) => [alert.kind, alert.threshold, alert.at])).toEqual([
    ["context", 80, 2],
    ["context", 95, 4],
    ["context", 80, 6],
  ])
  expect(tracker.alerts()[0]).toMatchObject({ kind: "context", paneId: "w1:p1", workspaceId: "w1", agentName: "api" })
  expect(new Set(tracker.alerts().map((alert) => alert.id)).size).toBe(3)
})

test("context shows the percent Claude reported, with its compaction point", () => {
  const tracker = createUsageTracker()
  const context = { size: 1_000_000, usedPercentage: 55, inputTokens: 550_000, outputTokens: 4_000, compactWindow: 800_000 }
  tracker.report(AGENT, body({ context }), 1)
  expect(tracker.usage("w1:p1", "s-1")).toEqual({ contextPercent: 55, contextSize: 1_000_000, contextCompactAt: 80, at: 1 })
  expect(tracker.alerts()).toEqual([])
})

test("an agent type without its own meter keeps the reported percent", () => {
  const tracker = createUsageTracker()
  const context = { size: 1_000_000, usedPercentage: 55, inputTokens: 550_000, outputTokens: 4_000, compactWindow: 800_000 }
  tracker.report({ ...AGENT, agentType: "other" }, body({ context }), 1)
  expect(tracker.usage("w1:p1", "s-1")).toMatchObject({ contextPercent: 55, contextCompactAt: null })
})

test("an unknown context percentage neither fires nor re-arms", () => {
  const tracker = createUsageTracker()
  tracker.report(AGENT, withContext(85), 1)
  tracker.report(AGENT, withContext(null), 2)
  expect(tracker.usage("w1:p1", "s-1")).toEqual({ contextPercent: null, contextSize: 200_000, contextCompactAt: null, at: 2 })
  tracker.report(AGENT, withContext(86), 3)
  expect(tracker.alerts()).toHaveLength(1)
})

const NO_CONTEXT = { size: null, usedPercentage: null }

function limitReport(five: number | null, fiveResets: number, week: number | null = null, weekResets = RESETS_S): UsageBody {
  return body({
    context: NO_CONTEXT,
    limits: {
      fiveHour: five === null ? null : { usedPercentage: five, resetsAt: fiveResets },
      sevenDay: week === null ? null : { usedPercentage: week, resetsAt: weekResets },
    },
  })
}

function limitAlerts(tracker: ReturnType<typeof createUsageTracker>) {
  return tracker.alerts().flatMap((alert) => (alert.kind === "limit" ? [[alert.window, alert.threshold, alert.at]] : []))
}

test("limit alerts are per window and fire once per crossing", () => {
  const tracker = createUsageTracker()
  tracker.report(AGENT, limitReport(81, RESETS_S, 10), 1)
  tracker.report({ ...AGENT, paneId: "w1:p2" }, limitReport(82, RESETS_S, 96), 2)
  expect(limitAlerts(tracker)).toEqual([
    ["fiveHour", 80, 1],
    ["sevenDay", 95, 2],
  ])
})

test("a stale lower value with the same reset time is ignored and does not re-fire an alert", () => {
  const tracker = createUsageTracker()
  const other = { ...AGENT, paneId: "w1:p2" }
  tracker.report(AGENT, limitReport(81, RESETS_S), 1)
  tracker.report(other, limitReport(78, RESETS_S), 2)
  expect(tracker.limits()?.fiveHour?.percent).toBe(81)
  tracker.report(AGENT, limitReport(81, RESETS_S), 3)
  tracker.report(other, limitReport(78, RESETS_S), 4)
  tracker.report(AGENT, limitReport(83, RESETS_S), 5)
  expect(tracker.limits()?.fiveHour?.percent).toBe(83)
  expect(limitAlerts(tracker)).toEqual([["fiveHour", 80, 1]])
})

test("a newer reset time replaces the window and re-arms; an older one is ignored", () => {
  const tracker = createUsageTracker()
  tracker.report(AGENT, limitReport(90, RESETS_S), 1)
  tracker.report(AGENT, limitReport(10, RESETS_S + 18_000), 2)
  expect(tracker.limits()?.fiveHour).toEqual({ percent: 10, resetsAt: (RESETS_S + 18_000) * 1000 })
  tracker.report(AGENT, limitReport(95, RESETS_S), 3)
  expect(tracker.limits()?.fiveHour?.percent).toBe(10)
  tracker.report(AGENT, limitReport(85, RESETS_S + 18_000), 4)
  expect(limitAlerts(tracker)).toEqual([
    ["fiveHour", 80, 1],
    ["fiveHour", 80, 4],
  ])
})

test("alert ids differ between server runs", () => {
  const first = createUsageTracker()
  const second = createUsageTracker()
  first.report(AGENT, withContext(90), 1)
  second.report(AGENT, withContext(90), 1)
  expect(first.alerts()[0].id).not.toBe(second.alerts()[0].id)
})

test("retain drops gone panes and their alert state but keeps alert history", () => {
  const tracker = createUsageTracker()
  tracker.report(AGENT, withContext(90), 1)
  tracker.report({ ...AGENT, paneId: "w1:p2" }, body({ paneId: "w1:p2" }), 2)
  tracker.retain(["w1:p2"])
  expect(tracker.usage("w1:p1", "s-1")).toBeNull()
  expect(tracker.usage("w1:p2", "s-1")).not.toBeNull()
  expect(tracker.alerts()).toHaveLength(1)
  tracker.report(AGENT, withContext(91), 3)
  expect(tracker.alerts()).toHaveLength(2)
})

test("the alert history is bounded, dropping the oldest", () => {
  const tracker = createUsageTracker()
  for (let i = 0; i < 120; i++) {
    tracker.report(AGENT, withContext(81), i * 2)
    tracker.report(AGENT, withContext(10), i * 2 + 1)
  }
  const alerts = tracker.alerts()
  expect(alerts).toHaveLength(100)
  expect(alerts[0].at).toBe(40)
})

test("the number of tracked panes is bounded", () => {
  const tracker = createUsageTracker()
  for (let i = 0; i < 520; i++) tracker.report({ ...AGENT, paneId: `w1:p${i}` }, body({ paneId: `w1:p${i}` }), i)
  expect(tracker.usage("w1:p0", "s-1")).toBeNull()
  expect(tracker.usage("w1:p519", "s-1")).not.toBeNull()
})

test("the reported model id is kept per pane and session", () => {
  const tracker = createUsageTracker()
  expect(tracker.reportedModel("w1:p1", "s-1")).toBeNull()
  tracker.report(AGENT, body(), 500)
  expect(tracker.reportedModel("w1:p1", "s-1")).toBe("invented-model")
  expect(tracker.reportedModel("w1:p1", "s-2")).toBeNull()
  tracker.report(AGENT, body({ modelId: null }), 600)
  expect(tracker.reportedModel("w1:p1", "s-1")).toBeNull()
})

test("limits say whose plan they are; an unknown agent type gives no owner", () => {
  const tracker = createUsageTracker()
  tracker.report({ ...AGENT, agentType: "unknown-kind" }, body(), 1000)
  expect(tracker.limits()?.owner).toBeNull()
  tracker.report(AGENT, body(), 2000)
  expect(tracker.limits()?.owner).toBe("Claude")
})

test("another plan's report replaces the limits whole and keeps its own alert state", () => {
  const tracker = createUsageTracker({ ownerOf: (agentType) => (agentType === "other" ? "Other" : "Claude") })
  const other = { ...AGENT, paneId: "w1:p2", agentType: "other" }
  tracker.report(AGENT, body({ limits: { fiveHour: { usedPercentage: 85, resetsAt: RESETS_S }, sevenDay: { usedPercentage: 30, resetsAt: RESETS_S } } }), 1)
  tracker.report(other, body({ paneId: "w1:p2", limits: { fiveHour: { usedPercentage: 10, resetsAt: RESETS_S - 100 }, sevenDay: null } }), 2)
  expect(tracker.limits()).toEqual({ fiveHour: { percent: 10, resetsAt: (RESETS_S - 100) * 1000 }, sevenDay: null, at: 2, owner: "Other" })
  tracker.report(AGENT, body({ limits: { fiveHour: { usedPercentage: 86, resetsAt: RESETS_S }, sevenDay: null } }), 3)
  expect(tracker.limits()?.owner).toBe("Claude")
  expect(tracker.alerts().filter((alert) => alert.kind === "limit")).toHaveLength(1)
})

test("saved limits show from the start, and a restart does not alert again for a level already passed", () => {
  const fiveHour = { percent: 85, resetsAt: RESETS_S * 1000 }
  const tracker = createUsageTracker({ saved: [{ agentType: "claude", fiveHour, sevenDay: null, at: 50 }] })
  expect(tracker.limits()).toEqual({ fiveHour, sevenDay: null, at: 50, owner: "Claude" })
  expect(tracker.accounts()).toEqual([{ fiveHour, sevenDay: null, at: 50, owner: "Claude", problem: null }])
  tracker.report(AGENT, body({ limits: { fiveHour: { usedPercentage: 86, resetsAt: RESETS_S }, sevenDay: null } }), 60)
  expect(tracker.alerts()).toEqual([])
})

test("each change to the limits is handed on for saving, with the reporting agent type", () => {
  const saves: unknown[] = []
  const tracker = createUsageTracker({ onLimits: (limits) => saves.push(limits) })
  tracker.report(AGENT, body(), 1000)
  tracker.report(AGENT, body({ limits: { fiveHour: null, sevenDay: null } }), 2000)
  expect(saves).toEqual([[{ agentType: "claude", owner: "Claude", fiveHour: { percent: 41.2, resetsAt: RESETS_S * 1000 }, sevenDay: null, at: 1000 }]])
})

test("an agent on a provider never moves the Claude plan bars, but its context still counts", () => {
  const saves: unknown[] = []
  const tracker = createUsageTracker({ onLimits: (limits) => saves.push(limits), onProvider: (agent) => agent.paneId === "w1:p1" })
  tracker.report(AGENT, body(), 1000)
  expect(tracker.limits()).toBeNull()
  expect(saves).toEqual([])
  expect(tracker.usage("w1:p1", "s-1")).not.toBeNull()
  tracker.report({ ...AGENT, paneId: "w1:p2" }, body({ paneId: "w1:p2" }), 2000)
  expect(tracker.limits()?.fiveHour?.percent).toBe(41.2)
})

const PLAN = { accountLabel: "Claude", kind: "claude" }

test("each account keeps its own limits, and every account is saved together", () => {
  const saves: unknown[][] = []
  const tracker = createUsageTracker({ ownerOf: (agentType) => (agentType === "other" ? "Other" : "Claude"), onLimits: (list) => saves.push(list) })
  tracker.report(AGENT, limitReport(30, RESETS_S), 1)
  tracker.report({ ...AGENT, paneId: "w1:p2", agentType: "other" }, body({ paneId: "w1:p2", limits: { fiveHour: { usedPercentage: 10, resetsAt: RESETS_S }, sevenDay: null } }), 2)
  expect(tracker.accounts().map((account) => [account.owner, account.fiveHour?.percent])).toEqual([
    ["Claude", 30],
    ["Other", 10],
  ])
  expect(saves.at(-1)).toHaveLength(2)
})

test("a reading from the account's login and the status line merge; a status line raises it, a plan reading always wins", () => {
  const tracker = createUsageTracker()
  tracker.reportPlan({ ...PLAN, windows: { fiveHour: { percent: 40.4, resetsAt: RESETS_S * 1000 + 400 }, sevenDay: { percent: 63, resetsAt: (RESETS_S + 90_000) * 1000 } }, at: 10 })
  // The status line rounds the same reset time to whole seconds; it is the same window.
  tracker.report(AGENT, limitReport(42, RESETS_S), 20)
  expect(tracker.accounts()).toEqual([
    { fiveHour: { percent: 42, resetsAt: RESETS_S * 1000 }, sevenDay: { percent: 63, resetsAt: (RESETS_S + 90_000) * 1000 }, at: 20, owner: "Claude", problem: null },
  ])
  tracker.reportPlan({ ...PLAN, windows: { fiveHour: { percent: 41, resetsAt: RESETS_S * 1000 }, sevenDay: null }, at: 30 })
  expect(tracker.accounts()[0].fiveHour?.percent).toBe(41)
  tracker.reportPlan({ ...PLAN, windows: { fiveHour: { percent: 45, resetsAt: RESETS_S * 1000 }, sevenDay: null }, at: 40 })
  expect(tracker.accounts()[0]).toMatchObject({ fiveHour: { percent: 45 }, at: 40 })
})

test("a sign-in problem shows on the account, keeps its last limits, and clears on the next good reading", () => {
  const tracker = createUsageTracker()
  tracker.reportPlan({ ...PLAN, problem: "Sign in again in Claude Code", at: 5 })
  expect(tracker.accounts()).toEqual([{ fiveHour: null, sevenDay: null, at: 5, owner: "Claude", problem: "Sign in again in Claude Code" }])
  expect(tracker.limits()).toBeNull()
  tracker.report(AGENT, limitReport(30, RESETS_S), 6)
  expect(tracker.accounts()[0]).toMatchObject({ fiveHour: { percent: 30 }, problem: "Sign in again in Claude Code" })
  tracker.reportPlan({ ...PLAN, windows: { fiveHour: null, sevenDay: null }, at: 7 })
  expect(tracker.accounts()[0]).toMatchObject({ fiveHour: { percent: 30 }, problem: null })
})

test("a reading from the login fires limit alerts like a status line report", () => {
  const tracker = createUsageTracker()
  tracker.reportPlan({ ...PLAN, windows: { fiveHour: { percent: 91, resetsAt: RESETS_S * 1000 }, sevenDay: null }, at: 3 })
  expect(limitAlerts(tracker)).toEqual([["fiveHour", 80, 3]])
})

test("a limit alert names the account it is about", () => {
  const tracker = createUsageTracker({ ownerOf: (agentType) => (agentType === "other" ? "Codex" : "Claude") })
  tracker.report(AGENT, limitReport(81, RESETS_S), 1)
  tracker.report({ ...AGENT, paneId: "w1:p2", agentType: "other" }, limitReport(82, RESETS_S), 2)
  expect(tracker.alerts().map((alert) => (alert.kind === "limit" ? alert.owner : "context"))).toEqual(["Claude", "Codex"])
})
