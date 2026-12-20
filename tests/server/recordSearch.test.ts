import { execFileSync } from "node:child_process"
import { mkdir, symlink, utimes, writeFile } from "node:fs/promises"
import path from "node:path"
import { beforeEach, expect, test } from "vitest"
import { runGitBounded } from "../../src/server/core/git.js"
import { releaseRef } from "../../src/server/lead/recordRepo.js"
import { checkWords, recordBlock, searchRecord, type RecordDeps, type RecordSpace } from "../../src/server/lead/recordSearch.js"
import { emptyGitConfig } from "./gitFixtures.js"
import { makeTempDir } from "./tempDir.js"

let root: string
let deps: RecordDeps
let spaces: RecordSpace[]

const KEYS_DECISION = "- 2026-12-18 18:50 · Pasted provider keys: OS keyring or a file? → A separate 0600 secrets file in the data folder; no keyring for now · safer than env · owner"
const STALE_NOTEBOOK = "Provider keys go in an environment variable (decided earlier)."

beforeEach(async () => {
  root = await makeTempDir("got6-record-")
  const decisionsFolder = path.join(root, "decisions")
  await mkdir(decisionsFolder, { recursive: true })
  await mkdir(path.join(root, "notebooks"), { recursive: true })
  await mkdir(path.join(root, "people", "abc"), { recursive: true })
  const plans = path.join(root, "spaces", "plans")
  await mkdir(path.join(plans, "notes"), { recursive: true })
  await writeFile(path.join(decisionsFolder, "desk.md"), `${KEYS_DECISION}\n- 2026-12-01 09:00 · Unrelated · x · y · owner\n`)
  await writeFile(path.join(decisionsFolder, "w2.md"), "- 2026-12-19 10:00 · Provider keys in the other space? → no · r · owner\n")
  await writeFile(path.join(root, "notebooks", "lead.md"), `${STALE_NOTEBOOK}\n`)
  await writeFile(path.join(root, "people", "abc", "memory.md"), "Owner thinks provider keys are done.\n")
  await writeFile(path.join(plans, "notes", "keys.md"), "Plan: provider keys screen\n")
  spaces = [
    { id: "desk", label: "Lead desk", decisionsFile: path.join(decisionsFolder, "desk.md"), plainHome: null, repos: [] },
    { id: "w2", label: "Other", decisionsFile: path.join(decisionsFolder, "w2.md"), plainHome: null, repos: [] },
    { id: "w1", label: "Plans", decisionsFile: path.join(plans, "DECISIONS.md"), plainHome: plans, repos: [] },
  ]
  deps = {
    spaces: async () => spaces,
    decisionsFolder,
    notebookFile: () => path.join(root, "notebooks", "lead.md"),
    memoryFile: () => path.join(root, "people", "abc", "memory.md"),
    git: runGitBounded,
    deskId: () => "desk",
  }
})

const ask = (words: string, extra: Partial<Parameters<typeof searchRecord>[1]> = {}) => searchRecord(deps, { words: words.split(" "), space: null, repo: null, withRepo: false, signal: AbortSignal.timeout(5000), ...extra })

test("today's miss: the decision comes first, with source and date, ahead of the stale notebook line", async () => {
  const done = await ask("provider keys")
  if (!done.ok) throw new Error(done.error)
  const lines = done.text.split("\n")
  const first = lines.find((line) => line.includes("Pasted provider keys"))
  expect(first).toMatch(/^decisions\/Lead desk · 2026-12-18 · /)
  expect(first).not.toContain("- 2026-12-18")
  expect(first).toContain("A separate 0600 secrets file")
  expect(lines.indexOf(first ?? "")).toBeLessThan(lines.findIndex((line) => line.startsWith("notebook · ")))
  expect(done.check).toEqual({ searched: ["decisions", "notes"], found: true, failed: false })
})

test("order: current space first, then decisions, notes, notebook, memory; other spaces' decisions after the current space", async () => {
  const done = await ask("provider keys")
  if (!done.ok) throw new Error(done.error)
  const sources = done.hits.map((hit) => `${hit.kind}:${hit.source}`)
  expect(sources).toEqual(["decisions:decisions/Lead desk", "decisions:decisions/Other", "notes:Plans/notes/keys.md", "notebook:notebook", "memory:memory"])
  const other = await ask("provider keys", { space: "Plans" })
  if (!other.ok) throw new Error(other.error)
  expect(other.hits.map((hit) => hit.source)[0]).toBe("Plans/notes/keys.md")
})

