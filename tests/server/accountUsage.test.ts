import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { addedPlanAccounts, readingsFrom, sourceInFolder } from "../../src/server/usage/accountUsage.js"
import { openAccountsStore } from "../../src/server/usage/accountsStore.js"
import type { PlanUsageDeps, PlanUsageSource } from "../../src/server/engine/planUsage.js"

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

test("an account in the owner's own folder is never read: Got6 does not open files inside it", async () => {
  const own = await mkdtemp(path.join(os.tmpdir(), "got6-own-usage-"))
  try {
    const source: PlanUsageSource = { signInNote: "x", read: async () => ({ status: "failed" }) }
    let n = 0
    const store = openAccountsStore({ dir, enabled: () => true, newId: () => `acc000${++n}` })
    await store.add("claude", "Work")
    await store.addFolder("claude", "Side", own)
    const accounts = addedPlanAccounts(store, [{ kind: "claude", label: "Claude Code", source, accountEnv: (folder: string) => ({ CLAUDE_CONFIG_DIR: folder }) }])
    expect(accounts.map((a) => a.accountLabel)).toEqual(["Claude Code - Work"])
    await store.settled()
  } finally {
    await rm(own, { recursive: true, force: true })
  }
})
