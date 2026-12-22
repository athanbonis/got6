import { randomBytes, randomUUID } from "node:crypto"
import { deflateSync, crc32 } from "node:zlib"
import { createPhoneStore } from "./phone/deviceStore.js"
import { createSettingsService } from "./settings/settingsService.js"
import { openSettingsStore } from "./settings/settingsStore.js"
import { existsSync, rmSync } from "node:fs"
import { mkdtemp, readFile, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { readEnv } from "./core/env.js"
import { fileURLToPath } from "node:url"
import type { Message } from "../shared/types.js"
import { buildApp } from "./http/app.js"
import { builtInPicks, openPresetStore } from "./presets/presetStore.js"
import { NO_PICK } from "../shared/presets.js"
import { LEAD_DEFAULT_NAME, LEAD_SPACE_LABEL } from "../shared/leadDesk.js"
import { createMemoryLeadDesk, type LeadDesk } from "./lead/leadDesk.js"
import { createLeadDone, type LeadDone } from "./lead/leadDone.js"
import type { DoneEntry } from "../shared/leadDone.js"
import type { Engine, EngineSnapshot } from "./engine/engine.js"
import type { PermissionRouteDeps } from "./permissions/permissionRoutes.js"
import { createPermissionRequests } from "./permissions/permissions.js"
import { createPoller } from "./engine/poller.js"
import { openProfile } from "./settings/profile.js"
import { createOwnerProfileStore } from "./settings/ownerProfileStore.js"
import { createMemoryFirstRun } from "./settings/firstRunStore.js"
import { openProvidersStore } from "./settings/providersStore.js"
import { folderChecker, projectFinder } from "./repos/projectFinder.js"
import { resolveManagedRoot } from "./repos/managedRepo.js"
import { defaultRules } from "./repos/outsideFolders.js"
import { FLOW_VERSION, SETUP_STEPS, setupCheck, type SetupCheck, type CheckId } from "../shared/firstRun.js"
import { createSpendCap } from "./usage/spendCap.js"
import { openSpaceHomes } from "./spaces/spaceHomes.js"
import { diskSpaceDecisions } from "./spaces/spaceDecisions.js"
import { openStore } from "./messages/store.js"
import { openAccountsStore, type AccountsStore } from "./usage/accountsStore.js"
import type { ActivityLog } from "./messages/activityLog.js"
import { readKitTemplate } from "./kit/kitAssets.js"
import { openVisualStore, type VisualStore } from "./gates/visualStore.js"
import { RULES_VERSION } from "../shared/visualHold.js"
import type { PageChecker } from "./gates/visualBrowser.js"
import type { LeadPlansStore } from "./lead/leadPlans.js"
import type { SpacePlan } from "../shared/leadPlan.js"
import { realpath, stat, mkdir } from "node:fs/promises"
import { createSubagentTracker, type SubagentTracker } from "./engine/subagents.js"
import { createMemoryArtifactStore, type ArtifactStore } from "./agentTools/artifactStore.js"
import { artifactLine } from "./agentTools/artifactTools.js"
import type { Artifact } from "../shared/artifactSchema.js"
import type { ScheduleData } from "./lead/scheduler.js"
import { nextRunAfter, type Job } from "../shared/schedule.js"
import { createUsageTracker, type UsageTracker } from "./usage/usage.js"

// Starts the server on invented data with a fake engine; never runs a real agent.

// Files in a dot folder are never previewed: each one shows an off chip that says so, instead of nothing.
function cachedShots(folder: string): string {
  const cache = path.join(folder, ".cache")
  return `Shots from the cache:\n\n${path.join(cache, "shots", "B-rest-390.png")}\n${path.join(cache, "rec", "B.webm")}\n\nAll in ${path.join(cache, "index.html")}.`
}

const HOST = "127.0.0.1"
const POLL_INTERVAL_MS = 2000
const MINUTE_MS = 60_000
const PROJECT_ROOT = fileURLToPath(new URL("../../", import.meta.url))
// GOT6_DEMO_WEB serves a web build from elsewhere (for screenshots without touching dist/).
const WEB_ROOT = readEnv(process.env, "GOT6_DEMO_WEB") ?? path.join(PROJECT_ROOT, "dist", "web")
const PREVIEW_ROOT = readEnv(process.env, "GOT6_DEMO_PREVIEW_ROOT") || undefined
// GOT6_DEMO_PROOF_ROOT: a folder for api-refactor (branch refund-split) with before/after shots for PR #128, and a fake gh answer for it.
const PROOF_ROOT = readEnv(process.env, "GOT6_DEMO_PROOF_ROOT") || undefined

function demoSnapshot(): EngineSnapshot {
  return {
    spaces: [
      { id: "w1", label: "payments" },
      { id: "w2", label: "infra" },
      { id: "w3", label: "web-app" },
      { id: "w4", label: "docs-site" },
    ],
    agents: [
      { paneId: "w1:p1", tabId: "w1:t1", workspaceId: "w1", name: "api-refactor", agentType: "claude", status: "idle", sessionId: "s-1", cwd: PROOF_ROOT ?? "C:/work/payments", ...(PROOF_ROOT === undefined ? {} : { folder: { repo: "payments", branch: "refund-split", isWorktree: true } }) },
      { paneId: "w1:p2", tabId: "w1:t2", workspaceId: "w1", name: "test-fixer", agentType: "claude", status: "blocked", sessionId: "s-2", cwd: "C:/work/payments" },
      { paneId: "w1:p3", tabId: "w1:t3", workspaceId: "w1", name: "lint-bot", agentType: "codex", status: "working", sessionId: null, cwd: "C:/work/payments" },
      { paneId: "w1:p5", tabId: "w1:t5", workspaceId: "w1", name: "db-migrator", agentType: "claude", status: "working", sessionId: "s-5", cwd: "C:/work/payments" },
      { paneId: "w2:p1", tabId: "w2:t1", workspaceId: "w2", name: "planner", agentType: "claude", status: "working", sessionId: "s-4", cwd: "C:/work/infra" },
      { paneId: "w3:p1", tabId: "w3:t1", workspaceId: "w3", name: "ui-polish", agentType: "claude", status: "idle", sessionId: "s-6", cwd: "C:/work/web-app" },
      { paneId: "w4:p1", tabId: "w4:t1", workspaceId: "w4", name: "editor", agentType: "claude", status: "idle", sessionId: "s-7", cwd: "C:/work/docs-site" },
    ],
  }
}

function seedTranscript(): string {
  const line = (type: "user" | "assistant", content: unknown): string => JSON.stringify({ type, message: { role: type, content } })
  return [
    line("user", "Split the refund handler out of the payments controller and open a PR."),
    line("assistant", [{ type: "text", text: "I will move the refund code into its own service first." }]),
    line("assistant", [{ type: "tool_use", id: "demo-1", name: "Edit", input: {} }]),
    line("assistant", [{ type: "tool_use", id: "demo-2", name: "Bash", input: {} }]),
    line("assistant", [{ type: "text", text: "Tests pass. Opening the PR now." }]),
  ].join("\n")
}

function seedMessages(now: number, transcriptPath: string): Message[] {
  const at = (minutesAgo: number): string => new Date(now - minutesAgo * MINUTE_MS).toISOString()
  const from = (paneId: string, agentName: string, minutesAgo: number) => ({
    id: randomUUID(),
    workspaceId: paneId.split(":")[0],
    paneId,
    agentName,
    agentType: "claude",
    at: at(minutesAgo),
  })
  return [
    { ...from("w1:p4", "docs-writer", 26 * 60), kind: "prompt", text: "Draft the changelog for the refund flow.", queued: false },
    {
      ...from("w1:p4", "docs-writer", 25 * 60),
      kind: "reply",
      transcriptPath: "",
      text: "The changelog draft is in docs/CHANGELOG.md under Unreleased.\nI only listed changes that users will notice.",
    },
    { ...from("w1:p1", "api-refactor", 120), kind: "prompt", text: "Split the refund handler out of the payments controller and open a PR.", queued: false },
    {
      ...from("w1:p1", "api-refactor", 33),
      kind: "reply",
      transcriptPath,
      text: [
        "PR's up: https://github.com/example-org/payments/pull/128. The refund handler now lives in its own service.",
        "I assumed partial refunds keep the old rounding rule, so I didn't touch it.",
        "Should I keep the old endpoint as a redirect for one release, or delete it now?",
      ].join("\n"),
    },
    { ...from("w1:p1", "api-refactor", 30), kind: "prompt", text: "Keep the redirect for one release.", queued: false },
    { ...from("w1:p1", "api-refactor", 27), kind: "reply", transcriptPath: "", text: "Done. The old endpoint now redirects and logs each hit." },
    { ...from("w1:p1", "api-refactor", 26.5), kind: "reply", transcriptPath: "", text: "So far only the **billing** service still calls it." },
    { ...from("w1:p2", "test-fixer", 20), kind: "prompt", text: "Fix the flaky currency conversion test.", queued: false },
    { ...from("w1:p2", "test-fixer", 6), kind: "blocked" },
    { ...from("w1:p5", "db-migrator", 4), kind: "prompt", text: "Add an index on refunds.created_at and check the migration on a copy.", queued: false },
    { ...from("w1:p5", "db-migrator", 2), kind: "reply", transcriptPath: "", text: "Index added in `migrations/0042_refunds_created_at.sql`." },
    {
      ...from("w1:p5", "db-migrator", 1.5),
      kind: "reply",
      transcriptPath: "",
      text: "Ran it on a copy: 12 s, no lock held longer than 200 ms.\n```sql\nCREATE INDEX CONCURRENTLY refunds_created_at_idx ON refunds (created_at);\n```",
    },
    { ...from("w2:p1", "planner", 50), kind: "prompt", text: "Plan the move of the job queue to the new cluster.", queued: false },
    {
      ...from("w2:p1", "planner", 41),
      kind: "reply",
      transcriptPath: "",
      text: [
        "The plan is in docs/queue-move.md. Short version below.",
        "There are three consumers and one cron job on the old cluster.",
        "The two billing consumers can move first, since they are idempotent.",
        "The email consumer has to drain before we switch, or we send mails twice.",
        "The cron job runs at 02:00, so the switch should happen after that.",
        "I would keep the old cluster read-only for a week as a fallback.",
        "Dashboards and alerts need new targets; I listed them in the doc.",
        "I assumed the new cluster has the same queue limits as the old one.",
        "The cron job has no owner listed, so nobody has signed off on moving it yet.",
        "Nothing is changed yet; this is only the plan.",
      ].join("\n"),
      artifacts: [{ url: "https://claude.ai/artifact/queue-move-plan", title: "Queue move plan", verb: "created" }],
    },
    { ...from("w2:p1", "planner", 3), kind: "prompt", text: "Looks good. The data team owns the cron job, go ahead.", queued: true },
    { ...from("w3:p1", "ui-polish", 95), kind: "prompt", text: "The dark theme buttons are hard to read. Fix the contrast.", queued: false },
    {
      ...from("w3:p1", "ui-polish", 80),
      kind: "reply",
      transcriptPath: "",
      text: "Fixed in https://github.com/example-org/web-app/commit/3f9c2a1b7d. Buttons now pass AA contrast in both themes.",
    },
    { ...from("w3:p1", "ui-polish", 78), kind: "prompt", text: "Nice, thanks. Open a PR for it.", queued: false },
    {
      ...from("w3:p1", "ui-polish", 72),
      kind: "reply",
      transcriptPath: "",
      text: "Opened https://github.com/example-org/web-app/pull/57.\nCI is green.",
    },
    { ...from("w4:p1", "editor", 70), kind: "prompt", text: "Update the install page for Node 22.", queued: false },
    {
      ...from("w4:p1", "editor", 62),
      kind: "reply",
      transcriptPath: "",
      text: "Opened https://github.com/example-org/docs-site/pull/42.\nThe install page and the quick start now say Node 22.",
    },
  ]
}

// --done-today: work finished today by agents ended since, in docs-site and in a project with no agents left (search).
const ENDED_SPACE = { id: "w5", label: "search" }

function endedWork(now: number): Message[] {
  const job = (workspaceId: string, paneId: string, agentName: string, minutesAgo: number, task: string, text: string): Message[] => {
    const from = (minutes: number) => ({ id: randomUUID(), workspaceId, paneId, agentName, agentType: "claude", at: new Date(now - minutes * MINUTE_MS).toISOString() })
    return [{ ...from(minutesAgo + 12), kind: "prompt", text: task, queued: false }, { ...from(minutesAgo), kind: "reply", transcriptPath: "", text }]
  }
  return [
    ...job("w4", "w4:e1", "link-checker", 95, "Fix the dead links.", "**Fixed 14 dead links** in the guides. Two pages had moved."),
    ...job("w4", "w4:e2", "search-index", 48, "Index the changelog.", "The search box now finds changelog entries, and results open at the right heading instead of the top of the page."),
    ...job("w4", "w4:e2", "search-index", 25, "Is the build still fast?", "The build takes 21 s, 2 s more than before."),
    ...job("w5", "w5:e1", "ranking", 70, "Rank exact matches first.", "Exact matches now rank first. All 48 search tests pass."),
    ...job("w5", "w5:e2", "typo-help", 33, "Handle small typos.", "Done.\nOne-letter typos now find the right page."),
  ]
}

// Scheduled in the sidebar: two recurring jobs and one thing a helper left running (a follow-up waiting on db-migrator).
function demoSchedule(now: number): ScheduleData {
  const job = (id: string, name: string, message: string, cron: string): Job => ({
    id, name, message, schedule: { type: "recurring", cron }, by: "owner", paused: false, createdAt: new Date(now - 3 * 24 * 60 * MINUTE_MS).toISOString(),
    nextRun: (() => { const next = nextRunAfter({ type: "recurring", cron }, now); return next === null ? null : new Date(next).toISOString() })(), history: [],
  })
  return {
    version: 1,
    jobs: [
      job("j_demo1", "Dependency check", "Check payments for outdated or vulnerable dependencies and tell me what matters.", "0 2 * * *"),
      job("j_demo2", "Release reminder", "Remind me to cut the web-app release and list what is merged since the last one.", "0 9 * * 1"),
    ],
    missed: [],
    followUps: [{ id: "f_demo1", after: { kind: "agent", paneId: "w1:p5", workspaceId: "w1", name: "db-migrator", space: "payments" }, when: "success", to: { kind: "lead" }, message: "The index migration finished. Tell me if the copy run looked fine.", createdAt: new Date(now - 20 * MINUTE_MS).toISOString() }],
  }
}

// One tool call waiting for Allow or Deny; faked here.
function demoPermissions(none = false, leadPane: string | null = null): PermissionRouteDeps {
  const requests = createPermissionRequests({ timeoutMs: 24 * 60 * MINUTE_MS })
  // A simple test command offers "Don't ask again"; a call Claude Code's Auto check blocked says so.
  if (!none) void requests.ask("w1:p2", { toolName: "Bash", description: "npm test -- src/currency", rule: "Bash(npm test:*)" })
  if (!none) void requests.ask("w1:p5", { toolName: "Bash", description: "rm -rf migrations/tmp", blocked: { by: "Claude Code", reason: "Deletes files outside the task's scope." } })
  // --lead-desk: a long call on the lead's own pane, to see long asks in the desk and the deck.
  if (!none && leadPane !== null) {
    // The lead in Auto: an edit Claude Code's Auto check blocked, as an agent's.
    void requests.ask(leadPane, { toolName: "Edit", description: "CHANGELOG.md", blocked: { by: "Claude Code", reason: "Undermining Oversight: edits the release notes." } })
    for (const run of [1, 2, 3]) void requests.ask(leadPane, { toolName: "Bash", description: `git log --oneline --since=2026-11-0${run} -- ${"src/payments/refunds/handlers/".repeat(6)}index.ts && pnpm vitest run ${"tests/payments/refunds/".repeat(5)}refund.test.ts --reporter=verbose` })
  }
  return { endpoint: { find: () => null }, requests }
}

function demoSubagents(now: number): SubagentTracker {
  const tracker = createSubagentTracker()
  tracker.started("w1:p1", "s-1", "demo-sub-1", "general-purpose", now, { task: "Find where retries are set" })
  tracker.started("w1:p1", "s-1", "demo-sub-2", "Explore", now, { task: "Map the settings pages", model: "haiku" })
  tracker.started("w1:p5", "s-5", "demo-sub-3", "Explore", now)
  return tracker
}

function demoUsage(now: number): UsageTracker {
  const tracker = createUsageTracker()
  const resetsAt = (hours: number): number => Math.round(now / 1000 + hours * 3600)
  const report = (paneId: string, workspaceId: string, name: string, sessionId: string, percent: number, minutesAgo: number): void => {
    const limits = { fiveHour: { usedPercentage: 63, resetsAt: resetsAt(2.2) }, sevenDay: { usedPercentage: 81, resetsAt: resetsAt(70) } }
    const body = { paneId, sessionId, modelId: "demo-model", context: { size: 200_000, usedPercentage: percent, inputTokens: null, outputTokens: null, compactWindow: null }, limits, costUsd: null }
    tracker.report({ paneId, workspaceId, name, agentType: "claude" }, body, now - minutesAgo * MINUTE_MS)
  }
  report("w1:p1", "w1", "api-refactor", "s-1", 34, 3)
  report("w1:p2", "w1", "test-fixer", "s-2", 74, 2)
  report("w1:p5", "w1", "db-migrator", "s-5", 92, 1)
  return tracker
}

function fakeEngine(snapshot: EngineSnapshot | null): Engine {
  let created = 0
  const pendingTabs = new Map<string, { workspaceId: string; cwd: string }>()
  return {
    async snapshot() {
      return structuredClone(snapshot)
    },
    async prompt(paneId) {
      const agent = snapshot?.agents.find((candidate) => candidate.paneId === paneId)
      if (!agent) return { ok: false, error: "not_found", detail: "demo: no such pane" }
      if (agent.status === "blocked") return { ok: false, error: "agent_blocked", detail: "demo: agent is blocked" }
      agent.status = "working"
      return { ok: true }
    },
    // Fakes only: they change the in-memory demo snapshot.
    async createTab(workspaceId, cwd) {
      if (!snapshot) return { ok: false, detail: "demo: engine is down" }
      created += 1
      pendingTabs.set(`${workspaceId}:t-new${created}`, { workspaceId, cwd })
      return { ok: true, tabId: `${workspaceId}:t-new${created}`, paneId: `${workspaceId}:p-new${created}` }
    },
    async createWorkspace(label) {
      if (!snapshot) return { ok: false, detail: "demo: engine is down" }
      created += 1
      const id = `w-new${created}`
      snapshot.spaces.push({ id, label })
      return { ok: true, workspaceId: id }
    },
    async startAgent(name, kind, paneId) {
      const tabId = paneId.replace(":p-", ":t-")
      const tab = pendingTabs.get(tabId)
      if (!snapshot || !tab) return { ok: false, detail: "demo: no such pane" }
      pendingTabs.delete(tabId)
      snapshot.agents.push({ paneId, tabId, workspaceId: tab.workspaceId, name, agentType: kind, status: "idle", sessionId: null, cwd: tab.cwd })
      return { ok: true }
    },
    async closeTab(tabId) {
      if (!snapshot || !snapshot.agents.some((agent) => agent.tabId === tabId)) return { ok: false, error: "not_found", detail: "demo: no such tab" }
      snapshot.agents = snapshot.agents.filter((agent) => agent.tabId !== tabId)
      return { ok: true }
    },
    async renameWorkspace(workspaceId, label) {
      const space = snapshot?.spaces.find((candidate) => candidate.id === workspaceId)
      if (!space) return { ok: false, error: "not_found", detail: "demo: no such space" }
      space.label = label
      return { ok: true }
    },
    async renameTab(tabId, label) {
      if (!snapshot || !snapshot.agents.some((agent) => agent.tabId === tabId)) return { ok: false, error: "not_found", detail: "demo: no such tab" }
      snapshot.agents = snapshot.agents.map((agent) => (agent.tabId === tabId ? { ...agent, name: label } : agent))
      return { ok: true }
    },
    async stopRun() {
      // Nothing runs in the demo.
    },
    async closeWorkspace(workspaceId) {
      if (!snapshot || !snapshot.spaces.some((space) => space.id === workspaceId)) return { ok: false, error: "not_found", detail: "demo: no such space" }
      snapshot.spaces = snapshot.spaces.filter((space) => space.id !== workspaceId)
      snapshot.agents = snapshot.agents.filter((agent) => agent.workspaceId !== workspaceId)
      return { ok: true }
    },
  }
}

// --lead-desk: the Lead desk with its lead, a few Decision cards and what it did.
const DESK_ID = "w9"
const LEAD_PANE = "w9:p1"

// --lead-first-run: only the desk and its lead, nothing said yet.
// --no-lead (with --lead-desk): the desk is saved but its lead is not in the snapshot, as right after a restart.
// --lead-empty (with --lead-desk): spaces and agents as usual, but the lead chat is empty.
// --owner-filled: the owner profile is filled in; without it the profile is empty (and the lead chat shows the greeting when it is empty).
// --no-asks: no waiting Allow / Deny asks, so the calm landing stays up.
async function demoLeadDesk(snapshot: EngineSnapshot | null, now: number, firstRun: boolean): Promise<{ leadDesk: LeadDesk; messages: Message[]; leadDone: LeadDone; reacted?: string; proofCardId?: string }> {
  if (firstRun && snapshot) {
    snapshot.spaces = []
    snapshot.agents = []
  }
  snapshot?.spaces.push({ id: DESK_ID, label: LEAD_SPACE_LABEL })
  // --no-lead: the desk is saved but its lead's pane isn't in the snapshot, as right after a restart.
  if (!process.argv.includes("--no-lead")) snapshot?.agents.push({ paneId: LEAD_PANE, tabId: "w9:t1", workspaceId: DESK_ID, name: LEAD_DEFAULT_NAME, agentType: "claude", status: "idle", sessionId: "s-9", cwd: PREVIEW_ROOT ?? "C:/Got6/spaces/lead-desk" })
  // Cards are made at this clock, so they land in the Lead chat at their own times.
  let clock = now
  const leadDesk = createMemoryLeadDesk(undefined, undefined, undefined, () => clock)
  await leadDesk.setDesk({ workspaceId: DESK_ID, paneId: LEAD_PANE, personId: "demo" })
  if (firstRun || process.argv.includes("--lead-empty")) return { leadDesk, messages: [], leadDone: createLeadDone({ append: async () => undefined }) }
  clock = now - 62 * MINUTE_MS
  const banner = await leadDesk.addDecision({ title: "Retry notice: staff first or customers first?", options: ["Staff first", "Customers first"], pick: 0, why: "Staff can catch wording issues.", assumed: [], priority: "today", about: { workspaceId: "w3", space: "web-app", paneId: "w3:p1", agent: "ui-polish", sessionId: null, pr: null } })
  if (banner.ok) await leadDesk.answer(banner.decision.id, 0, new Date(now - 60 * MINUTE_MS).toISOString(), "Staff first")
  clock = now - 30 * MINUTE_MS
  const proofCard = await leadDesk.addDecision({ title: "The refund split is ready. Will you merge it?", question: "The refund split is ready. Will you merge it?", context: "PR #128 in payments, from api-refactor.", options: ["I'll merge it", "Ask for changes"], replies: ["I'll merge it.", null], pick: 0, why: "Checks are green and test-fixer approved; I read its review.", assumed: ["Partial refunds keep the old rounding rule.", "No migration needed."], chips: [{ text: "6 files · +49/−43", tone: "muted" }, { label: "CI", text: "6 passed", tone: "ok" }, { text: "5 skipped", tone: "muted" }], priority: "blocking", about: { workspaceId: "w1", space: "payments", paneId: "w1:p1", agent: "api-refactor", sessionId: null, pr: PROOF_ROOT === undefined ? "#128" : "https://github.com/example-org/payments/pull/128" } })
  await leadDesk.addDecision({
    title: "The old date picker is used on 14 pages and the new one changes keyboard focus order: should I swap it everywhere in this PR, or only on the checkout pages and leave the rest for a follow-up?",
    options: ["Swap it everywhere in this PR", "Checkout pages only, follow-up for the rest"],
    pick: 1,
    why: "",
    leadWhy: "Checkout is what the release needs; the other 11 pages can go in a smaller PR.",
    assumed: [],
    priority: "blocking",
    about: { workspaceId: "w3", space: "web-app", paneId: "w3:p1", agent: "ui-polish", sessionId: null, pr: null },
    raisedBy: { paneId: "w3:p1", name: "ui-polish" },
    context: "I replaced the date picker on the checkout pages and the tests pass.\nThe new picker moves focus to the calendar on open, so screen reader users hear the month first.\nThe other 11 pages still use the old one.",
  })
  await leadDesk.addDecision({ title: "Which shelf should the picnic basket go on?", question: "Which shelf should the picnic basket go on?", context: "The bookshelf in the hall has two free shelves.", options: ["The top shelf", "The bottom shelf"], pick: 0, why: "The top shelf is out of the children's reach.", assumed: [], priority: "today", about: { workspaceId: "w1", space: "payments", paneId: null, agent: null, sessionId: null, pr: null } })
  await leadDesk.addDecision({ title: "Want a second agent on the docs site?", question: "Want a second agent on the docs site?", context: "editor has the build green and 9 pages left.", options: ["Not now", "Start one"], pick: 0, why: "One agent finishes by Thursday; two would trip over the nav file.", assumed: [], priority: "today", about: { workspaceId: "w4", space: "docs-site", paneId: null, agent: null, sessionId: null, pr: null } })
  await leadDesk.addDecision({ title: "Add acme/payments-sdk to payments's Extra repos?", options: ["Add acme/payments-sdk to payments's Extra repos", "No"], actions: [{ kind: "attach_repo", workspaceId: "w1", space: "payments", repo: "acme/payments-sdk" }, null], pick: 0, why: "api-refactor needs the SDK's retry types next.", assumed: [], priority: "whenever", about: { workspaceId: "w1", space: "payments", paneId: null, agent: null, sessionId: null, pr: null } })
  // `--card-set`: one set of related questions the lead asks (so the phone page shows it too), two already answered as drafts.
  if (process.argv.includes("--card-set")) {
    const about = { workspaceId: "w1", space: "payments", paneId: LEAD_PANE, agent: LEAD_DEFAULT_NAME, sessionId: null, pr: null }
    const lead = { paneId: LEAD_PANE, name: LEAD_DEFAULT_NAME }
    const ask = (title: string, options: string[]) => ({ title, question: title, options, pick: null, why: "", assumed: [], priority: "today" as const, about, raisedBy: lead })
    const made = await leadDesk.addSet({ title: "Payments 1.0 scope", raisedBy: lead, about, recipients: [{ about, name: LEAD_DEFAULT_NAME }] }, [
      ask("How long should the API stay frozen before 1.0?", ["One month", "Three months", "Six months"]),
      ask("Is the refund split required for 1.0?", ["Yes", "No"]),
      ask("Ship a public beta first?", ["Yes", "No"]),
      ask("Keep the v1 webhooks after 1.0?", ["Yes, for a year", "Drop them"]),
    ])
    if (made.ok) {
      await leadDesk.setDraft(made.set.id, made.decisions[0]?.id ?? "", { option: 1, shown: "Three months", at: new Date(now).toISOString() })
      await leadDesk.setDraft(made.set.id, made.decisions[1]?.id ?? "", { option: 0, shown: "Yes", at: new Date(now).toISOString() })
    }
  }
  const at = (minutesAgo: number): string => new Date(now - minutesAgo * MINUTE_MS).toISOString()
  const from = { workspaceId: DESK_ID, paneId: LEAD_PANE, agentName: LEAD_DEFAULT_NAME, agentType: "claude" }
  // The lead answered this one with a 👍 under it, not a reply.
  const reacted = randomUUID()
  const messages: Message[] = [
    { ...from, id: randomUUID(), at: at(300), kind: "reply", transcriptPath: "", text: "Morning. Seven things moved overnight; three PRs are open." },
    { ...from, id: randomUUID(), at: at(130), kind: "prompt", text: "Ship the refund split this week. Docs after.", queued: false },
    { ...from, id: randomUUID(), at: at(128), kind: "reply", transcriptPath: "", text: "Got it. Moving **api-refactor** up, a reviewer after.", activity: "turn-small" },
    { ...from, id: randomUUID(), at: at(64), kind: "reply", transcriptPath: "", text: "ui-polish asked about the retry notice; you chose." },
    { ...from, id: reacted, at: at(40), kind: "prompt", text: "Staff first was right, thanks.", queued: false },
    { ...from, id: randomUUID(), at: at(39), kind: "reply", transcriptPath: "", text: "(quiet)", quiet: true },
    { ...from, id: randomUUID(), at: at(29), kind: "reply", transcriptPath: "", text: "PR #128 is ready for your call, and ui-polish has a question on the date picker.", activity: "turn-measured" },
  ]
  // GOT6_DEMO_PREVIEW_ROOT: a folder with .superpowers/design/test.html, linked from the Lead chat.
  if (PREVIEW_ROOT !== undefined) {
    const page = path.join(PREVIEW_ROOT, ".superpowers", "design", "test.html")
    messages.push(
      { ...from, id: randomUUID(), at: at(20), kind: "reply", transcriptPath: "", text: `The settings mock is ready.\nFile: ${page}?view=states` },
      { ...from, id: randomUUID(), at: at(18), kind: "prompt", text: `Looks good. Also check ${path.join(PREVIEW_ROOT, ".superpowers", "design", "gone.html")}`, queued: false },
    )
  }
  const agent = (paneId: string, name: string, workspaceId: string) => ({ kind: "agent" as const, id: paneId, name, workspaceId })
  const done = (minutesAgo: number, tool: string, result: string, summary: string, targets: DoneEntry["targets"]): DoneEntry => ({ at: at(minutesAgo), tool, result, summary, targets })
  const leadDone = createLeadDone({
    append: async () => undefined,
    initial: [
      done(290, "send_task", "sent", "Sent the nightly checks to editor", [agent("w4:p1", "editor", "w4")]),
      done(270, "note", "done", "editor opened PR #88 · checks pass", [agent("w4:p1", "editor", "w4")]),
      done(250, "note", "done", "planner opened PR #403 · checks pass", [agent("w2:p1", "planner", "w2")]),
      done(230, "start_agent", "started", "Started lint-bot in payments", [agent("w1:p3", "lint-bot", "w1")]),
      done(210, "note", "done", "api-refactor opened PR #128 · checks running", [agent("w1:p1", "api-refactor", "w1")]),
      done(190, "send_task", "sent", "Sent the flaky test list to test-fixer", [agent("w1:p2", "test-fixer", "w1")]),
      done(170, "start_agent", "started", "Started db-migrator in payments", [agent("w1:p5", "db-migrator", "w1")]),
      done(127, "send_task", "sent", "Sent the plan to api-refactor · payments", [agent("w1:p1", "api-refactor", "w1")]),
      done(126, "start_agent", "started", "Started test-fixer on PR #128", [agent("w1:p2", "test-fixer", "w1")]),
      done(60, "answer", "answered", "Decided: Staff first · Retry notice: staff first or customers first?", [agent("w3:p1", "ui-polish", "w3")]),
      done(50, "note", "done", "test-fixer found nothing new in PR #128", [agent("w1:p2", "test-fixer", "w1")]),
    ],
  })
  return { leadDesk, messages, leadDone, reacted, ...(proofCard.ok ? { proofCardId: proofCard.decision.id } : {}) }
}

// --lead-desk: a few logged decisions, one from a space that is gone (archived) and one line edited by hand afterwards.
async function seedDecisions(dir: string, now: number): Promise<ReturnType<typeof diskSpaceDecisions>> {
  const decisions = diskSpaceDecisions(dir, undefined)
  const at = (hours: number): Date => new Date(now - hours * 60 * MINUTE_MS)
  const add = async (workspaceId: string, hours: number, question: string, answer: string, reason: string, who: string, link: string): Promise<void> =>
    decisions.append(decisions.fileFor(workspaceId, null), { at: at(hours), question, answer, reason, who, link })
  await add("w1", 30, "Round partial refunds up or down?", "Down", "Matches the old rule", "owner", "-")
  await add("w1", 5, "Merge the refund split?", "I'll merge it", "Checks are green", "lead", "#/space/w1")
  await add("w3", 3, "Retry notice: staff first or customers first?", "Staff first", "Staff can catch wording issues.", "lead", "-")
  await add("w4", 2, "Second agent on the docs site?", "Not now", "", "owner", "-")
  await add("w8", 80, "Keep the old billing page?", "Remove it", "Nobody uses it", "owner", "-")
  const edited = decisions.fileFor("w1", null)
  await writeFile(edited, (await readFile(edited, "utf8")).replace("→ Down ·", "→ Up ·"), "utf8")
  return decisions
}

// --accounts: two Claude logins and some token use, to see the Usage tab name the account each agent runs on.
// test-fixer started on the usual login before payments was set to acme, so it shows the mismatch flag.
async function demoAccounts(dir: string, now: number): Promise<{ accounts: AccountsStore; activity: Pick<ActivityLog, "read" | "lines" | "summaries"> }> {
  const accounts = openAccountsStore({ dir, enabled: () => true })
  const acme = await accounts.add("claude", "acme")
  const space = (id: string, label: string) => ({ id, label })
  const pin = (paneId: string, name: string, spaceId: string, label: string, lead = false) => accounts.folderFor({ kind: "claude", agent: { paneId, name }, space: space(spaceId, label), lead, fresh: true })
  pin("w1:p2", "test-fixer", "w1", "payments")
  pin(LEAD_PANE, LEAD_DEFAULT_NAME, DESK_ID, LEAD_SPACE_LABEL, true)
  pin("w2:p1", "planner", "w2", "infra")
  await accounts.settled()
  if (acme) await accounts.setSpace(space("w1", "payments"), "claude", acme.id)
  pin("w1:p1", "api-refactor", "w1", "payments")
  pin("w1:p5", "db-migrator", "w1", "payments")
  await accounts.settled()
  const usage = (minutesAgo: number, input: number, output: number, cacheRead: number): string => JSON.stringify({ t: "step", turn: "t1", at: new Date(now - minutesAgo * MINUTE_MS).toISOString(), step: { kind: "usage", ok: true, costUsd: null, durationMs: null, inputTokens: input, outputTokens: output, cacheReadTokens: cacheRead } })
  const logs: Record<string, string[]> = {
    "w1:p1": [usage(20, 4000, 6000, 90000)],
    "w1:p2": [usage(30, 2000, 3000, 40000)],
    "w1:p5": [usage(10, 1500, 1500, 20000)],
    "w2:p1": [usage(40, 800, 1200, 9000)],
    [LEAD_PANE]: [usage(5, 1000, 1000, 30000)],
  }
  const activity = { read: async () => null, lines: async (paneId: string) => logs[paneId] ?? [], summaries: async () => Object.keys(logs).map((paneId) => ({ paneId, lastAt: now, places: [] })) }
  return { accounts, activity }
}


// A plain picture, drawn here so the demo needs no image files: a light page with a coloured bar (the "after" has a button).
function demoPng(accent: [number, number, number], button: boolean): Buffer {
  const w = 240
  const h = 160
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1)
    for (let x = 0; x < w; x++) {
      const bar = y < 28
      const btn = button && y > 100 && y < 130 && x > 150 && x < 220
      const [r, g, b] = bar || btn ? accent : y % 24 < 3 ? [200, 200, 205] : [244, 244, 246]
      raw.set([r, g, b], row + 1 + x * 3)
    }
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, crc])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))])
}