test("the lines say what was searched and what stayed out; control characters are cleaned", async () => {
  await writeFile(path.join(root, "notebooks", "lead.md"), "provider keys\u001b[31m red\u0007 \nrow two provider keys\n")
  const done = await ask("provider keys")
  if (!done.ok) throw new Error(done.error)
  expect(done.text).not.toMatch(/[\u0000-\u0008\u000b-\u001f]/)
  expect(done.text).toMatch(/searched: decisions \(2 files\), notes, notebook, memory/)
})

test("limits: 20 lines, about 4 KB, and a pointer to the rest", async () => {
  const many = Array.from({ length: 60 }, (_, index) => `- 2026-12-${String(1 + (index % 28)).padStart(2, "0")} 10:00 · many hits number ${index} ${"x".repeat(150)}`).join("\n")
  await writeFile(path.join(root, "decisions", "desk.md"), many)
  const done = await ask("many hits")
  if (!done.ok) throw new Error(done.error)
  const result = done.text.split("\n").filter((line) => line.startsWith("decisions/"))
  expect(result.length).toBeLessThanOrEqual(20)
  expect(done.text.length).toBeLessThan(4600)
  expect(done.text).toContain("more matches not shown")
  const dates = result.map((line) => line.split(" · ")[1])
  expect([...dates].sort().reverse()).toEqual(dates)
})

test("nothing found still says what was searched; hidden notes and links are not read", async () => {
  await writeFile(path.join(root, "spaces", "plans", "notes", ".hidden.md"), "zzqq secret\n")
  await symlink(path.join(root, "people", "abc", "memory.md"), path.join(root, "spaces", "plans", "notes", "link.md")).catch(() => undefined)
  const none = await ask("zzqq")
  if (!none.ok) throw new Error(none.error)
  expect(none.text).toMatch(/^Nothing found\./)
  expect(none.check).toEqual({ searched: ["decisions", "notes"], found: false, failed: false })
  const linked = await ask("thinks")
  if (!linked.ok) throw new Error(linked.error)
  expect(linked.hits.map((hit) => hit.source)).toEqual(["memory"])
})

test("a file's date falls back to its mtime", async () => {
  const file = path.join(root, "spaces", "plans", "notes", "keys.md")
  await utimes(file, new Date(2026, 5, 3, 12), new Date(2026, 5, 3, 12))
  const done = await ask("provider keys screen")
  if (!done.ok) throw new Error(done.error)
  expect(done.text).toContain("Plans/notes/keys.md · 2026-06-03 · ")
})

test("refusals: bad words, unknown space, bad repo", async () => {
  for (const bad of ["", "   ", "a b c d e f g h i", "x".repeat(300), "two\nlines", 5, undefined]) expect(checkWords(bad).ok).toBe(false)
  expect(checkWords("Provider  KEYS")).toEqual({ ok: true, words: ["provider", "keys"] })
  expect(await ask("keys", { space: "nope" })).toMatchObject({ ok: false })
  expect(await ask("keys", { repo: "../x:..", withRepo: true })).toMatchObject({ ok: false })
  expect(await ask("keys", { repo: "ghost", withRepo: true })).toMatchObject({ ok: false })
})

test("the automatic block: top lines, labelled data; a spent time limit gives no block and a failed check", async () => {
  const done = await recordBlock(deps, "provider keys")
  expect(done.check.failed).toBe(false)
  const lines = done.block.split("\n")
  expect(lines[0]).toMatch(/^Record: /)
  expect(lines.length).toBeLessThanOrEqual(6)
  expect(lines[1]).toMatch(/^decisions\/Lead desk · 2026-12-18 · /)
  const empty = await recordBlock(deps, "zzqq")
  expect(empty.block).toMatch(/^Record: .*Nothing found\.$/)
  const slow = await recordBlock({ ...deps, spaces: () => new Promise(() => undefined) }, "provider keys", 30)
  expect(slow).toEqual({ block: "", check: { searched: [], found: false, failed: true } })
  const broken = await recordBlock({ ...deps, spaces: async () => { throw new Error("x") } }, "provider keys")
  expect(broken.check.failed).toBe(true)
})

