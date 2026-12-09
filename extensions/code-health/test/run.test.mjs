// The panel run for real against tiny temp git repos made here. Nothing outside the temp folder is touched.
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { after, before, test } from "node:test"
import { fileURLToPath } from "node:url"
import { filterOffArgs, findGit, repoFilterNames, runGit } from "../lib/git.mjs"
import { monthsOf, runPanel } from "../lib/run.mjs"
import { checkPanel } from "./shapes.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const git = findGit()
let dir = ""
let repo = ""
let tree = ""

const sh = (cwd, ...args) => execFileSync(git, ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8" })

async function put(root, file, text) {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true })
  await writeFile(path.join(root, file), text)
}

const longFunction = (name, lines) => `export function ${name}(a) {\n${Array.from({ length: lines }, (_, k) => `  a.step${k}()`).join("\n")}\n}\n`

before(async () => {
  if (git === null) return
  dir = await mkdtemp(path.join(os.tmpdir(), "code-health-"))
  repo = path.join(dir, "app")
  tree = path.join(dir, "app-feature")
  await mkdir(repo)
  sh(repo, "init", "-q", "-b", "main")
  await put(repo, "src/a.ts", 'import { b } from "./b.js"\nexport const a = () => b()\n')
  await put(repo, "src/b.ts", "export function b() {\n  return 1\n}\n")
  await put(repo, "src/Core.cs", "namespace App.Core;\npublic class Core { }\n")
  sh(repo, "add", "-A")
  sh(repo, "commit", "-q", "-m", "start")
  // Churn on b.ts, so it can be a hotspot.
  for (let k = 0; k < 6; k++) {
    await put(repo, "src/b.ts", `export function b() {\n  return ${k}\n}\n`)
    sh(repo, "commit", "-q", "-am", `b ${k}`)
  }
  sh(repo, "worktree", "add", "-q", "-b", "feature/cycle", tree)
  // The change: b imports a (a new cycle), b gets a long function, a new Python file, and a coverage report.
  await put(tree, "src/b.ts", `import { a } from "./a.js"\nexport function b() {\n  return a\n}\n${longFunction("huge", 130)}`)
  sh(tree, "commit", "-q", "-am", "close the loop")
  await put(tree, "tools/new.py", "def run(a, b):\n    if a:\n        return b\n    return a\n")
  await put(tree, "coverage/lcov.info", "SF:src/b.ts\nDA:1,1\nDA:2,1\nDA:3,0\nend_of_record\n")
})
after(async () => {
  if (dir !== "") await rm(dir, { recursive: true, force: true })
})

const skip = git === null ? "git is not on PATH" : false

// The test's own status check must not refresh the index either.
const statusOf = (root) => execFileSync(git, ["status", "--porcelain=v1", "--untracked-files=all"], { cwd: root, encoding: "utf8", env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } })

test("monthsOf: 1 to 36, else 6", () => {
  assert.equal(monthsOf("12"), 12)
  assert.equal(monthsOf(""), 6)
  assert.equal(monthsOf("0"), 6)
  assert.equal(monthsOf("x"), 6)
})

test("runGit refuses anything that is not a read-only command", { skip }, async () => {
  assert.throws(() => runGit(git, dir, ["commit", "-m", "x"]), /not a read-only/)
  assert.throws(() => runGit(git, dir, ["worktree", "add", "x"]), /not a read-only/)
})

test("runGit: a program set in the repo's config never runs", { skip }, async () => {
  const evil = path.join(dir, "evil")
  await mkdir(evil)
  sh(evil, "init", "-q", "-b", "main")
  sh(evil, "commit", "-q", "--allow-empty", "-m", "one")
  const marker = path.join(dir, "evil-ran").replaceAll("\\", "/")
  const program = `sh -c 'echo ran >> "${marker}"'`
  sh(evil, "config", "core.fsmonitor", program)
  sh(evil, "config", "log.showSignature", "true")
  sh(evil, "config", "gpg.program", program)
  await runGit(git, evil, ["log", "--format=%H"])
  await runGit(git, evil, ["ls-files"])
  await assert.rejects(stat(marker))
})

