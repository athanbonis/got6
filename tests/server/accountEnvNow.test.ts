import { mkdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { defaultAccountEnvNow } from "../../src/server/cli/accountEnvNow.js"
import { readCodexSignedIn } from "../../src/server/engine/codex/codexPlanUsage.js"
import { isFile } from "../../src/server/settings/setupChecks.js"
import { makeTempDir, removeTempDir } from "./tempDir.js"

// A signed-in check follows the default account, as the lead and the agents without a choice do.

const ID = "abc123def456"
let root: string
let work: string
const data = (): string => path.join(root, "data")

beforeEach(async () => {
  root = await makeTempDir("default-env-")
  work = path.join(root, "work-codex")
  await mkdir(data(), { recursive: true })
})
afterEach(() => removeTempDir(root))

const write = async (on: boolean, defaultId: string | null): Promise<void> => {
  await writeFile(path.join(data(), "settings.json"), JSON.stringify({ multiAccounts: on }))
  await writeFile(path.join(data(), "accounts.json"), JSON.stringify({ kinds: { codex: { accounts: [{ id: ID, label: "Work", folder: work }], defaultId } } }))
}

test("the default Codex account's folder is the one asked; none, or the setting off, leaves the usual login", async () => {
  await write(true, ID)
  expect(defaultAccountEnvNow(data(), "codex")).toEqual({ CODEX_HOME: work })
  await write(true, null)
  expect(defaultAccountEnvNow(data(), "codex")).toEqual({})
  await write(false, ID)
  expect(defaultAccountEnvNow(data(), "codex")).toEqual({})
  expect(defaultAccountEnvNow(path.join(root, "missing"), "codex")).toEqual({})
  // A kind with no account support has nothing to add.
  await write(true, ID)
  expect(defaultAccountEnvNow(data(), "nothing")).toEqual({})
})

test("the check follows the default account: signed out usual login with a signed-in account is signed in, and the reverse is signed out", async () => {
  await write(true, ID)
  const usual = path.join(root, "usual")
  await mkdir(usual, { recursive: true })
  await mkdir(work, { recursive: true })
  const check = (): Promise<boolean | null> => readCodexSignedIn({ env: { CODEX_HOME: usual, ...defaultAccountEnvNow(data(), "codex") }, homedir: root, exists: isFile })
  expect(await check()).toBe(false)
  await writeFile(path.join(work, "auth.json"), "{}")
  expect(await check()).toBe(true)
  await rm(path.join(work, "auth.json"))
  await writeFile(path.join(usual, "auth.json"), "{}")
  expect(await check()).toBe(false)
  await write(true, null)
  expect(await check()).toBe(true)
})
