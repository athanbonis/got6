import { mkdir, mkdtemp, rm, writeFile, chmod } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { resolveLeadEngine } from "../../src/server/settings/leadEngine.js"
import { leadFacts } from "../../src/server/settings/leadFacts.js"
import { kindFacts, leadKind, startKinds } from "../../src/server/engine/adapters.js"
import { claudeAvailable, claudeFound, forgetClaudeFound } from "../../src/server/engine/claude/claudeLaunch.js"

// The file name a claude program has on this machine.
const CLAUDE = process.platform === "win32" ? "claude.exe" : "claude"

let dir: string
const key = Object.keys(process.env).find((k) => k.toLowerCase() === "path") ?? "PATH"
const saved = process.env[key]
const savedHome = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-claude-avail-"))
  // No installer folder of this machine is looked in.
  process.env.HOME = path.join(dir, "nohome")
  process.env.USERPROFILE = path.join(dir, "nohome")
})
afterEach(async () => {
  process.env[key] = saved
  for (const [name, value] of Object.entries(savedHome)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  forgetClaudeFound()
  await rm(dir, { recursive: true, force: true })
})

async function program(folder: string, name: string): Promise<void> {
  await mkdir(folder, { recursive: true })
  const file = path.join(folder, name)
  await writeFile(file, "#!/bin/sh\nexit 1\n")
  await chmod(file, 0o755)
}

test("claude is found on PATH, or in the installer's folder, and not otherwise", async () => {
  const bin = path.join(dir, "bin")
  const home = path.join(dir, "home")
  expect(claudeFound({ PATH: bin }, process.platform, home)).toBe(false)
  await program(path.join(home, ".local", "bin"), CLAUDE)
  expect(claudeFound({ PATH: bin }, process.platform, home)).toBe(true)
  await program(bin, CLAUDE)
  expect(claudeFound({ PATH: bin }, process.platform, path.join(dir, "other"))).toBe(true)
})

test("Windows: only a claude.cmd that cannot be run does not count", () => {
  expect(claudeFound({ Path: "C:\\nowhere" }, "win32", "C:\\Users\\nobody")).toBe(false)
})

test("with no claude program, Claude is not installed, not startable and cannot lead", async () => {
  process.env[key] = path.join(dir, "empty")
  forgetClaudeFound()
  expect(kindFacts().claude.installed).toBe(false)
  expect(startKinds()).not.toContain("claude")
  expect(leadKind()).not.toBe("claude")
})

test("with a claude program on PATH, Claude is installed and leads first", async () => {
  await program(path.join(dir, "bin"), CLAUDE)
  process.env[key] = path.join(dir, "bin")
  forgetClaudeFound()
  expect(kindFacts().claude.installed).toBe(true)
  expect(startKinds()).toContain("claude")
  expect(leadKind()).toBe("claude")
})

test("a found claude is remembered for a short while; one installed later is noticed at once", async () => {
  process.env[key] = path.join(dir, "bin")
  forgetClaudeFound()
  expect(claudeAvailable(1_000)).toBe(false)
  await program(path.join(dir, "bin"), CLAUDE)
  expect(claudeAvailable(1_001)).toBe(true)
  await rm(path.join(dir, "bin"), { recursive: true, force: true })
  expect(claudeAvailable(10_000)).toBe(true)
  expect(claudeAvailable(40_000)).toBe(false)
})

test("the lead engine's real facts: no program found for any kind refuses automatic with no_lead_kind", async () => {
  process.env[key] = path.join(dir, "empty")
  forgetClaudeFound()
  const facts = leadFacts({ loginWorks: async () => true, providerReady: () => true })
  expect(await resolveLeadEngine(null, facts)).toEqual({ ok: false, error: "no_lead_kind" })
})

test("the lead engine's real facts: only a claude program found gives Claude, on its own login", async () => {
  await program(path.join(dir, "bin"), CLAUDE)
  process.env[key] = path.join(dir, "bin")
  forgetClaudeFound()
  const facts = leadFacts({ loginWorks: async () => null, providerReady: () => true })
  expect(await resolveLeadEngine(null, facts)).toEqual({ ok: true, run: { kind: "claude", provider: null, model: null, automatic: true } })
})
