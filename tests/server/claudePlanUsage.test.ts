import path from "node:path"
import { afterEach, expect, test, vi } from "vitest"
import { CLAUDE_PLAN_USAGE, CLAUDE_USAGE_URL, claudeCredentialsPath, claudeSignedIn, parseClaudeLogin, parseClaudeUsage } from "../../src/server/engine/claude/claudePlanUsage.js"
import type { PlanUsageDeps } from "../../src/server/engine/planUsage.js"
import { createUsageTracker } from "../../src/server/usage/usage.js"

// Invented; the test fails if it ever shows up anywhere but the request header.
const TOKEN = "invented-token-0d9f7c2e"
const NOW = Date.parse("2026-11-26T12:00:00Z")
const HOME = path.join("/", "home", "someone")

const USAGE_JSON = JSON.stringify({
  five_hour: { utilization: 41.5, resets_at: "2026-11-26T15:00:00.412+00:00" },
  seven_day: { utilization: 63, resets_at: "2026-11-30T08:00:00+00:00" },
  seven_day_opus: null,
  extra_usage: { is_enabled: false },
})

function login(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ claudeAiOauth: { accessToken: TOKEN, refreshToken: "invented-refresh", expiresAt: NOW + 3_600_000, subscriptionType: "max", ...overrides } })
}

interface FakeOptions {
  file?: string | null
  respond?: () => Response | Promise<Response>
  platform?: NodeJS.Platform
  env?: Record<string, string | undefined>
}

function fakeDeps({ file = login(), respond = () => new Response(USAGE_JSON, { status: 200 }), platform = "win32", env = {} }: FakeOptions = {}) {
  const requests: { url: string; init: RequestInit | undefined }[] = []
  const reads: string[] = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    requests.push({ url: String(input), init })
    return respond()
  }
  const deps: PlanUsageDeps = {
    fetch,
    env,
    homedir: HOME,
    platform,
    now: () => NOW,
    readFile: async (file_, _max) => {
      reads.push(file_)
      return file
    },
  }
  return { deps, requests, reads }
}

afterEach(() => {
  vi.restoreAllMocks()
})

test("the login file is in the Claude config folder, or CLAUDE_CONFIG_DIR when set", () => {
  expect(claudeCredentialsPath({}, HOME)).toBe(path.join(HOME, ".claude", ".credentials.json"))
  expect(claudeCredentialsPath({ CLAUDE_CONFIG_DIR: path.join("/", "elsewhere") }, HOME)).toBe(path.join("/", "elsewhere", ".credentials.json"))
  expect(claudeCredentialsPath({ CLAUDE_CONFIG_DIR: "  " }, HOME)).toBe(path.join(HOME, ".claude", ".credentials.json"))
})

test("a login is usable only with a token that has not expired", () => {
  expect(parseClaudeLogin(login(), NOW)).toEqual({ token: TOKEN })
  expect(parseClaudeLogin(login({ expiresAt: undefined }), NOW)).toEqual({ token: TOKEN })
  expect(parseClaudeLogin(login({ expiresAt: NOW - 1 }), NOW)).toBe("signedOut")
  expect(parseClaudeLogin(login({ expiresAt: NOW + 30_000 }), NOW)).toBe("signedOut")
  expect(parseClaudeLogin(login({ accessToken: "" }), NOW)).toBe("signedOut")
  expect(parseClaudeLogin(JSON.stringify({ other: {} }), NOW)).toBe("signedOut")
  expect(parseClaudeLogin("{broken", NOW)).toBe("signedOut")
  expect(parseClaudeLogin(null, NOW)).toBe("signedOut")
})

test("usage parses into whole-second windows; an unused window or extra buckets are ignored", () => {
  expect(parseClaudeUsage(USAGE_JSON)).toEqual({
    fiveHour: { percent: 41.5, resetsAt: Date.parse("2026-11-26T15:00:00Z") },
    sevenDay: { percent: 63, resetsAt: Date.parse("2026-11-30T08:00:00Z") },
  })
  expect(parseClaudeUsage(JSON.stringify({ five_hour: { utilization: 0, resets_at: null }, seven_day: null }))).toEqual({ fiveHour: null, sevenDay: null })
  expect(parseClaudeUsage(JSON.stringify({ five_hour: { utilization: 130, resets_at: "2026-11-26T15:00:00Z" } }))?.fiveHour?.percent).toBe(100)
})

test("unexpected usage shapes read as nothing", () => {
  expect(parseClaudeUsage("not json")).toBeNull()
  expect(parseClaudeUsage("[]")).toBeNull()
  expect(parseClaudeUsage(JSON.stringify({ five_hour: { utilization: "41", resets_at: "2026-11-26T15:00:00Z" } }))).toBeNull()
  expect(parseClaudeUsage(JSON.stringify({ five_hour: { utilization: 41, resets_at: "soon" } }))).toBeNull()
  expect(parseClaudeUsage(JSON.stringify({ five_hour: { utilization: 41, resets_at: 5 } }))).toBeNull()
})