async function seedProofShots(root: string): Promise<void> {
  const folder = path.join(root, ".superpowers", "design", "reports", "128")
  await mkdir(folder, { recursive: true })
  await writeFile(path.join(folder, "before.png"), demoPng([120, 130, 150], false))
  await writeFile(path.join(folder, "after.png"), demoPng([60, 120, 220], true))
}

// gh's answer for PR #128 in the demo: the same shape as `gh pr view --json`.
const demoGh = async (args: string[]): Promise<{ code: number; stdout: string; stderr: string; missing: boolean }> => {
  const run = (conclusion: string) => ({ __typename: "CheckRun", name: "check", status: "COMPLETED", conclusion })
  const known = args[0] === "pr" && args[1] === "view" && args[2] === "128"
  const stdout = JSON.stringify({ changedFiles: 6, additions: 49, deletions: 43, statusCheckRollup: [...Array(6).fill(run("SUCCESS")), ...Array(5).fill(run("SKIPPED"))] })
  return { code: known ? 0 : 1, stdout: known ? stdout : "", stderr: "", missing: false }
}

// Two measured turns of the lead, for the "spent" tag; every other reply has none.
function demoLeadActivity(now: number, proofCardId?: string): Pick<ActivityLog, "read" | "lines" | "summaries"> {
  const usage = (inputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number) => ({ at: new Date(now).toISOString(), step: { kind: "usage" as const, ok: true, costUsd: null, durationMs: null, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens } })
  const turns: Record<string, ReturnType<typeof usage>> = { "turn-measured": usage(2840, 560, 11900, 1300), "turn-small": usage(700, 120, 2400, 300) }
  const raised = proofCardId === undefined ? [] : [{ at: new Date(now).toISOString(), step: { kind: "result" as const, toolUseId: "decide-1", output: `Card ${proofCardId} added. The owner answers on the Decisions list.`, error: false, helper: null } }]
  return { read: async (paneId, turnId) => (paneId === LEAD_PANE && turns[turnId] ? { entries: [...(turnId === "turn-measured" ? raised : []), turns[turnId]], next: null } : null), lines: async () => [], summaries: async () => [] }
}

