import { randomBytes, randomUUID } from "node:crypto"
import { realpathSync, rmSync } from "node:fs"
import { mkdir, mkdtemp, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

// The promo's own demo server: invented data and a fake engine, like src/server/demo.ts,
// plus scripted replies, "What it did", people, an extension, attached repos and fake "!" runs.
// It never starts an agent or a real shell command. Prints one line: READY <url>.

const PROJECT_ROOT = fileURLToPath(new URL("../", import.meta.url))
const MINUTE_MS = 60_000

// Read before anything else loads: the "/" list reads commands from here, never from ~/.claude.
const work = await mkdtemp(path.join(os.tmpdir(), "got6-promo-"))
process.env.CLAUDE_CONFIG_DIR = path.join(work, "claude-config")
// A home and PATH of its own: nothing is read from the real home, and the other agent kinds
// (Codex, Antigravity) are never found, so the video shows them as "Not installed" on every machine.
const home = path.join(work, "home")
process.env.USERPROFILE = home
process.env.HOME = home
process.env.PATH = [path.dirname(process.execPath), path.join(process.env.SystemRoot ?? "C:\\Windows", "System32")].join(path.delimiter)
process.on("exit", () => rmSync(work, { recursive: true, force: true }))
for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"] as const) process.on(signal, () => process.exit(0))

const server = (file: string): string => new URL(`../src/server/${file}`, import.meta.url).href
const { buildApp } = await import(server("app.js"))
const { createMemoryEngineEvents } = await import(server("engineEvents.js"))
const { createPermissionRequests } = await import(server("permissions.js"))
const { createPoller } = await import(server("poller.js"))
const { openProfile } = await import(server("profile.js"))
const { openSpaceHomes } = await import(server("spaceHomes.js"))
const { openStore } = await import(server("store.js"))
const { createSubagentTracker } = await import(server("subagents.js"))
const { createUsageTracker } = await import(server("usage.js"))
const { createMemoryAgentSettings } = await import(server("agentSettings.js"))
const { memoryPeopleFiles, openPeople } = await import(server("people.js"))
const { openExtensions } = await import(server("extensions.js"))

type Status = "idle" | "working" | "blocked"
interface DemoAgent { paneId: string; tabId: string; workspaceId: string; name: string; agentType: string; status: Status; sessionId: string | null; cwd: string }

// Real folders (the "!" runs and the space folder need them), shown as C:/Got6/... by rewrite() below.
const ROOT = path.join(work, "Got6", "example-org").replaceAll("\\", "/")
const realRoots = [...new Set([work, realpathSync.native(work)])].map((p) => path.join(p, "Got6"))
const escaped = (text: string): string => JSON.stringify(text).slice(1, -1)
// Puts C:\Got6 (or C:/Got6) in place of the temp folder in every API answer, in any slash style.
function rewrite(text: string): string {
  let out = text
  for (const back of realRoots) {
    const forward = back.replaceAll("\\", "/")
    const pairs: [string, string][] = [[escaped(back), escaped("C:\\Got6")], [back, "C:\\Got6"], [forward, "C:/Got6"]]
    for (const [from, to] of pairs) out = out.split(from).join(to)
  }
  return out
}
// The other way, for paths the page sends back (the extension folder typed in the video).
function unrewrite(text: string): string {
  const back = realpathSync.native(path.join(work, "Got6"))
  return text.split(escaped("C:\\Got6")).join(escaped(back)).split("C:/Got6").join(back.replaceAll("\\", "/"))
}
const wt = (repo: string, name: string): string => `${ROOT}/${repo}/.claude/worktrees/${name}`

const snapshot = {
  spaces: [
    { id: "w1", label: "payments" },
    { id: "w2", label: "infra" },
    { id: "w3", label: "web-app" },
    { id: "w4", label: "docs-site" },
  ],
  agents: [
    { paneId: "w1-p1", tabId: "w1-t1", workspaceId: "w1", name: "api-refactor", agentType: "claude", status: "idle", sessionId: "s-1", cwd: wt("payments", "api-refactor") },
    { paneId: "w1-p2", tabId: "w1-t2", workspaceId: "w1", name: "test-fixer", agentType: "claude", status: "blocked", sessionId: "s-2", cwd: wt("payments", "test-fixer") },
    { paneId: "w1-p5", tabId: "w1-t5", workspaceId: "w1", name: "db-migrator", agentType: "claude", status: "working", sessionId: "s-5", cwd: wt("payments", "db-migrator") },
    { paneId: "w2-p1", tabId: "w2-t1", workspaceId: "w2", name: "planner", agentType: "claude", status: "working", sessionId: "s-4", cwd: wt("infra", "planner") },
    { paneId: "w3-p1", tabId: "w3-t1", workspaceId: "w3", name: "ui-polish", agentType: "claude", status: "idle", sessionId: "s-6", cwd: wt("web-app", "ui-polish") },
    { paneId: "w3-p2", tabId: "w3-t2", workspaceId: "w3", name: "checkout", agentType: "claude", status: "idle", sessionId: "s-8", cwd: wt("web-app", "checkout") },
    { paneId: "w4-p1", tabId: "w4-t1", workspaceId: "w4", name: "editor", agentType: "claude", status: "idle", sessionId: "s-7", cwd: wt("docs-site", "editor") },
  ] as DemoAgent[],
}

// Scripted replies: the first rule whose words are all in the message answers it.
// paneId null: any agent (a job agent started during the video).
const REPLIES: { paneId: string | null; words: string[]; delayMs: number; text: string; steps: string }[] = [
  {
    paneId: "w3-p2",
    words: ["loading"],
    delayMs: 300,
    steps: "checkout",
    text: "Done: https://github.com/example-org/web-app/pull/61. The Pay button shows a spinner and can't be clicked twice.\nI assumed 300 ms before the spinner shows. OK?",
  },
  {
    paneId: "w1-p2",
    words: [],
    delayMs: 300,
    steps: "test-fixer",
    text: "Fixed: the test used today's exchange rate. It now uses a fixed one.\nRan it 50 times, all green: https://github.com/example-org/payments/pull/131",
  },
  {
    paneId: "w1-p1",
    words: ["redirect"],
    delayMs: 300,
    steps: "api-refactor",
    text: "Done: the old endpoint now redirects to the new one, in https://github.com/example-org/payments/pull/128.\nI'll remove it after the next release.",
  },
  {
    paneId: null,
    words: ["auth"],
    delayMs: 300,
    steps: "rae",
    text: "Reviewed https://github.com/example-org/payments/pull/133. Two things to fix: the token check skips expired keys, and one log line prints the user id.\nThe rest looks good. I noted the token rule in my memory.",
  },
]

const STEPS: Record<string, { tool: string; category: string; input: string; output: string }[]> = {
  "api-refactor": [
    { tool: "Read", category: "read", input: "src/payments/controller.ts", output: "412 lines" },
    { tool: "Grep", category: "search", input: "refund(", output: "9 matches in 4 files" },
    { tool: "Edit", category: "edit", input: "src/refunds/service.ts", output: "Created" },
    { tool: "Edit", category: "edit", input: "src/payments/controller.ts", output: "-184 +12" },
    { tool: "Bash", category: "command", input: "pnpm test src/refunds", output: "42 passed" },
    { tool: "Bash", category: "command", input: "gh pr create --fill", output: "https://github.com/example-org/payments/pull/128" },
  ],
  checkout: [
    { tool: "Read", category: "read", input: "src/checkout/PayButton.tsx", output: "88 lines" },
    { tool: "Edit", category: "edit", input: "src/checkout/PayButton.tsx", output: "-6 +21" },
    { tool: "Bash", category: "command", input: "pnpm test checkout", output: "17 passed" },
  ],
  rae: [
    { tool: "Bash", category: "command", input: "gh pr diff 133", output: "+212 -48 in 6 files" },
    { tool: "Read", category: "read", input: "src/auth/tokens.ts", output: "140 lines" },
    { tool: "Grep", category: "search", input: "logger.info(", output: "3 matches" },
  ],
  "test-fixer": [
    { tool: "Bash", category: "command", input: "pnpm vitest run src/currency --retry 3", output: "1 failed (rate changed)" },
    { tool: "Edit", category: "edit", input: "src/currency/convert.test.ts", output: "-2 +5" },
  ],
}

// "See its screen" for db-migrator: a log that keeps growing while someone watches. The first look starts
// the clock; earlier steps are back-dated, later ones appear every 900 ms, as a busy agent's would.
const SCREEN_STEPS: { tool: string; category: string; input: string; output: string; helper: string | null }[] = [
  { tool: "Read", category: "read", input: "db/migrations/0042_refunds.sql", output: "38 lines", helper: null },
  { tool: "Bash", category: "command", input: "pnpm db:copy --from prod-snapshot --to scratch", output: "Copied 4 tables (1.2 GB) in 41 s", helper: "Test the migration on a copy" },
  { tool: "Grep", category: "search", input: "refunds.created_at", output: "7 matches in 3 files", helper: "Find slow refund queries" },
  { tool: "Bash", category: "command", input: "pnpm db:migrate --target scratch", output: "0042_refunds ... ok (3.8 s)\nCREATE INDEX refunds_created_at_idx", helper: "Test the migration on a copy" },
  { tool: "Bash", category: "command", input: "pnpm db:explain \"select * from refunds where created_at > now() - interval '7 days'\"", output: "Index Scan using refunds_created_at_idx\nrows=1840  time=2.1 ms (was 412 ms)", helper: "Find slow refund queries" },
  { tool: "Edit", category: "edit", input: "db/migrations/0042_refunds.down.sql", output: "Created", helper: "Write the rollback" },
  { tool: "Bash", category: "command", input: "pnpm db:migrate:down --target scratch", output: "0042_refunds rolled back (0.9 s)", helper: "Write the rollback" },
  { tool: "Bash", category: "command", input: "pnpm test db", output: " ✓ migrations.test.ts (12)\n ✓ refunds.query.test.ts (9)\n Tests  21 passed", helper: null },
  { tool: "Edit", category: "edit", input: "docs/migrations.md", output: "-2 +9", helper: null },
  { tool: "Bash", category: "command", input: "git commit -am \"Index refunds.created_at\"", output: "[worktree-db-migrator 5e1a9c2] Index refunds.created_at", helper: null },
]
let screenClock: number | null = null
function screenLines(paneId: string): string[] {
  if (paneId !== "w1-p5") return []
  const now = Date.now()
  screenClock ??= now
  const BACK = 2
  const lines: string[] = []
  SCREEN_STEPS.forEach((s, i) => {
    const due = screenClock! + (i - BACK) * 900
    if (due > now) return
    const at = new Date(i < BACK ? now - (BACK - i) * 40_000 : due).toISOString()
    const id = `screen-${i}`
    lines.push(JSON.stringify({ t: "step", turn: "db-1", at, step: { kind: "tool", toolUseId: id, name: s.tool, category: s.category, input: s.input, helper: s.helper } }))
    lines.push(JSON.stringify({ t: "step", turn: "db-1", at, step: { kind: "result", toolUseId: id, output: s.output, error: false, helper: s.helper } }))
  })
  return lines
}

function activityPage(key: string, start: number): unknown {
  const steps = STEPS[key] ?? []
  const at = (i: number): string => new Date(start + i * 20_000).toISOString()
  const entries: unknown[] = []
  if (key === "api-refactor") {
    entries.push({ at: at(0), step: { kind: "helper", helperId: "h1", name: "Explore: find every refund call", running: false, summary: "Found 9 calls in 4 files; 2 use the old rounding." } })
    entries.push({ at: at(0), step: { kind: "helper", helperId: "h2", name: "general-purpose: check the API docs", running: false, summary: "The docs list the old endpoint; one page to update." } })
  }
  steps.forEach((s, i) => {
    const id = `${key}-${i}`
    entries.push({ at: at(i + 1), step: { kind: "tool", toolUseId: id, name: s.tool, category: s.category, input: s.input, helper: null } })
    entries.push({ at: at(i + 1), step: { kind: "result", toolUseId: id, output: s.output, error: false, helper: null } })
  })
  entries.push({ at: at(steps.length + 1), step: { kind: "usage", ok: true, costUsd: null, inputTokens: 48_200, outputTokens: 3_900, durationMs: 412_000 } })
  return { entries, next: null }
}

function seedMessages(now: number): unknown[] {
  const at = (minutesAgo: number): string => new Date(now - minutesAgo * MINUTE_MS).toISOString()
  const from = (paneId: string, agentName: string, minutesAgo: number) => ({ id: randomUUID(), workspaceId: paneId.split("-")[0], paneId, agentName, agentType: "claude", at: at(minutesAgo) })
  return [
    { ...from("w1-p1", "api-refactor", 120), kind: "prompt", text: "Split the refund handler out of the payments controller and open a PR.", queued: false },
    {
      ...from("w1-p1", "api-refactor", 33),
      kind: "reply",
      transcriptPath: "",
      activity: "api-refactor",
      text: [
        "PR's up: https://github.com/example-org/payments/pull/128. The refund handler now lives in its own service.",
        "I assumed partial refunds keep the old rounding rule, so I didn't touch it.",
        "Should I keep the old endpoint as a redirect for one release, or delete it now?",
      ].join("\n"),
    },
    { ...from("w1-p2", "test-fixer", 20), kind: "prompt", text: "Fix the flaky currency conversion test.", queued: false },
    { ...from("w1-p2", "test-fixer", 6), kind: "blocked" },
    { ...from("w1-p5", "db-migrator", 4), kind: "prompt", text: "Add an index on refunds.created_at and check the migration on a copy.", queued: false },
    { ...from("w2-p1", "planner", 50), kind: "prompt", text: "Plan the move of the job queue to the new cluster.", queued: false },
    {
      ...from("w2-p1", "planner", 41),
      kind: "reply",
      transcriptPath: "",
      text: "The plan is in docs/queue-move.md.\nBilling consumers move first; the email consumer drains before the switch.\nWho owns the 02:00 cron job?",
    },
    { ...from("w2-p1", "planner", 3), kind: "prompt", text: "The data team owns the cron job, go ahead.", queued: false },
    { ...from("w3-p1", "ui-polish", 95), kind: "prompt", text: "The dark theme buttons are hard to read. Fix the contrast.", queued: false },
    { ...from("w3-p1", "ui-polish", 80), kind: "reply", transcriptPath: "", text: "Fixed in https://github.com/example-org/web-app/pull/57. Buttons now pass AA contrast in both themes.\nCI is green." },
    { ...from("w4-p1", "editor", 70), kind: "prompt", text: "Update the install page for Node 22.", queued: false },
    { ...from("w4-p1", "editor", 62), kind: "reply", transcriptPath: "", text: "Opened https://github.com/example-org/docs-site/pull/42.\nThe install page and the quick start now say Node 22." },
  ]
}

async function writeConfig(dir: string): Promise<void> {
  const file = async (rel: string, text: string): Promise<void> => {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true })
    await writeFile(path.join(dir, rel), text, "utf8")
  }
  await file("commands/review-pr.md", "---\ndescription: Review a pull request and list what to fix\nargument-hint: <pr>\n---\n")
  await file("commands/changelog.md", "---\ndescription: Draft the changelog from merged PRs\n---\n")
  await file("skills/release-notes/SKILL.md", "---\nname: release-notes\ndescription: Write short release notes for this week\n---\n")
  await file("skills/flaky-tests/SKILL.md", "---\nname: flaky-tests\ndescription: Find and fix flaky tests\n---\n")
}

