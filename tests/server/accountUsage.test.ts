import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { readBoundedFile } from "../../src/server/core/folders.js"
import { CLAUDE_PLAN_USAGE, CLAUDE_USAGE_URL } from "../../src/server/engine/claude/claudePlanUsage.js"
import { addedPlanAccounts, createAccountUsage, readingsFrom, sourceInFolder } from "../../src/server/usage/accountUsage.js"
import { openAccountsStore } from "../../src/server/usage/accountsStore.js"
import type { PlanUsageDeps, PlanUsageSource } from "../../src/server/engine/planUsage.js"
import type { AccountUsage } from "../../src/shared/types.js"

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-account-usage-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

test("each added account is read in its own folder, labelled with the kind; off gives none; the app's env is untouched", async () => {
  let on = true
  const seen: (string | undefined)[] = []
  const source: PlanUsageSource = { signInNote: "x", read: async (deps) => (seen.push(deps.env.CLAUDE_CONFIG_DIR), { status: "failed" }) }
  const store = openAccountsStore({ dir, enabled: () => on, newId: () => "acc0001" })
  await store.add("claude", "Work")
  const facts = [{ kind: "claude", label: "Claude Code", source, accountEnv: (folder: string) => ({ CLAUDE_CONFIG_DIR: folder }) }]
  const accounts = addedPlanAccounts(store, facts)
  expect(accounts.map((a) => a.accountLabel)).toEqual(["Claude Code - Work"])
  const env = { PATH: "p" }
  await accounts[0]!.source.read({ env } as unknown as PlanUsageDeps)
  expect(seen).toEqual([path.join(dir, "accounts", "claude", "acc0001")])
  expect(env).toEqual({ PATH: "p" })
  on = false
  expect(addedPlanAccounts(store, facts)).toEqual([])
  expect(sourceInFolder(source, {}).signInNote).toBe("x")
})

test("readings match the tracker's accounts by label; unknown ones are left out", () => {
  const usage = [{ owner: "Claude Code - Work", fiveHour: { percent: 100, resetsAt: 9 }, sevenDay: null, at: 1, problem: null }]
  expect(readingsFrom(usage, "Claude Code", [{ id: null, label: "Default" }, { id: "acc0001", label: "Work" }])).toEqual([{ id: "acc0001", windows: [{ percent: 100, resetsAt: 9 }, null] }])
})