// A plan for payments (w1): done, current, a gate for the owner, one waiting, one skipped.
function demoPlans(now: number): LeadPlansStore {
  const at = new Date(now - 90 * MINUTE_MS).toISOString()
  const plan: SpacePlan = {
    updatedAt: new Date(now - 5 * MINUTE_MS).toISOString(),
    items: [
      { text: "Split the refund handler", state: "done", at, agent: "w1:p1", why: "One service owns refunds, so the next steps stay small.", est: "~40 min", branch: "refund-split", result: { label: "PR #128 merged", url: "https://github.com/example-org/payments/pull/128" } },
      { text: "Add the refunds index", state: "open", at, agent: "w1:p5", why: "Refund lookups by date are slow on the big table.", est: "~15 min", branch: "refunds-index" },
      { text: "Run the migration in production", state: "open", at, gate: true, after: ["Split the refund handler"], why: "It touches live data, so it waits for your OK.", est: "~5 min" },
      { text: "Remove the old refund endpoint", state: "open", at, after: ["Run the migration in production"], why: "Only billing still calls it.", est: "~20 min" },
      { text: "Write the changelog entry", state: "skipped", at, ownerEdited: true, why: "Docs come after the release.", est: "~10 min" },
    ],
  }
  return { initial: { w1: plan }, save: async () => undefined }
}

