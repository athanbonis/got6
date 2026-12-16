import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { readBoundedFile } from "../../src/server/core/folders.js"
import { claudeFolderNow } from "../../src/server/cli/claudeFolderNow.js"
import { accountKindFacts, planAccounts } from "../../src/server/engine/adapters.js"
import { claudeConfigDir } from "../../src/server/engine/claude/claudeCommands.js"
import { setClaudeFolderSource } from "../../src/server/engine/claude/claudeFolderSource.js"
import { createPlanUsagePoller, type PlanUsageDeps } from "../../src/server/engine/planUsage.js"
import { addedPlanAccounts, readingsFrom } from "../../src/server/usage/accountUsage.js"
import { openAccountsStore } from "../../src/server/usage/accountsStore.js"
import { openLimitsFile } from "../../src/server/usage/limitsFile.js"
import { createUsageTracker } from "../../src/server/usage/usage.js"
import { makeTempDir, removeTempDir } from "./tempDir.js"

// An added Claude account is the default: the usual login's plan usage is still its own. Fake logins and a fake endpoint only.

const ID = "abc123def456"
const NOW = Date.parse("2026-12-16T12:00:00Z")
const HOUR = 3_600_000
const at = (hours: number): number => NOW + hours * HOUR
type Window = { percent: number; resetsAt: number } | null
let root: string
let data: string
// What the fake endpoint answers for each fake login.
let answers: Record<string, { fiveHour: Window; sevenDay: Window }>

async function login(folder: string, name: string, expiresAt = at(5)): Promise<void> {
  await mkdir(path.join(root, folder), { recursive: true })
  await writeFile(path.join(root, folder, ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: `fake-${name}`, expiresAt } }))
}

beforeEach(async () => {
  root = await makeTempDir("usual-login-")
  data = path.join(root, "data")
  await mkdir(data)
  await writeFile(path.join(data, "settings.json"), JSON.stringify({ multiAccounts: true }))
  await writeFile(path.join(data, "accounts.json"), JSON.stringify({ kinds: { claude: { accounts: [{ id: ID, label: "Work", folder: path.join(root, "work") }], defaultId: ID } } }))
  await login("usual", "usual")
  await login("work", "work")
  vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(root, "usual"))
  // As the server does: everything else follows the default account.
  setClaudeFolderSource(() => claudeFolderNow(data))
  answers = { usual: { fiveHour: { percent: 10, resetsAt: at(1) }, sevenDay: { percent: 20, resetsAt: at(48) } }, work: { fiveHour: { percent: 100, resetsAt: at(4) }, sevenDay: { percent: 60, resetsAt: at(90) } } }
})
afterEach(async () => {
  vi.unstubAllEnvs()
  setClaudeFolderSource(() => claudeConfigDir(process.env, root))
  await removeTempDir(root)
})

const wire = (w: Window): unknown => (w === null ? { utilization: 0, resets_at: null } : { utilization: w.percent, resets_at: new Date(w.resetsAt).toISOString() })

// One start of the server's usage part: the saved numbers, then one reading of each login.
async function readAll() {
  const file = openLimitsFile(data, accountKindFacts().map((facts) => facts.label))
  const usage = createUsageTracker({ saved: await file.load(), onLimits: file.save })
  const store = openAccountsStore({ dir: data, enabled: () => true, readings: (kind, list) => readingsFrom(usage.accounts(), "Claude", list), now: () => NOW })
  const accounts = [...planAccounts().filter((account) => account.kind === "claude"), ...addedPlanAccounts(store, accountKindFacts())]
  const fetch = (async (_url: unknown, init: RequestInit) => {
    const name = new Headers(init.headers).get("authorization")?.replace("Bearer fake-", "") ?? ""
    const answer = answers[name]
    return answer ? new Response(JSON.stringify({ five_hour: wire(answer.fiveHour), seven_day: wire(answer.sevenDay) })) : new Response("", { status: 401 })
  }) as typeof globalThis.fetch
  const deps: PlanUsageDeps = { fetch, env: process.env, homedir: root, platform: "linux", now: () => NOW, readFile: readBoundedFile }
  let left = accounts.length
  await new Promise<void>((resolve) => {
    const poller = createPlanUsagePoller({ accounts, deps, schedule: () => () => undefined, onUpdate: (update) => {
      usage.reportPlan(update)
      if (--left > 0) return
      poller.stop()
      resolve()
    } })
    poller.start()
  })
  await file.flushed()
  return { file, store, row: (owner: string) => usage.accounts().find((account) => account.owner === owner) }
}

const saveOld = (): Promise<void> => writeFile(path.join(data, "limits.json"), JSON.stringify({ accounts: [
  { agentType: "claude", owner: "Claude", fiveHour: answers.work!.fiveHour, sevenDay: answers.work!.sevenDay, at: NOW - HOUR },
  { agentType: "claude", owner: "Claude - Work", fiveHour: { percent: 90, resetsAt: at(4) }, sevenDay: null, at: NOW - HOUR },
] }))

test("an added account as the default gives two separate readings", async () => {
  const { row } = await readAll()
  expect(row("Claude")).toMatchObject({ ...answers.usual, problem: null })
  expect(row("Claude - Work")).toMatchObject({ ...answers.work, problem: null })
})

test("a full default moves a new agent to the free usual login", async () => {
  const { store } = await readAll()
  const run = store.folderFor({ kind: "claude", agent: { paneId: "p1", name: "new" }, space: { id: "s1", label: "S" }, lead: false, fresh: true })
  expect(run.folder).toBeNull()
  expect(run.note).toContain("Work hit its 5h limit")
})

test("numbers an older version saved for the usual login go away, though they reset later", async () => {
  await saveOld()
  const { file, row } = await readAll()
  expect(row("Claude")).toMatchObject(answers.usual!)
  // The next start keeps what this version saved.
  expect((await file.load()).find((saved) => saved.owner === "Claude")).toMatchObject(answers.usual!)
})

test("they go away with the usual login's 5-hour window unused", async () => {
  await saveOld()
  answers.usual = { fiveHour: null, sevenDay: { percent: 20, resetsAt: at(48) } }
  expect((await readAll()).row("Claude")).toMatchObject(answers.usual)
})

test("they go away with the usual login expired, which shows only its sign-in note", async () => {
  await saveOld()
  await login("usual", "usual", NOW - HOUR)
  const { row } = await readAll()
  expect(row("Claude")).toMatchObject({ fiveHour: null, sevenDay: null, problem: "Sign in to Claude Code" })
  expect(row("Claude - Work")).toMatchObject(answers.work!)
})

test("an older file keeps the added accounts' numbers", async () => {
  await saveOld()
  expect((await openLimitsFile(data, ["Claude"]).load()).map((saved) => saved.owner)).toEqual(["Claude - Work"])
})