// Every file and folder under root, with its bytes and times, to show nothing changed.
async function snapshot(root: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (folder: string): Promise<void> => {
    const info = await stat(folder)
    out.push(`${path.relative(root, folder) || "."}/ ${info.mtimeMs}`)
    for (const entry of (await readdir(folder, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(folder, entry.name)
      if (entry.isDirectory()) await walk(full)
      else {
        const file = await stat(full)
        out.push(`${path.relative(root, full)} ${file.size} ${file.mtimeMs} ${file.mode} ${await readFile(full, "base64")}`)
      }
    }
  }
  await walk(root)
  return out
}

const credentials = (accessToken: string, expiresAt: number): string => JSON.stringify({ claudeAiOauth: { accessToken, refreshToken: "refresh-secret", expiresAt, scopes: ["user:inference"] } })
const USAGE_BODY = JSON.stringify({ five_hour: { utilization: 40, resets_at: "2026-12-13T15:00:00Z" }, seven_day: { utilization: 12, resets_at: "2026-12-18T00:00:00Z" } })

test("an existing login folder: usage reads only its login file, and nothing in the folder is written, also with an expired or refused token", async () => {
  const own = await mkdtemp(path.join(os.tmpdir(), "got6-own-usage-"))
  try {
    const now = Date.parse("2026-12-13T12:00:00Z")
    const login = path.join(own, ".credentials.json")
    await writeFile(login, credentials("good-token", now + 3_600_000))
    await mkdir(path.join(own, "projects"))
    await writeFile(path.join(own, "projects", "chat.jsonl"), "{}")
    await writeFile(path.join(own, "settings.json"), "{}")
    const store = openAccountsStore({ dir, enabled: () => true, newId: () => "acc0001" })
    await store.addFolder("claude", "Side", own)
    await store.settled()
    const accounts = addedPlanAccounts(store, [{ kind: "claude", label: "Claude Code", source: CLAUDE_PLAN_USAGE, accountEnv: (folder: string) => ({ CLAUDE_CONFIG_DIR: folder }) }])
    expect(accounts.map((a) => a.accountLabel)).toEqual(["Claude Code - Side"])

    const reads: string[] = []
    const requests: { url: string; method: string | undefined }[] = []
    let status = 200
    const deps: PlanUsageDeps = {
      env: { PATH: "p" },
      homedir: path.join(dir, "home"),
      platform: "linux",
      now: () => now,
      readFile: (file, max) => (reads.push(file), readBoundedFile(file, max)),
      fetch: (async (url: string, init?: RequestInit) => (requests.push({ url: String(url), method: init?.method }), new Response(status === 200 ? USAGE_BODY : "no", { status }))) as typeof fetch,
    }
    const before = await snapshot(own)

    // A good token: read once, asked once, windows back.
    expect(await accounts[0]!.source.read(deps)).toMatchObject({ status: "ok", windows: { fiveHour: { percent: 40 }, sevenDay: { percent: 12 } } })
    // The provider refuses the token: signed out, never a refresh request, nothing saved back.
    status = 401
    expect(await accounts[0]!.source.read(deps)).toEqual({ status: "signedOut" })
    // The token has expired (a refresh token is there): signed out without asking anyone, and nothing is refreshed or saved.
    await writeFile(login, credentials("old-token", now - 1000))
    const expired = await snapshot(own)
    status = 200
    expect(await accounts[0]!.source.read(deps)).toEqual({ status: "signedOut" })
    expect(await snapshot(own)).toEqual(expired)

    // Through the poller too.
    await writeFile(login, credentials("good-token", now + 3_600_000))
    const polled = await snapshot(own)
    const updates: unknown[] = []
    const usage = createAccountUsage({ store, kinds: () => [{ kind: "claude", label: "Claude Code", source: CLAUDE_PLAN_USAGE, accountEnv: (folder: string) => ({ CLAUDE_CONFIG_DIR: folder }) }], deps, onUpdate: (u) => updates.push(u) })
    usage.sync()
    await vi.waitFor(() => expect(updates).toHaveLength(1))
    usage.stop()
    expect(updates[0]).toMatchObject({ accountLabel: "Claude Code - Side", kind: "claude", windows: { fiveHour: { percent: 40 } } })
    expect(await snapshot(own)).toEqual(polled)

    expect(new Set(reads)).toEqual(new Set([login]))
    expect(requests.every((r) => r.url === CLAUDE_USAGE_URL && r.method === "GET")).toBe(true)
    expect(requests).toHaveLength(3)
    // The first snapshot differs only by the login file this test rewrote.
    expect(before.filter((line) => !line.startsWith(".credentials.json") && !line.startsWith("./"))).toEqual(polled.filter((line) => !line.startsWith(".credentials.json") && !line.startsWith("./")))
  } finally {
    await rm(own, { recursive: true, force: true })
  }
})

test("an existing-folder account takes part in fallback like Got6's own", async () => {
  const own = await mkdtemp(path.join(os.tmpdir(), "got6-own-fallback-"))
  try {
    let usage: AccountUsage[] = []
    const store = openAccountsStore({ dir, enabled: () => true, newId: () => "acc0001", now: () => 1_000, readings: (_kind, list) => readingsFrom(usage, "Claude Code", list) })
    await store.addFolder("claude", "Side", own)
    const space = { id: "s1", label: "S" }
    // Default is full: a new session moves to the existing folder.
    usage = [{ owner: "Claude Code", fiveHour: { percent: 100, resetsAt: 9_000_000 }, sevenDay: null, at: 1, problem: null }]
    expect(store.folderFor({ kind: "claude", agent: { paneId: "p1", name: "a" }, space, lead: false, fresh: true }).folder).toBe(path.resolve(own))
    // The existing folder is full and chosen: a new session moves to Default.
    await store.setSpace(space, "claude", "acc0001")
    usage = [{ owner: "Claude Code - Side", fiveHour: { percent: 100, resetsAt: 9_000_000 }, sevenDay: null, at: 1, problem: null }]
    const moved = store.folderFor({ kind: "claude", agent: { paneId: "p1", name: "b" }, space, lead: false, fresh: true })
    expect(moved.folder).toBeNull()
    expect(moved.note).toBeDefined()
    await store.settled()
  } finally {
    await rm(own, { recursive: true, force: true })
  }
})

test("the plan-usage sources import no file-writing function", async () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../src/server")
  for (const name of ["usage/accountUsage.ts", "engine/planUsage.ts", "engine/claude/claudePlanUsage.ts"]) {
    const text = await readFile(path.join(root, name), "utf8")
    for (const match of text.matchAll(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["']/g)) {
      expect(match[1]).not.toMatch(/write|append|rename|unlink|rm\b|rmSync|mkdir|copy|cp\b|truncate|chmod|symlink|open\b|createWriteStream/i)
      expect(match[2]).not.toMatch(/^(node:)?fs/)
    }
    expect(text).not.toMatch(/\b(writeFile|writeFileSync|appendFile|rename|renameSync|unlink|rmSync|createWriteStream|writeAtomically)\s*\(/)
  }
})