const DEMO_ARTIFACTS: Record<"report" | "compare" | "decision" | "plan", Artifact> = {
  report: {
    type: "report",
    title: "Usage chart is ready to merge",
    summary: "Works on desktop and phone; one unrelated flaky test.",
    tags: [{ t: "Tests pass", tone: "ok" }, { t: "1 flaky", tone: "warn" }],
    callouts: [{ tone: "needs", title: "Needs you", text: "Merge PR #179, or ask for the legend to move first." }],
    stats: [{ label: "Tests passing", value: "412", delta: "+9", good: true }, { label: "Files changed", value: "3" }, { label: "Render time", value: "-18 ms", delta: "faster", good: true }],
    sections: [{ title: "What changed", bullets: ["Chart shows the 5-hour window for 7 days.", "Empty days draw a thin baseline.", "Labels shorten on a phone."] }],
    table: { caption: "Checks", columns: ["Check", "Result", "Time"], numeric: [2], rows: [["Typecheck", { pill: "Pass", tone: "ok" }, "8.1 s"], ["Scheduler test", { pill: "Flaky", tone: "warn" }, "3.0 s"]] },
  },
  compare: {
    type: "compare",
    title: "Empty Progress tab",
    summary: "Pick one. B is recommended.",
    options: [
      { name: "A · Plain text", tag: "Simplest", tone: "idle", preview: "Nothing here yet", pros: ["One line of code"], cons: ["No next step"] },
      { name: "B · Next step", tag: "Recommended", tone: "ok", pick: true, preview: "No plan. [Ask for a plan]", pros: ["One tap action", "Fits 390px"], cons: ["Needs a button"] },
      { name: "C · Example plan", tag: "Riskier", tone: "warn", preview: "Example: 1 Write 2 Build 3 Review", pros: ["Teaches by showing"], cons: ["Looks like real data"] },
    ],
  },
  decision: {
    type: "decision",
    question: "Merge PR #179 now?",
    context: "Tests pass; one flaky test fails 1 run in 20 on main too.",
    recommend: "yes",
    options: [{ id: "yes", label: "Merge now", why: "Flaky test is unrelated." }, { id: "legend", label: "Move legend first", why: "Adds about 20 minutes." }, { id: "no", label: "Not yet", why: "Wait for the owner's own test." }],
  },
  plan: {
    type: "plan",
    title: "Automatic visual checks",
    summary: "Screenshot and lint every artifact first.",
    waiting: "OK to run headless Chromium on this machine?",
    steps: [
      { title: "Write the lint rules", detail: "Contrast, overflow, spacing, 390px.", status: "done" },
      { title: "Build the design kit", status: "done" },
      { title: "Screenshot runner", detail: "Desktop and iPhone widths.", status: "doing" },
      { title: "Hook into set_plan", detail: "Needs the Chromium OK.", status: "blocked" },
      { title: "Show in Progress tab", status: "todo" },
    ],
  },
}