test("a good login asks the usage endpoint over TLS with the token only in the header, never following redirects", async () => {
  const { deps, requests, reads } = fakeDeps()
  const reading = await CLAUDE_PLAN_USAGE.read(deps)
  expect(reading).toEqual({ status: "ok", windows: parseClaudeUsage(USAGE_JSON) })
  expect(reads).toEqual([path.join(HOME, ".claude", ".credentials.json")])
  expect(requests).toHaveLength(1)
  const [{ url, init }] = requests
  expect(url).toBe(CLAUDE_USAGE_URL)
  expect(url.startsWith("https://")).toBe(true)
  expect(url).not.toContain(TOKEN)
  expect(init?.method).toBe("GET")
  expect(init?.redirect).toBe("error")
  expect(init?.body).toBeUndefined()
  expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`)
  expect(new Headers(init?.headers).get("anthropic-beta")).toBe("oauth-2025-04-20")
})

test("a missing or expired login, or a refused token, means sign in again, without asking the provider for a bad token", async () => {
  for (const file of [null, login({ expiresAt: NOW - 1 })]) {
    const { deps, requests } = fakeDeps({ file })
    expect(await CLAUDE_PLAN_USAGE.read(deps)).toEqual({ status: "signedOut" })
    expect(requests).toEqual([])
  }
  for (const status of [401, 403]) {
    const { deps } = fakeDeps({ respond: () => new Response("{}", { status }) })
    expect(await CLAUDE_PLAN_USAGE.read(deps)).toEqual({ status: "signedOut" })
  }
  expect(CLAUDE_PLAN_USAGE.signInNote).toBe("Sign in to Claude Code")
})

test("on macOS without the login file the source is unavailable rather than signed out", async () => {
  const { deps, requests } = fakeDeps({ file: null, platform: "darwin" })
  expect(await CLAUDE_PLAN_USAGE.read(deps)).toEqual({ status: "unavailable" })
  expect(requests).toEqual([])
})

test("network errors, server errors, rate limits and odd bodies fail quietly", async () => {
  const cases: (() => Response | Promise<Response>)[] = [
    () => Promise.reject(new Error(`connect failed with Bearer ${TOKEN}`)),
    () => new Response("oops", { status: 500 }),
    () => new Response("slow down", { status: 429 }),
    () => new Response("<html>", { status: 200 }),
    () => new Response("x".repeat(70_000), { status: 200 }),
  ]
  for (const respond of cases) {
    const { deps } = fakeDeps({ respond })
    expect(await CLAUDE_PLAN_USAGE.read(deps)).toEqual({ status: "failed" })
  }
})

test("the token never reaches a reading, the tracked state, or the console, whatever happens", async () => {
  const logged: unknown[] = []
  const methods: ("log" | "error" | "warn" | "info" | "debug")[] = ["log", "error", "warn", "info", "debug"]
  for (const method of methods) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void logged.push(args))
  }
  const tracker = createUsageTracker()
  const responses: (() => Response | Promise<Response>)[] = [
    () => new Response(USAGE_JSON, { status: 200 }),
    () => Promise.reject(new Error(`boom ${TOKEN}`)),
    () => new Response(JSON.stringify({ error: TOKEN }), { status: 401 }),
    () => new Response(JSON.stringify({ five_hour: { utilization: 1, resets_at: TOKEN } }), { status: 200 }),
  ]
  const seen: unknown[] = []
  for (const respond of responses) {
    const reading = await CLAUDE_PLAN_USAGE.read(fakeDeps({ respond }).deps)
    seen.push(reading)
    if (reading.status === "ok") tracker.reportPlan({ accountLabel: "Claude", kind: "claude", windows: reading.windows, at: NOW })
    if (reading.status === "signedOut") tracker.reportPlan({ accountLabel: "Claude", kind: "claude", problem: CLAUDE_PLAN_USAGE.signInNote, at: NOW })
  }
  const everything = JSON.stringify({ seen, accounts: tracker.accounts(), alerts: tracker.alerts(), logged })
  expect(everything).not.toContain(TOKEN)
  expect(everything).not.toContain("invented-refresh")
})

test("the setup check reads the login file only to tell signed in, signed out or unknown", async () => {
  const login = JSON.stringify({ claudeAiOauth: { accessToken: TOKEN, expiresAt: 1 } })
  expect(claudeSignedIn(login, {}, "win32")).toBe(true)
  expect(claudeSignedIn(JSON.stringify({ claudeAiOauth: { refreshToken: "invented-refresh" } }), {}, "linux")).toBe(true)
  expect(claudeSignedIn(JSON.stringify({}), {}, "linux")).toBe(false)
  expect(claudeSignedIn(null, {}, "win32")).toBe(false)
  expect(claudeSignedIn(null, {}, "darwin")).toBeNull()
  expect(claudeSignedIn("{nope", {}, "linux")).toBeNull()
  expect(claudeSignedIn(null, { ANTHROPIC_API_KEY: "invented" }, "linux")).toBe(true)
  const read: string[] = []
  const signedIn = await CLAUDE_PLAN_USAGE.signedIn?.({ env: {}, homedir: HOME, platform: "linux", readFile: async (file) => (read.push(file), login) })
  expect(signedIn).toBe(true)
  expect(read).toEqual([claudeCredentialsPath({}, HOME)])
})