// An invented extension with one Today panel; its command only prints fixed items.
async function writeExtension(dir: string): Promise<string> {
  const folder = path.join(dir, "release-train")
  await mkdir(path.join(folder, "bin"), { recursive: true })
  const manifest = {
    api: 1,
    name: "release-train",
    version: "0.1.0",
    description: "This week's release train on Today. Promo example.",
    needs: { programs: ["node"] },
    commands: { train: ["node", "bin/train.mjs"] },
    contributes: { panels: [{ id: "train", title: "Release train", command: "train", refreshSeconds: 300 }] },
  }
  await writeFile(path.join(folder, "extension.json"), JSON.stringify(manifest, null, 2), "utf8")
  const items = {
    api: 1,
    items: [
      { title: "payments#128 Move refunds into their own service", link: "https://github.com/example-org/payments/pull/128", chips: [{ text: "CI passing", tone: "ok" }, { text: "Needs approval", tone: "warn" }] },
      { title: "web-app#57 Dark theme button contrast", link: "https://github.com/example-org/web-app/pull/57", chips: [{ text: "Ready to merge", tone: "ok" }] },
      { title: "payments#131 Fix the flaky currency test", link: "https://github.com/example-org/payments/pull/131", chips: [{ text: "CI running", tone: "info" }] },
      { title: "docs-site#42 Install page for Node 22", link: "https://github.com/example-org/docs-site/pull/42", chips: [{ text: "1 approval", tone: "ok" }, { text: "Thursday train", tone: "muted" }] },
    ],
  }
  await writeFile(path.join(folder, "bin", "train.mjs"), `process.stdout.write(${JSON.stringify(JSON.stringify(items))})\n`, "utf8")
  return folder
}