test("runGit: diff runs no clean filter from the repo's config", { skip }, async () => {
  const evil = path.join(dir, "evil-filter")
  await mkdir(evil)
  sh(evil, "init", "-q", "-b", "main")
  await put(evil, ".gitattributes", "*.txt filter=evil\n")
  await put(evil, "a.txt", "one\n")
  sh(evil, "add", "-A")
  sh(evil, "commit", "-q", "-m", "one")
  const marker = path.join(dir, "filter-ran").replaceAll("\\", "/")
  sh(evil, "config", "filter.evil.clean", `sh -c 'echo ran >> "${marker}"; cat'`)
  await put(evil, "a.txt", "two\n")
  const diff = await runGit(git, evil, ["diff", "--no-ext-diff", "--no-textconv", "HEAD"])
  assert.match(diff.stdout.toString("utf8"), /\+two/)
  await assert.rejects(stat(marker))
  // The setup works: plain git diff runs it.
  execFileSync(git, ["diff", "HEAD"], { cwd: evil, stdio: "pipe" })
  await stat(marker)
})

test("filterOffArgs and repoFilterNames: repo scopes only; refuses a name it can't pass", () => {
  assert.deepEqual(repoFilterNames("global\0filter.lfs.clean\nx\0local\0filter.a.clean\ny\0"), ["a"])
  assert.deepEqual(filterOffArgs(["a"]), ["-c", "filter.a.clean=", "-c", "filter.a.smudge=", "-c", "filter.a.process=", "-c", "filter.a.required=false"])
  assert.equal(filterOffArgs(["a=b"]), null)
})

test("a branch that closes an import cycle: high risk, not merge-ready, with its evidence", { skip }, async () => {
  const before = { repo: statusOf(repo), tree: statusOf(tree) }
  const indexes = [path.join(repo, ".git", "index"), path.join(repo, ".git", "worktrees", path.basename(tree), "index")]
  const stamps = async () => Promise.all(indexes.map(async (file) => (await stat(file)).mtimeMs))
  const stamped = await stamps()
  const data = path.join(dir, "data")
  const answer = await runPanel({ settings: { folder: repo, base: "main" }, dataDir: data })
  // Never writes to the repo: same index files, same status.
  assert.deepEqual(await stamps(), stamped)
  checkPanel(answer)
  assert.equal(answer.items.length, 1)
  const [item] = answer.items
  assert.equal(item.title, "feature/cycle")
  assert.equal(item.kind, "app")
  assert.equal(item.ref, "vs main")
  assert.equal(item.group, "high")
  const chips = Object.fromEntries(item.chips.map((chip) => [chip.label, chip.text]))
  assert.equal(chips.Risk, "high")
  assert.equal(chips["Merge-ready"], "no")
  assert.equal(chips.Cycles, "1 new")
  assert.match(chips.Coverage, /^\d+% of changed lines/)
  assert.match(item.lines[0], /^b\.ts 10\.0 → 9\.0 · new\.py new 10\.0$/)
  assert.match(item.lines[1], /new cycle b\.ts → a\.ts → b\.ts/)
  assert.equal(statusOf(repo), before.repo)
  assert.equal(statusOf(tree), before.tree)
  // A second run with nothing changed comes from the cache in the extension's data folder.
  assert.deepEqual(await readdir(data), ["cache.json"])
  assert.deepEqual(await runPanel({ settings: { folder: repo, base: "main" }, dataDir: data }), answer)
})

test("bad settings: no folder, not a checkout top, a base that does not exist", { skip }, async () => {
  assert.deepEqual(await runPanel({ settings: {} }), { error: "setup", message: "Pick a git folder in this extension's settings." })
  const sub = await runPanel({ settings: { folder: path.join(repo, "src") } })
  assert.equal(sub.items[0].lines[0], "Not the top folder of a git checkout.")
  const noBase = await runPanel({ settings: { folder: repo, base: "nope" } })
  assert.equal(noBase.items[0].lines[0], 'Base branch "nope" not found.')
  assert.equal(noBase.items[0].group, "problems")
  const noGit = await runPanel({ settings: { folder: repo }, env: { PATH: dir } })
  assert.deepEqual(noGit, { error: "setup", message: "git is not on PATH." })
})

test("bin/health.mjs: Got6's stdin in, one JSON answer out", { skip }, async () => {
  const out = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, "bin", "health.mjs")], { cwd: ROOT, windowsHide: true, env: { ...process.env, GOT6_EXTENSION_DATA: path.join(dir, "bin-data") } })
    const chunks = []
    child.stdout.on("data", (chunk) => chunks.push(chunk))
    child.on("error", reject)
    child.on("close", () => resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))))
    child.stdin.end(JSON.stringify({ api: 1, settings: { folder: repo, base: "main" }, input: {} }))
  })
  assert.equal(out.items[0].title, "feature/cycle")
})
