import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"

// Every test run gets its own temp folder: TMPDIR, TMP and TEMP point into it before the workers start, so each
// worker, the processes tests start and the code under test make their temp folders there. At the end, anything
// still in it is a leak: it is listed by name and by the test files that use that name, the run fails, and the
// folder is removed either way. Other runs at the same time have their own folder, so they never count.

const KEYS = ["TMPDIR", "TMP", "TEMP"] as const

// Claude counts as installed only when a program is found, so a test must not depend on this machine having one.
// One harmless stand-in per run (it only exits; no real claude is ever started); tests/setupClaudeStub.ts puts it
// on each file's PATH. It is made and removed here, not per file: a file whose tests are all skipped runs no afterAll.
export const CLAUDE_STUB_ENV = "GOT6_TEST_CLAUDE_STUB"
const STUB_NAME = "claude-stub"

let runDir = ""
const saved = new Map<string, string | undefined>()

// A run folder a day old is from a run that was killed before its teardown.
const STALE_MS = 24 * 60 * 60 * 1000

export function setup(): void {
  sweepStale(os.tmpdir())
  runDir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "got6-test-run-")))
  for (const key of KEYS) {
    saved.set(key, process.env[key])
    process.env[key] = runDir
  }
  const stub = path.join(runDir, STUB_NAME)
  mkdirSync(stub)
  const name = process.platform === "win32" ? "claude.exe" : "claude"
  writeFileSync(path.join(stub, name), process.platform === "win32" ? "" : "#!/bin/sh\nexit 1\n")
  if (process.platform !== "win32") chmodSync(path.join(stub, name), 0o755)
  saved.set(CLAUDE_STUB_ENV, process.env[CLAUDE_STUB_ENV])
  process.env[CLAUDE_STUB_ENV] = stub
}

export function teardown(): void {
  for (const key of [...KEYS, CLAUDE_STUB_ENV]) {
    const value = saved.get(key)
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  const left = leftovers(runDir).filter((name) => name !== STUB_NAME)
  rmSync(runDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  if (left.length === 0) return
  throw new Error(`Tests left ${left.length} temp entr${left.length === 1 ? "y" : "ies"} behind (each test must remove what it makes):\n${leftoverReport(left, testSources())}`)
}

function sweepStale(tmp: string): void {
  for (const name of leftovers(tmp)) {
    if (!name.startsWith("got6-test-run-")) continue
    const full = path.join(tmp, name)
    try {
      if (Date.now() - statSync(full).mtimeMs > STALE_MS) rmSync(full, { recursive: true, force: true })
    } catch {
      // gone already, or not ours to remove
    }
  }
}

function leftovers(dir: string): string[] {
  try {
    return readdirSync(dir).sort()
  } catch {
    return []
  }
}

// A temp name's prefix: mkdtemp adds 6 characters, the Claude stub and others add a counter or pid.
export function namePrefix(name: string): string {
  return name.replace(/[A-Za-z0-9]{6}$/, "").replace(/-?\d+$/, "")
}

export function leftoverReport(names: readonly string[], sources: ReadonlyMap<string, string>): string {
  const byPrefix = new Map<string, number>()
  for (const name of names) byPrefix.set(namePrefix(name), (byPrefix.get(namePrefix(name)) ?? 0) + 1)
  return [...byPrefix]
    .map(([prefix, count]) => {
      const files = prefix.length < 4 ? [] : [...sources].filter(([, text]) => text.includes(`"${prefix}`)).map(([file]) => file)
      return `- ${prefix}* (${count})${files.length === 0 ? "" : `: ${files.join(", ")}`}`
    })
    .join("\n")
}

// The test and server sources, to name the files that use a leftover's prefix.
function testSources(): Map<string, string> {
  const repo = path.resolve(import.meta.dirname, "..")
  const out = new Map<string, string>()
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name.endsWith(".ts")) out.set(path.relative(repo, full).split(path.sep).join("/"), readFileSync(full, "utf8"))
    }
  }
  walk(path.join(repo, "tests"))
  walk(path.join(repo, "src"))
  return out
}