function fakeShellRuns() {
  const runs: any[] = []
  const OUTPUT: Record<string, string> = {
    "git log --oneline -5": "9c1e2f4 Move refunds into their own service\n4b7a0d2 Keep the old rounding for partial refunds\n1f3c9e8 Add refund service tests\n77ad0b1 Bump the API client\n0e52c3a Fix the currency test seed\n",
    "pnpm test": " ✓ src/refunds/service.test.ts (18)\n ✓ src/payments/controller.test.ts (24)\n\n Test Files  2 passed (2)\n      Tests  42 passed (42)\n   Duration  3.1s\n",
  }
  return {
    async start(request: { workspaceId: string; paneId: string | null; agentName: string | null; command: string; folder: string }) {
      const text = OUTPUT[request.command.trim()] ?? "done\n"
      const run = { id: randomBytes(8).toString("hex"), ...request, at: new Date().toISOString(), running: true, end: null, code: null, ms: null, tail: "", chars: 0, cut: 0, sentTo: [] as string[] }
      runs.push(run)
      setTimeout(() => Object.assign(run, { running: false, end: "exit", code: 0, ms: 610, tail: text, chars: text.length }), 600)
      return { ok: true, run }
    },
    stop: () => false,
    list: (workspaceId: string) => runs.filter((run) => run.workspaceId === workspaceId),
    get: (id: string) => runs.find((run) => run.id === id) ?? null,
    output: async (id: string) => runs.find((run) => run.id === id)?.tail ?? null,
    markSent: async (id: string, paneId: string) => void runs.find((run) => run.id === id)?.sentTo.push(paneId),
    killAll: () => undefined,
    idle: async () => undefined,
  }
}

