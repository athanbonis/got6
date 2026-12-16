import { chmod, mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { accountLoginRun, accountSignIn, accountStatusRun } from "../../src/server/engine/adapters.js"
import { makeTempDir, removeTempDir } from "./tempDir.js"

// claude only in its installer's folder (~/.local/bin), not on PATH: every start Got6 makes finds it.

let home: string
let bin: string

beforeEach(async () => {
  home = await makeTempDir("got6-launch-")
  bin = path.join(home, ".local", "bin")
  await mkdir(bin, { recursive: true })
  await writeFile(path.join(bin, "claude"), "#!/bin/sh\n")
  await chmod(path.join(bin, "claude"), 0o755)
  vi.stubEnv("HOME", home)
  vi.stubEnv("USERPROFILE", home)
  vi.stubEnv("PATH", path.join(home, "nothing"))
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await removeTempDir(home)
})

test.skipIf(process.platform === "win32")("the status check, the browser sign-in and the sign-in window use the file in the installer's folder", () => {
  const file = path.join(bin, "claude")
  expect(accountStatusRun("claude", null)).toMatchObject({ command: file, args: ["auth", "status", "--json"] })
  expect(accountLoginRun("claude", path.join(home, ".claude-x"))).toMatchObject({ command: file, args: ["auth", "login"] })
  const window = accountSignIn("claude", path.join(home, ".claude-x"))
  expect(window?.command).toBe("claude")
  expect(window?.env.PATH?.split(path.delimiter)[0]).toBe(bin)
})
