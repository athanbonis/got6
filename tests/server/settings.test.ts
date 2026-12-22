import { readFile, rm } from "node:fs/promises"
import path from "node:path"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { managedSettingsPath, parseClaudeSettings, readClaudeSources, type ClaudeSources } from "../../src/server/engine/claude/claudeSettingsRead.js"
import { createSettingsService, type SettingsService } from "../../src/server/settings/settingsService.js"
import { registerSettingsRoutes } from "../../src/server/settings/settingsRoutes.js"
import { createMemorySettingsStore, openSettingsStore, parseStoredSettings } from "../../src/server/settings/settingsStore.js"
import { CLAUDE_HEADLESS, parseClaudePermission } from "../../src/server/engine/claude/claudeHeadless.js"
import { createPermissionHost } from "../../src/server/permissions/permissionHost.js"
import { createPermissionRequests } from "../../src/server/permissions/permissions.js"
import { autoHandoverPercent } from "../../src/server/handover/autoHandover.js"
import { tempDir } from "./tempDir.js"

let dir: string
beforeEach(async () => {
  dir = await tempDir("got6-settings-")
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const NONE: ClaudeSources = { user: {}, policy: {} }

test("the store keeps changed values on disk and drops bad ones when loading", async () => {
  const store = await openSettingsStore(dir)
  expect(store.get("helperCap")).toBeUndefined()
  await store.set("helperCap", 5)
  await store.set("autocomplete", true)
  const again = await openSettingsStore(dir)
  expect(again.get("helperCap")).toBe(5)
  expect(again.get("autocomplete")).toBe(true)
  expect(JSON.parse(await readFile(path.join(dir, "settings.json"), "utf8"))).toEqual({ helperCap: 5, autocomplete: true })
  expect(parseStoredSettings(JSON.stringify({ helperCap: 99, theme: "dark", nope: 1, autocomplete: "yes" }))).toEqual({ theme: "dark" })
  // An old file with the removed Live background keys loads quietly; they are dropped.
  // The retired away-time setting is dropped quietly.
  expect(parseStoredSettings(JSON.stringify({ awayMinutes: "60", theme: "dark" }))).toEqual({ theme: "dark" })
  expect(parseStoredSettings(JSON.stringify({ liveBackground: true, liveOnBattery: false, theme: "dark" }))).toEqual({ theme: "dark" })
  // The phase 1 "Speak the lead's replies" switch is gone: a saved value is skipped.
  expect(parseStoredSettings(JSON.stringify({ speakOn: true, speakEngine: "kokoro" }))).toEqual({ speakEngine: "kokoro" })
  expect(parseStoredSettings("not json")).toEqual({})
})

test("an old stored whereWeStand is ignored without error", () => {
  expect(parseStoredSettings(JSON.stringify({ whereWeStand: true, helperCap: 5 }))).toEqual({ helperCap: 5 })
})

test("the reader maps only what corresponds and ignores bad values and missing files", () => {
  const text = JSON.stringify({ env: { CLAUDE_CODE_SUBAGENT_MODEL: "opus", CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: "6", CLAUDE_CODE_PROMPT_CACHE_TTL: "5m", OTHER: "x" }, permissions: { defaultMode: "default" }, model: "opus" })
  expect(parseClaudeSettings(text)).toEqual({ subagentModel: "opus", helperCap: 6, cacheTtl: "5m" })
  expect(parseClaudeSettings(JSON.stringify({ env: { CLAUDE_CODE_SUBAGENT_MODEL: "gpt", CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: "500" }, permissions: { defaultMode: "plan" } }))).toEqual({})
  // The owner's general default mode never decides the lead's mode.
  expect(parseClaudeSettings(JSON.stringify({ permissions: { defaultMode: "auto" } }))).toEqual({})
  expect(parseClaudeSettings(null)).toEqual({})
  expect(parseClaudeSettings("[1]")).toEqual({})
})

test("user and policy files come from the platform's paths, through the injected reader", () => {
  const asked: string[] = []
  const files: Record<string, string> = { [path.join("/home/ann", ".claude", "settings.json")]: JSON.stringify({ env: { CLAUDE_CODE_PROMPT_CACHE_TTL: "5m" } }), [managedSettingsPath("linux")]: JSON.stringify({ env: { CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: "2" } }) }
  const sources = readClaudeSources({ readText: (file) => (asked.push(file), files[file] ?? null), folder: path.join("/home/ann", ".claude"), platform: "linux" })
  expect(sources).toEqual({ user: { cacheTtl: "5m" }, policy: { helperCap: 2 } })
  expect(asked).toContain("/etc/claude-code/managed-settings.json")
  expect(managedSettingsPath("win32")).toBe("C:\\Program Files\\ClaudeCode\\managed-settings.json")
  expect(managedSettingsPath("darwin")).toBe("/Library/Application Support/ClaudeCode/managed-settings.json")
  expect(readClaudeSources({ readText: () => { throw new Error("denied") }, folder: "/h/.claude", platform: "linux" })).toEqual(NONE)
})

function service(sources: ClaudeSources = NONE): { service: SettingsService; lines: string[] } {
  const lines: string[] = []
  return { service: createSettingsService({ store: createMemorySettingsStore(), sources: () => sources, log: (text) => lines.push(text) }), lines }
}

test("defaults first; a change shows at once with an Activity line; policy beats the owner's Claude settings beat Got6's", async () => {
  const { service: settings, lines } = service()
  const cap = () => settings.view().settings.find((one) => one.id === "helperCap")
  expect(cap()).toEqual({ id: "helperCap", value: 3, source: "got6", locked: false, lockedWhy: null })
  expect(settings.view().tokensToday).toBeNull()
  expect(await settings.change("helperCap", 4)).toEqual({ ok: true })
  expect(cap()?.value).toBe(4)
  expect(lines).toEqual(["Settings: helper cap 3 → 4"])
  await settings.change("helperCap", 4)
  await settings.change("autoHandover", false)
  expect(lines).toEqual(["Settings: helper cap 3 → 4", "Settings: auto handover on → off"])

  const claude = service({ user: { helperCap: 8 }, policy: {} }).service
  expect(claude.view().settings.find((one) => one.id === "helperCap")).toMatchObject({ value: 8, source: "claude", locked: true, lockedWhy: "Set in your Claude settings. Change it there." })
  expect(await claude.change("helperCap", 4)).toEqual({ ok: false, error: "locked" })
  const policy = service({ user: { helperCap: 8 }, policy: { helperCap: 2 } })
  expect(policy.service.view().settings.find((one) => one.id === "helperCap")).toMatchObject({ value: 2, source: "policy", locked: true })
  expect(policy.service.view().settings.find((one) => one.id === "helperCap")?.lockedWhy).toEqual(expect.any(String))
  expect(await policy.service.change("helperCap", 5)).toEqual({ ok: false, error: "locked" })
  expect(policy.lines).toEqual([])
  expect(policy.service.tokenSettings()).toEqual({ subagentModel: "sonnet", helperCap: 2, cacheTtl: "1h", contextTokens: 200_000, leadTrimmed: true, leadConnectors: true, agentArtifacts: true })
})

async function build(settings: SettingsService): Promise<FastifyInstance> {
  const app = Fastify()
  registerSettingsRoutes(app, settings)
  await app.ready()
  return app
}

test("GET shows the view; PUT checks the value, saves and answers the new view; locked is 403; the lead may not change", async () => {
  const policy = service({ user: {}, policy: { cacheTtl: "5m" } }).service
  const app = await build(policy)
  try {
    expect((await app.inject({ method: "GET", url: "/api/settings" })).json().settings).toHaveLength(38)
    const put = (payload: unknown, headers: Record<string, string> = {}) => app.inject({ method: "PUT", url: "/api/settings", payload: payload as object, headers })
    const done = await put({ id: "helperCap", value: 6 })
    expect(done.statusCode).toBe(200)
    expect(done.json().settings.find((one: { id: string }) => one.id === "helperCap").value).toBe(6)
    expect((await put({ id: "helperCap", value: 99 })).statusCode).toBe(400)
    expect((await put({ id: "nope", value: 1 })).statusCode).toBe(400)
    expect((await put({ id: "theme", value: true })).statusCode).toBe(400)
    expect((await put({ id: "cacheTtl", value: "1h" })).statusCode).toBe(403)
    expect((await put({ id: "helperCap", value: 7 }, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
    expect(policy.value("helperCap")).toBe(6)
  } finally {
    await app.close()
  }
})

test("the handover mark follows the setting", () => {
  expect(autoHandoverPercent(1_000_000, false, 100_000)).toBe(10)
  // The lead: 60% (the default mark) of 100k on a 1M window.
  expect(autoHandoverPercent(1_000_000, true, 100_000)).toBeCloseTo(6)
})

test("the Claude adapter names the files a Write or Edit call writes, and no other call", () => {
  expect(parseClaudePermission({ tool_name: "Write", input: { file_path: "/a/b.md", content: "x" } })?.writes).toEqual(["/a/b.md"])
  expect(parseClaudePermission({ tool_name: "Edit", input: { file_path: "/a/b.md", old_string: "x", new_string: "y" } })?.writes).toEqual(["/a/b.md"])
  expect(parseClaudePermission({ tool_name: "Bash", input: { command: "echo hi > /a/b.md", file_path: "/a/b.md" } })?.writes).toBeUndefined()
  expect(parseClaudePermission({ tool_name: "Write", input: { content: "x" } })?.writes).toBeUndefined()
})

test("the host allows a request unasked when the rule says so, and logs it as allowed; the rest still asks", async () => {
  const requests = createPermissionRequests()
  const answered: { allowed: boolean; reason: string }[] = []
  const host = createPermissionHost({
    requests,
    dir,
    url: () => "http://127.0.0.1:1/x",
    files: { write: () => undefined, remove: () => undefined, clear: () => undefined },
    newToken: () => "token-1",
    answered: (_pane, _ask, outcome) => answered.push({ allowed: outcome.allow, reason: outcome.reason }),
    autoAllow: async (_pane, ask) => (ask.writes?.[0] === "/notes/a.md" ? "notes" : null),
  })
  const permissions = CLAUDE_HEADLESS.permissions
  if (!permissions) throw new Error("no permissions")
  const channel = host.open("p1", permissions, () => undefined)
  const call = host.find(channel?.token ?? "")
  if (!call) throw new Error("no call")
  expect(JSON.parse(await call({ tool_name: "Write", input: { file_path: "/notes/a.md", content: "x" } }))).toEqual({ behavior: "allow" })
  expect(answered).toEqual([{ allowed: true, reason: "notes" }])
  expect(requests.pending()).toHaveLength(0)
  const asked = call({ tool_name: "Write", input: { file_path: "/other/a.md", content: "x" } })
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect(requests.pending()).toHaveLength(1)
  const first = requests.pending()[0]
  if (first) requests.answer(first.id, "deny")
  expect(JSON.parse(await asked).behavior).toBe("deny")
})

test("lead notes: on by default; an explicitly saved off is kept", async () => {
  const { SETTING_DEFAULTS } = await import("../../src/shared/got6Settings.js")
  expect(SETTING_DEFAULTS.leadNotesWithoutAsking).toBe(true)
  const store = await openSettingsStore(dir)
  await store.set("leadNotesWithoutAsking", false)
  expect((await openSettingsStore(dir)).get("leadNotesWithoutAsking")).toBe(false)
})

test("lead mode: Straight shooter when never picked; a saved Default is kept", async () => {
  const fresh = createSettingsService({ store: await openSettingsStore(dir), sources: () => NONE })
  expect(fresh.value("leadMode")).toBe("straight")
  await fresh.change("leadMode", "default")
  const reopened = createSettingsService({ store: await openSettingsStore(dir), sources: () => NONE })
  expect(reopened.value("leadMode")).toBe("default")
})

test("sleep when idle: on by default, 60 minutes (the 1h cache), minutes within 1 to 240", async () => {
  const { SETTING_DEFAULTS, checkSettingValue } = await import("../../src/shared/got6Settings.js")
  expect(SETTING_DEFAULTS.hibernate).toBe(true)
  expect(SETTING_DEFAULTS.hibernateMinutes).toBe(60)
  expect(checkSettingValue("hibernateMinutes", 0)).toBeNull()
  expect(checkSettingValue("hibernateMinutes", 241)).toBeNull()
  expect(checkSettingValue("hibernateMinutes", 30)).toBe(30)
  expect(checkSettingValue("hibernate", false)).toBe(false)
})

test("agents the lead may start: 6 by default, within 1 to 12", async () => {
  const { LEAD_BUSY_SECONDS_DEFAULT, SETTING_DEFAULTS, checkSettingValue } = await import("../../src/shared/got6Settings.js")
  const { LEAD_AGENT_CAP_DEFAULT } = await import("../../src/server/lead/leadAgents.js")
  expect(SETTING_DEFAULTS.leadMaxAgents).toBe(LEAD_AGENT_CAP_DEFAULT)
  expect(checkSettingValue("leadMaxAgents", 0)).toBeNull()
  expect(checkSettingValue("leadMaxAgents", 13)).toBeNull()
  expect(checkSettingValue("leadMaxAgents", 1)).toBe(1)
  expect(checkSettingValue("leadMaxAgents", 12)).toBe(12)
  expect(SETTING_DEFAULTS.leadChoresOff).toBe(true)
  expect(SETTING_DEFAULTS.leadBusySeconds).toBe(LEAD_BUSY_SECONDS_DEFAULT)
  expect(LEAD_BUSY_SECONDS_DEFAULT).toBe(30)
  for (const ok of [15, 30, 45, 90]) expect(checkSettingValue("leadBusySeconds", ok)).toBe(ok)
  for (const bad of [0, 14, 91, 30.5, "30"]) expect(checkSettingValue("leadBusySeconds", bad)).toBeNull()
})

test("heavy command queue: off by default, slots 0 (automatic) to 64", async () => {
  const { SETTING_DEFAULTS, checkSettingValue } = await import("../../src/shared/got6Settings.js")
  expect(SETTING_DEFAULTS.commandQueue).toBe(false)
  expect(SETTING_DEFAULTS.commandQueueSlots).toBe(0)
  expect(checkSettingValue("commandQueueSlots", 0)).toBe(0)
  expect(checkSettingValue("commandQueueSlots", 4)).toBe(4)
  expect(checkSettingValue("commandQueueSlots", 65)).toBeNull()
  expect(checkSettingValue("commandQueueSlots", -1)).toBeNull()
  expect(checkSettingValue("commandQueue", true)).toBe(true)
})