async function run(): Promise<void> {
  const now = Date.now()
  await writeConfig(process.env.CLAUDE_CONFIG_DIR as string)
  await mkdir(home, { recursive: true })
  const data = path.join(work, "data")
  await mkdir(data, { recursive: true })
  const messages = seedMessages(now)
  await writeFile(path.join(data, "messages.jsonl"), messages.map((m) => `${JSON.stringify(m)}\n`).join(""), "utf8")
  await writeFile(path.join(data, "managed.json"), JSON.stringify(snapshot.agents.map((a) => a.paneId)), "utf8")

  const events = createMemoryEngineEvents()
  const reply = (paneId: string, text: string, activity: string): void => {
    const agent = snapshot.agents.find((a) => a.paneId === paneId)
    if (!agent) return
    agent.status = "idle"
    // Its sub-agents are done by now, so the reply is a full one, not an interim note.
    if (paneId === "w1-p1") for (const id of ["sub-1", "sub-2"]) subagents.stopped(paneId, id)
    events.push({ kind: "reply", paneId, replyId: randomUUID(), text, sessionId: agent.sessionId, activity })
    void poller.tick()
  }

  let created = 0
  const pendingTabs = new Map<string, { workspaceId: string; cwd: string }>()
  const engine = {
    async snapshot() {
      return structuredClone(snapshot)
    },
    async prompt(paneId: string, text: string) {
      const agent = snapshot.agents.find((a) => a.paneId === paneId)
      if (!agent) return { ok: false, error: "not_found", detail: "promo: no such agent" }
      agent.status = "working"
      const rule = REPLIES.find((r) => (r.paneId === null || r.paneId === paneId) && r.words.every((w) => text.toLowerCase().includes(w)))
      if (rule) setTimeout(() => reply(paneId, rule.text, rule.steps), rule.delayMs)
      return { ok: true }
    },
    async stopRun() {},
    // Job agents from "$invite": a new idle agent in the space folder.
    async createTab(workspaceId: string, cwd: string) {
      created += 1
      pendingTabs.set(`${workspaceId}-t-new${created}`, { workspaceId, cwd })
      return { ok: true, tabId: `${workspaceId}-t-new${created}`, paneId: `${workspaceId}-p-new${created}` }
    },
    async createWorkspace() { return { ok: false, detail: "promo: not here" } },
    async startAgent(name: string, kind: string, paneId: string) {
      const tabId = paneId.replace("-p-new", "-t-new")
      const tab = pendingTabs.get(tabId)
      if (!tab) return { ok: false, detail: "promo: no such pane" }
      pendingTabs.delete(tabId)
      // Its own worktree folder, as a real start would make.
      const cwd = `${tab.cwd.replaceAll("\\", "/")}/.claude/worktrees/${name}`
      await mkdir(cwd, { recursive: true })
      snapshot.agents.push({ paneId, tabId, workspaceId: tab.workspaceId, name, agentType: kind, status: "idle", sessionId: null, cwd })
      return { ok: true }
    },
    async closeTab() { return { ok: false, error: "failed", detail: "promo: not here" } },
    async renameWorkspace() { return { ok: false, error: "failed", detail: "promo: not here" } },
    async renameTab() { return { ok: false, error: "failed", detail: "promo: not here" } },
    async closeWorkspace() { return { ok: false, error: "failed", detail: "promo: not here" } },
  }

  const requests = createPermissionRequests({ timeoutMs: 24 * 60 * MINUTE_MS })
  void requests.ask("w1-p2", { toolName: "Bash", description: "pnpm vitest run src/currency --retry 3" }).then((answer: { allow: boolean }) => {
    const agent = snapshot.agents.find((a) => a.paneId === "w1-p2")
    if (!agent || !answer.allow) return
    agent.status = "working"
    setTimeout(() => reply("w1-p2", REPLIES[1].text, "test-fixer"), REPLIES[1].delayMs)
  })

  const subagents = createSubagentTracker()
  // Leads and their sub-agents, named by what each one does.
  subagents.started("w1-p1", "s-1", "sub-1", "Find every refund call", now)
  subagents.started("w1-p1", "s-1", "sub-2", "Check the API docs", now)
  subagents.started("w1-p5", "s-5", "sub-3", "Test the migration on a copy", now)
  subagents.started("w1-p5", "s-5", "sub-4", "Find slow refund queries", now)
  subagents.started("w1-p5", "s-5", "sub-5", "Write the rollback", now)
  // Model and effort per agent, as chosen at start; leads hand work to sub-agents.
  const agentSettings = createMemoryAgentSettings()
  const MODELS: Record<string, [string, string]> = { "w1-p1": ["claude-opus-5-5", "high"], "w1-p2": ["claude-sonnet-5-5", "medium"], "w1-p5": ["claude-opus-5-5", "xhigh"], "w3-p2": ["claude-sonnet-5-5", "high"] }
  for (const agent of snapshot.agents) {
    const [model, effort] = MODELS[agent.paneId] ?? ["claude-sonnet-5-5", "medium"]
    await agentSettings.started(agent, model, agent.paneId === "w1-p1" || agent.paneId === "w1-p5", effort)
  }

  const usage = createUsageTracker()
  const resetsAt = (hours: number): number => Math.round(now / 1000 + hours * 3600)
  const limits = { fiveHour: { usedPercentage: 42, resetsAt: resetsAt(2.2) }, sevenDay: { usedPercentage: 58, resetsAt: resetsAt(70) } }
  for (const [paneId, ws, name, sid, pct] of [["w1-p1", "w1", "api-refactor", "s-1", 34], ["w1-p2", "w1", "test-fixer", "s-2", 52], ["w1-p5", "w1", "db-migrator", "s-5", 61], ["w3-p2", "w3", "checkout", "s-8", 12]] as const) {
    usage.report({ paneId, workspaceId: ws, name, agentType: "claude" }, { paneId, sessionId: sid, modelId: MODELS[paneId][0], context: { size: 200_000, usedPercentage: pct, inputTokens: null, outputTokens: null, compactWindow: null }, limits, costUsd: null }, now - MINUTE_MS)
  }

  for (const agent of snapshot.agents) await mkdir(agent.cwd, { recursive: true })
  const store = await openStore(data)
  const spaceHomes = await openSpaceHomes(data)
  for (const [id, label] of [["w1", "payments"], ["w2", "infra"], ["w3", "web-app"], ["w4", "docs-site"]]) await spaceHomes.set({ id, label }, `${ROOT}/${label}`)
  await spaceHomes.setExtraRepos({ id: "w1", label: "payments" }, [`${ROOT}/payments-sdk`, `${ROOT}/ledger`])
  const profile = await openProfile(data, { readGitConfig: async () => null, userName: () => "Sam Rivera" })
  const poller = createPoller(engine, store)
  await poller.tick()
  setInterval(() => void poller.tick(), 250)

  const people = await openPeople(memoryPeopleFiles())
  await people.setEnabled(true)
  const space = (workspaceId: string, label: string, access: "read" | "edit") => ({ workspaceId, label, access })
  const rae = await people.add({ name: "Rae", role: "Reviewer, security and API design", avatar: "owl", spaces: [space("w1", "payments", "read"), space("w3", "web-app", "read")], mode: "ask" })
  await people.add({ name: "Kai", role: "Frontend, owns checkout", avatar: "fox", spaces: [space("w3", "web-app", "edit")], mode: "edits" })
  await people.add({ name: "Mo", role: "Migrations and database", avatar: "octopus", spaces: [space("w1", "payments", "edit")], mode: "ask" })
  await people.add({ name: "Lena", role: "Docs and release notes", avatar: "bunny", spaces: [space("w4", "docs-site", "edit")], mode: "auto" })
  await people.add({ name: "Theo", role: "Infra and CI", avatar: "penguin", spaces: [space("w2", "infra", "read")], mode: "ask" })
  if (rae.ok) {
    await people.setMemory(rae.person.id, [
      "# Rae",
      "",
      "- payments: tokens are checked in src/auth/tokens.ts; expired keys must fail closed.",
      "- Never log user ids or emails; use the request id.",
      "- The team prefers small PRs: one concern each.",
      "- web-app: API errors go through apiError(), not raw fetch errors.",
    ].join("\n"))
  }

  const extensions = await openExtensions({ dir: data })
  await extensions.setEnabled(true)
  const folder = await writeExtension(path.join(work, "Got6", "extensions"))
  // Installed on camera, through the confirm screen; the video types this folder as C:\Got6\extensions\release-train.
  void folder

  const repoOf = (cwd: string): string => cwd.slice(ROOT.length + 1).split("/")[0] ?? ""
  const agentFolders = {
    async refresh() {},
    get: (cwd: string) => ({ repo: repoOf(cwd), branch: `worktree-${path.posix.basename(cwd)}`, isWorktree: true }),
  }

  const sessionKey = randomBytes(16).toString("hex")
  const app = buildApp({
    engine,
    store,
    poller,
    spaceHomes,
    profile,
    sessionKey,
    hookToken: randomBytes(16).toString("hex"),
    webRoot: process.env.GOT6_DEMO_WEB ?? path.join(PROJECT_ROOT, "dist", "web"),
    subagents,
    agentSettings,
    usage,
    permissions: { endpoint: { find: () => null }, requests },
    replies: { events },
    activity: { read: async (_paneId: string, turnId: string) => activityPage(turnId, now - 40 * MINUTE_MS), lines: async (paneId: string) => screenLines(paneId) },
    people,
    extensions,
    agentFolders,
    shellRuns: fakeShellRuns(),
  })
  app.addHook("preValidation", async (request: { body?: unknown }) => {
    if (request.body !== undefined && request.body !== null) request.body = JSON.parse(unrewrite(JSON.stringify(request.body)))
  })
  app.addHook("onSend", async (_request: unknown, _reply: unknown, payload: unknown) => (typeof payload === "string" ? rewrite(payload) : payload))
  const address = await app.listen({ host: "127.0.0.1", port: 0 })
  console.log(`READY ${address}/?key=${sessionKey}`)
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack : String(error))
  process.exit(1)
})