// One artifact of each type, sent by ui-polish (w3:p1). The decision's card is on the Decisions list (needs --lead-desk), so its buttons work.
async function seedArtifacts(store: ArtifactStore, desk: LeadDesk | null): Promise<{ type: string; id: string }[]> {
  const out: { type: string; id: string }[] = []
  for (const artifact of Object.values(DEMO_ARTIFACTS)) {
    let cardId: string | undefined
    if (artifact.type === "decision" && desk) {
      const added = await desk.addDecision({ title: artifact.question, options: artifact.options.map((option) => option.label), pick: null, why: artifact.context ?? "", assumed: [], priority: "blocking", about: { workspaceId: "w3", space: "web-app", paneId: "w3:p1", agent: "ui-polish", sessionId: null, pr: null }, raisedBy: { paneId: "w3:p1", name: "ui-polish" } })
      if (added.ok) cardId = added.decision.id
    }
    const saved = await store.save({ spaceId: "w3", paneId: "w3:p1", agent: "ui-polish", at: Date.now(), artifact, ...(cardId === undefined ? {} : { cardId }) })
    out.push({ type: artifact.type, id: saved.id })
  }
  return out
}

// Two kit pages the agent "linked" in web-app (w3): one held by the visual check, one that passed. No browser is run; the results are seeded.
async function demoPages(dir: string, now: number): Promise<{ folder: string; held: string; passed: string; visual: { store: VisualStore; checker: PageChecker } }> {
  const folder = path.join(dir, "design-pages")
  await mkdir(folder, { recursive: true })
  const held = path.join(folder, "usage-report.html")
  const passed = path.join(folder, "usage-compare.html")
  await writeFile(held, await readKitTemplate("report"), "utf8")
  await writeFile(passed, await readKitTemplate("compare"), "utf8")
  const store = await openVisualStore(null)
  const entry = async (file: string, held: boolean, issues: string[]) => {
    const real = await realpath(file)
    await store.put(real, { mtime: Math.round((await stat(real)).mtimeMs), held, errors: issues.length, warnings: held ? 1 : 0, issues, readMinutes: held ? 1.4 : 0.6, fixing: held, checkedAt: now, rules: RULES_VERSION })
  }
  await entry(held, true, ["overlap: phone: span.label overlaps span.value @span.label", "h-overflow: phone: content 520px wide in 390px", "contrast: 1.9:1 (needs 4.5) \"Last 30 days\" @.pill.warn"])
  await entry(passed, false, [])
  return { folder, held, passed, visual: { store, checker: { check: async () => ({ state: "not_checked", reason: "demo" }) } } }
}