// Repos: real git on a temp repo.
async function repoWith(): Promise<{ repo: string; git: (...args: string[]) => string }> {
  const repo = path.join(root, "repo")
  await mkdir(repo, { recursive: true })
  const config = await emptyGitConfig(root)
  const env = { ...process.env, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_SYSTEM: config, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_AUTHOR_DATE: "2026-12-10T10:00:00Z", GIT_COMMITTER_DATE: "2026-12-10T10:00:00Z" }
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: repo, env, encoding: "utf8" })
  git("init", "-q", "-b", "main")
  return { repo, git }
}
const bump = (version: string): string => JSON.stringify({ name: "x", version })

test("repo ref: the newest v tag; or the first main commit that bumps past it", async () => {
  const { repo, git } = await repoWith()
  expect(await releaseRef(runGitBounded, repo)).toBeNull()
  await mkdir(path.join(repo, "src"))
  await writeFile(path.join(repo, "package.json"), bump("0.1.0"))
  await writeFile(path.join(repo, "src", "a.ts"), "export const alphaFeature = 1\n")
  git("add", "."); git("commit", "-q", "-m", "one"); git("tag", "v0.1.0")
  await writeFile(path.join(repo, "src", "a.ts"), "export const alphaFeature = 1\nexport const gammaFeature = 2\n")
  git("commit", "-q", "-am", "two")
  const tagged = await releaseRef(runGitBounded, repo)
  expect(tagged).toMatchObject({ label: "v0.1.0", date: "2026-12-10" })
  await writeFile(path.join(repo, "package.json"), bump("0.2.0"))
  await writeFile(path.join(repo, "src", "a.ts"), "export const alphaFeature = 1\nexport const gammaFeature = 2\nexport const deltaFeature = 3\n")
  git("commit", "-q", "-am", "bump")
  const bumped = await releaseRef(runGitBounded, repo)
  expect(bumped?.label).toBe("main (0.2.0)")
  expect(bumped?.sha).toBe(git("rev-parse", "HEAD").trim())
  await writeFile(path.join(repo, "src", "a.ts"), "export const alphaFeature = 1\nexport const epsilonFeature = 9\n")
  git("commit", "-q", "-am", "after")
  git("tag", "v0.2.0", "HEAD~1")
  git("tag", "v0.10.0", "HEAD~3")
  expect((await releaseRef(runGitBounded, repo))?.label).toBe("v0.10.0")
  git("tag", "-d", "v0.10.0")
  expect((await releaseRef(runGitBounded, repo))?.label).toBe("v0.2.0")
})

test("repo search reads the release, not the working tree; the repo hit comes last, with the ref's date", async () => {
  const { repo, git } = await repoWith()
  await mkdir(path.join(repo, "src"))
  await writeFile(path.join(repo, "package.json"), bump("0.1.0"))
  await writeFile(path.join(repo, "src", "a.ts"), "export const provider keys shipped = 1\n")
  git("add", "."); git("commit", "-q", "-m", "one"); git("tag", "v0.1.0")
  await writeFile(path.join(repo, "src", "a.ts"), "export const provider keys unshipped = 2\n")
  git("commit", "-q", "-am", "later")
  await writeFile(path.join(repo, "src", "a.ts"), "dirty provider keys worktree\n")
  spaces = [spaces[0], { ...spaces[1], repos: [{ name: "got6", path: repo }] }, spaces[2]]
  const done = await ask("provider keys", { withRepo: true })
  if (!done.ok) throw new Error(done.error)
  const last = done.hits[done.hits.length - 1]
  expect(last?.kind).toBe("repo")
  expect(last?.source).toMatch(/^got6 v0\.1\.0:src\/a\.ts:1$/)
  expect(last?.date).toBe("2026-12-10")
  expect(done.text).toMatch(/searched: .*v0\.1\.0 @[0-9a-f]{7,}/)
  expect(done.text).not.toContain("unshipped")
  expect(done.text).not.toContain("dirty")
  expect(done.check.searched).toContain("v0.1.0")
  const scoped = await ask("provider keys", { withRepo: true, repo: "got6:docs" })
  if (!scoped.ok) throw new Error(scoped.error)
  expect(scoped.hits.some((hit) => hit.kind === "repo")).toBe(false)
})

test("a repo with no release tag is reported, not hidden", async () => {
  const { repo, git } = await repoWith()
  await writeFile(path.join(repo, "a.txt"), "provider keys\n")
  git("add", "."); git("commit", "-q", "-m", "one")
  spaces = [spaces[0], { ...spaces[1], repos: [{ name: "got6", path: repo }] }, spaces[2]]
  const done = await ask("provider keys", { withRepo: true })
  if (!done.ok) throw new Error(done.error)
  expect(done.text).toContain("could not reach: got6: no release tag")
})
