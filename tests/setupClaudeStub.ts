import path from "node:path"
import { afterAll } from "vitest"
import { forgetClaudeFound } from "../src/server/engine/claude/claudeLaunch.js"
import { removeMadeTempDirs } from "./server/tempDir.js"
import { CLAUDE_STUB_ENV } from "./tempGuard.js"

// Every test file gets the run's harmless Claude stand-in first on PATH (made by tests/tempGuard.ts, which also
// removes it). A test that wants Claude missing passes its own env and never reads this PATH.
const folder = process.env[CLAUDE_STUB_ENV]
if (!folder) throw new Error(`${CLAUDE_STUB_ENV} is not set: run the tests through vitest.config.ts`)
const key = Object.keys(process.env).find((k) => k.toLowerCase() === "path") ?? "PATH"
process.env[key] = `${folder}${path.delimiter}${process.env[key] ?? ""}`
forgetClaudeFound()

// Registered before the file's own hooks, so it runs after them: their stores and processes are closed by then.
afterAll(async () => {
  await removeMadeTempDirs()
})
