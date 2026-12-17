import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll } from "vitest"
import { forgetClaudeFound } from "../src/server/engine/claude/claudeLaunch.js"
import { removeMadeTempDirs } from "./server/tempDir.js"

// Claude counts as installed only when a program is found, so a test must not depend on this machine having one.
// Every test file gets a harmless stand-in on PATH (it only exits; no real claude is ever started). A test that
// wants Claude missing passes its own env and never reads this PATH.
const folder = mkdtempSync(path.join(os.tmpdir(), "got6-claude-stub-"))
const name = process.platform === "win32" ? "claude.exe" : "claude"
writeFileSync(path.join(folder, name), process.platform === "win32" ? "" : "#!/bin/sh\nexit 1\n")
if (process.platform !== "win32") chmodSync(path.join(folder, name), 0o755)
const key = Object.keys(process.env).find((k) => k.toLowerCase() === "path") ?? "PATH"
process.env[key] = `${folder}${path.delimiter}${process.env[key] ?? ""}`
forgetClaudeFound()

// Registered before the file's own hooks, so it runs after them: their stores and processes are closed by then.
afterAll(async () => {
  rmSync(folder, { recursive: true, force: true })
  await removeMadeTempDirs()
})
