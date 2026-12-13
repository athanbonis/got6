import { readFileSync } from "node:fs"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

// Every file call the module could make is recorded (the real ones still run, for the test's own setup).
const calls = vi.hoisted(() => [] as string[])
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>()
  const wrapped = Object.fromEntries(Object.entries(actual).map(([name, value]) => [name, typeof value === "function" ? (...args: unknown[]) => (calls.push(`${name} ${String(args[0])}`), (value as (...a: unknown[]) => unknown)(...args)) : value]))
  return { ...wrapped, default: wrapped }
})
import { listHomeEntries, pickFoundFolders } from "../../src/server/usage/foundFolders.js"
import { claudeAccountFolderLabel } from "../../src/server/engine/claude/claudeAuth.js"

let home: string
beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), "got6-found-"))
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(home, { recursive: true, force: true })
})

test("only the home folder's own entry list is read: nothing inside a found folder is opened", async () => {
  await mkdir(path.join(home, ".claude-smt"))
  await writeFile(path.join(home, ".claude-smt", ".credentials.json"), "{}")
  await mkdir(path.join(home, ".claude-work"))
  await writeFile(path.join(home, ".claude-file"), "not a folder")
  calls.length = 0
  const entries = await listHomeEntries(home)
  expect(calls).toEqual([`readdir ${home}`])
  // And the module can reach no other file function: it imports readdir only.
  const source = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../src/server/usage/foundFolders.ts"), "utf8")
  expect(source.match(/from "node:fs[^"]*"/g)).toEqual(['from "node:fs/promises"'])
  expect(source).toMatch(/import \{ readdir \} from "node:fs\/promises"/)
  expect(entries.filter((e) => e.name.startsWith(".claude")).sort((a, b) => a.name.localeCompare(b.name))).toEqual([
    { name: ".claude-file", folder: false },
    { name: ".claude-smt", folder: true },
    { name: ".claude-work", folder: true },
  ])
  // A home folder that cannot be listed gives nothing.
  expect(await listHomeEntries(path.join(home, "missing"))).toEqual([])
})

test("found folders skip files, names that are not login folders, taken ones, the default and Got6's own", () => {
  const entries = [
    { name: ".claude-smt", folder: true },
    { name: ".claude-file", folder: false },
    { name: ".claude", folder: true },
    { name: ".claude-taken", folder: true },
    { name: ".claude-default", folder: true },
    { name: ".claude-got6", folder: true },
    { name: "Documents", folder: true },
    { name: ".claude-a", folder: true },
  ]
  const found = pickFoundFolders(entries, {
    platform: "linux",
    homedir: "/home/me",
    defaultFolder: "/home/me/.claude-default",
    dataDir: "/home/me/.claude-got6",
    taken: ["/home/me/.claude-taken"],
    labelOf: claudeAccountFolderLabel,
  })
  expect(found).toEqual([
    { name: ".claude-a", folder: "/home/me/.claude-a", label: "a" },
    { name: ".claude-smt", folder: "/home/me/.claude-smt", label: "smt" },
  ])
  // Windows paths, compared without case.
  expect(pickFoundFolders([{ name: ".claude-Work", folder: true }], { platform: "win32", homedir: "C:\\Users\\me", defaultFolder: null, dataDir: "C:\\Users\\me\\.got6", taken: ["c:\\users\\ME\\.claude-work"], labelOf: claudeAccountFolderLabel })).toEqual([])
  // A kind that suggests nothing finds nothing.
  expect(pickFoundFolders(entries, { platform: "linux", homedir: "/home/me", defaultFolder: null, dataDir: "/x", taken: [], labelOf: () => null })).toEqual([])
})