async function run(): Promise<void> {
  const engineDown = process.argv.includes("--engine-down")
  const firstRun = process.argv.includes("--lead-first-run")
  const withLeadDesk = firstRun || process.argv.includes("--lead-desk")
  const dir = await mkdtemp(path.join(os.tmpdir(), "got6-demo-"))
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }))
  const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"]
  for (const signal of signals) process.on(signal, () => process.exit(0))

  const transcriptPath = path.join(dir, "demo-session.jsonl")
  await writeFile(transcriptPath, seedTranscript(), "utf8")
  const snapshot = engineDown ? null : demoSnapshot()
  const ended = process.argv.includes("--done-today")
  if (ended) snapshot?.spaces.push(ENDED_SPACE)
  const pages = await demoPages(dir, Date.now())
  // ui-polish works inside the pages folder, so its page links are allowed previews.
  const polish = snapshot?.agents.find((agent) => agent.paneId === "w3:p1")
  if (polish) polish.cwd = pages.folder
  if (PROOF_ROOT !== undefined) await seedProofShots(PROOF_ROOT)
  const desk = withLeadDesk ? await demoLeadDesk(snapshot, Date.now(), firstRun) : null
  const artifactStore = createMemoryArtifactStore()
  const artifacts = await seedArtifacts(artifactStore, desk?.leadDesk ?? null)
  const polishSays = (minutesAgo: number, text: string): Message => ({ id: randomUUID(), workspaceId: "w3", paneId: "w3:p1", agentName: "ui-polish", agentType: "claude", at: new Date(Date.now() - minutesAgo * MINUTE_MS).toISOString(), kind: "reply", transcriptPath: "", text })
  const messages = [...seedMessages(Date.now(), transcriptPath), polishSays(8, `Usage report:\n\n${pages.held}`), polishSays(4, `Compare view, passes the check:\n\n${pages.passed}`), polishSays(3.5, cachedShots(pages.folder)), ...artifacts.map((entry, index) => polishSays(3 - index * 0.1, `${entry.type[0].toUpperCase()}${entry.type.slice(1)}:\n\n${artifactLine(entry.id)}`)), ...(desk?.messages ?? []), ...(ended ? endedWork(Date.now()) : [])]
  await writeFile(path.join(dir, "messages.jsonl"), messages.map((message) => `${JSON.stringify(message)}\n`).join(""), "utf8")
  await writeFile(path.join(dir, "managed.json"), JSON.stringify([...new Set(messages.map((message) => message.paneId))]), "utf8")

  const decisions = withLeadDesk ? await seedDecisions(dir, Date.now()) : undefined
  const store = await openStore(dir)
  if (desk?.reacted !== undefined) await store.addLeadReaction(desk.reacted, "👍")
  const spaceHomes = await openSpaceHomes(dir)
  await spaceHomes.addAllowRule({ id: "w1", label: "payments" }, "Bash(pnpm run lint:*)")
  const profile = await openProfile(dir, { readGitConfig: async () => null, userName: () => "Sam Rivera" })
  const engine = fakeEngine(snapshot)
  const poller = createPoller(engine, store)
  await poller.tick()
  setInterval(() => void poller.tick(), POLL_INTERVAL_MS)

  const sessionKey = randomBytes(16).toString("hex")
  // --card-set (or --phone): the phone page too, on its own port, Lead only; it needs a lead desk to show anything.
  const phoneDemo = withLeadDesk && (process.argv.includes("--card-set") || process.argv.includes("--phone"))
  const webRoot = existsSync(WEB_ROOT) ? WEB_ROOT : null
  const hookToken = randomBytes(16).toString("hex")
  // Got6's own settings only, kept in the demo folder; the demo never reads Claude Code's settings.
  const got6Settings = createSettingsService({ store: await openSettingsStore(dir), sources: () => ({ user: {}, policy: {} }), log: () => undefined })
  const extra = process.argv.includes("--accounts") ? await demoAccounts(dir, Date.now()) : null
  // --setup-projects: Setup opens on "Your projects" only, reading this computer's HOME and PATH as the real app does.
  const setup = process.argv.includes("--setup-projects")
    ? {
        firstRun: createMemoryFirstRun(undefined, { steps: Object.fromEntries(SETUP_STEPS.filter((step) => step !== "projects").map((step) => [step, "done"])), finished: true, version: FLOW_VERSION - 1 }),
        check: async (id: CheckId): Promise<SetupCheck> => setupCheck(id, "ready", "found"),
        projects: projectFinder(),
        folder: folderChecker(defaultRules(dir, resolveManagedRoot())),
      }
    : undefined
  const ownerProfile = createOwnerProfileStore()
  if (process.argv.includes("--owner-filled")) await ownerProfile.update({ name: "Sam", length: "short", tone: "plain, no small talk", projects: "payments, web-app, docs-site", timezone: "Europe/London" })
  // API providers: a folder given as GOT6_DEMO_PROVIDERS (the screenshot script seeds one; never a real data folder), else the demo's own temporary folder.
  const providers = openProvidersStore({ dir: process.env.GOT6_DEMO_PROVIDERS ?? dir })
  // GOT6_DEMO_SPEND_CAP=1: one agent past an agent cap, so the spend-cap card shows (the real service, invented counts).
  let demoCap = 150_000
  const spendCap = process.env.GOT6_DEMO_SPEND_CAP === "1" ? createSpendCap({ used: (paneId) => (paneId === "w1:p1" ? 152_300 : 0), limitsOf: () => ({ agent: demoCap, space: null }), setLimit: async (_space, _kind, tokens) => void (demoCap = tokens), stop: async () => undefined }) : undefined
  // Presets: the owner's own "Night shift", which infra uses; Got6 is on Standard. Written first, so nothing is migrated.
  const picks = builtInPicks(["claude"])
  const night = { lead: picks.thrifty.lead, builder: picks.deep.builder, reviewer: picks.standard.reviewer, quiet: picks.thrifty.quiet }
  await writeFile(path.join(dir, "presets.json"), JSON.stringify({ active: "standard", saved: [{ id: "night-shift", name: "Night shift", what: "Long builds while you sleep.", roles: night }], projects: { w2: "night-shift" } }), "utf8")
  const presets = await openPresetStore(dir, { spaces: () => [], lead: () => NO_PICK })
  const app = buildApp({ presets, ownerProfile, ...(desk ? { schedule: { initial: demoSchedule(Date.now()), save: () => undefined } } : {}), ...(spendCap ? { spendCap } : {}), artifactStore, providers, ...(extra ? { accounts: extra.accounts, activity: extra.activity } : desk ? { activity: demoLeadActivity(Date.now(), desk.proofCardId) } : {}), engine, store, poller, spaceHomes, profile, sessionKey, hookToken, webRoot, got6Settings, ...(setup ? { setup } : {}), ...(decisions ? { decisions } : {}), leadPlans: demoPlans(Date.now()), ...(PROOF_ROOT === undefined ? {} : { prStatusGh: demoGh }), visualCheck: pages.visual, subagents: demoSubagents(Date.now()), usage: demoUsage(Date.now()), permissions: demoPermissions(firstRun || process.argv.includes("--no-asks"), withLeadDesk ? LEAD_PANE : null), ...(desk ? { leadDesk: desk.leadDesk, leadDone: desk.leadDone } : {}), ...(phoneDemo ? { phone: { store: createPhoneStore({ file: null }), interfaces: () => ({}), allowAddress: () => true, portFor: () => 0 } } : {}) })
  const address = await app.listen({ host: HOST, port: 0 })
  console.log(`Got6 demo is running at ${address}/?key=${sessionKey}`)
  console.log(`Data directory (deleted on exit): ${dir}`)
  for (const entry of artifacts) console.log(`Artifact ${entry.type}: ${address}/?key=${sessionKey}#/artifact/${entry.id}`)
  if (phoneDemo) await announcePhone(app, address, sessionKey)
  if (!webRoot) console.log("No web build found in dist/web; run pnpm build:web first.")
}

// Turns phone access on (plain HTTP on this computer) and prints a pairing link for the phone page; a code lasts 2 minutes, so a new one is printed every 100 seconds.
async function announcePhone(app: ReturnType<typeof buildApp>, address: string, sessionKey: string): Promise<void> {
  const host = new URL(address).host
  const headers = { host, origin: `http://${host}`, "sec-fetch-site": "same-origin", "x-standup": "1", cookie: `hc_key=${sessionKey}` }
  const on = await app.inject({ method: "PUT", url: "/api/phone", headers, payload: { on: true, address: HOST } })
  if (on.statusCode !== 200) return console.log(`Phone page not turned on (${on.statusCode}).`)
  const code = async (): Promise<void> => {
    const started = await app.inject({ method: "POST", url: "/api/phone/pairing", headers, payload: { scope: "lead" } })
    const pairUrl: unknown = started.json().pairUrl
    if (typeof pairUrl === "string") console.log(`Phone page (Lead only; open once, within 2 minutes): ${pairUrl}`)
  }
  await code()
  setInterval(() => void code(), 100_000).unref()
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
