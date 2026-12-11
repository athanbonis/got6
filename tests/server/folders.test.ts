import { execFileSync } from "node:child_process"
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { describeFolder, isGitCheckout, normaliseFolder, writeAtomically } from "../../src/server/core/folders.js"

const HASH = "0123456789abcdef0123456789abcdef01234567"

let root: string

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "got6-folders-"))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function folder(name: string): Promise<string> {
  const dir = path.join(root, name)
  await mkdir(dir, { recursive: true })
  return dir
}

async function repo(name: string, head: string): Promise<string> {
  const dir = await folder(name)
  await mkdir(path.join(dir, ".git"))
  await writeFile(path.join(dir, ".git", "HEAD"), head)
  return dir
}

test("describeFolder: branch from a normal repo", async () => {
  const dir = await repo("shop", "ref: refs/heads/feat/cart\n")
  expect(await describeFolder(dir)).toEqual({ path: dir, repo: "shop", branch: "feat/cart", isRepo: true })
})

test("describeFolder: branch from a worktree .git file, absolute or relative gitdir", async () => {
  const gitdir = await folder("main/.git/worktrees/shop-wt")
  await writeFile(path.join(gitdir, "HEAD"), "ref: refs/heads/fix-1\n")
  const absolute = await folder("shop-wt")
  await writeFile(path.join(absolute, ".git"), `gitdir: ${gitdir}\n`)
  expect(await describeFolder(absolute)).toEqual({ path: absolute, repo: "shop-wt", branch: "fix-1", isRepo: true })

  const relative = await folder("shop-rel")
  await writeFile(path.join(relative, ".git"), "gitdir: ../main/.git/worktrees/shop-wt\n")
  expect((await describeFolder(relative)).branch).toBe("fix-1")
})

test("describeFolder: a detached HEAD shows the short hash", async () => {
  const dir = await repo("shop", `${HASH}\n`)
  expect((await describeFolder(dir)).branch).toBe("0123456")
})

test("describeFolder: no git, unreadable or odd metadata is a null branch and never throws", async () => {
  const plain = await folder("plain")
  expect(await describeFolder(plain)).toEqual({ path: plain, repo: "plain", branch: null, isRepo: false })

  const noHead = await folder("no-head")
  await mkdir(path.join(noHead, ".git"))
  expect((await describeFolder(noHead)).branch).toBeNull()

  expect((await describeFolder(await repo("garbage", "not a ref\n"))).branch).toBeNull()

  const badLink = await folder("bad-link")
  await writeFile(path.join(badLink, ".git"), "nonsense")
  expect((await describeFolder(badLink)).branch).toBeNull()

  const missingTarget = await folder("missing-target")
  await writeFile(path.join(missingTarget, ".git"), `gitdir: ${path.join(root, "nowhere")}`)
  expect((await describeFolder(missingTarget)).branch).toBeNull()

  const missing = path.join(root, "does-not-exist")
  expect(await describeFolder(missing)).toEqual({ path: missing, repo: "does-not-exist", branch: null, isRepo: false })
})

test("describeFolder: a HEAD that cannot be read is a null branch", async () => {
  const dir = await repo("locked", "ref: refs/heads/main\n")
  // A directory in place of HEAD fails to read on every platform, unlike chmod.
  await rm(path.join(dir, ".git", "HEAD"))
  await mkdir(path.join(dir, ".git", "HEAD"))
  expect((await describeFolder(dir)).branch).toBeNull()
})

test("normaliseFolder: only absolute strings up to 1024 characters, resolved", () => {
  const absolute = path.resolve(root, "a", "..", "b")
  expect(normaliseFolder(path.join(root, "a", "..", "b"))).toBe(absolute)
  expect(normaliseFolder("relative/dir")).toBeNull()
  expect(normaliseFolder("")).toBeNull()
  expect(normaliseFolder(5)).toBeNull()
  expect(normaliseFolder(null)).toBeNull()
  expect(normaliseFolder(path.join(root, "x".repeat(1100)))).toBeNull()
})

test("normaliseFolder: a pasted path loses its surrounding quotes and whitespace first", () => {
  expect(normaliseFolder(` "${root}" `)).toBe(path.resolve(root))
  expect(normaliseFolder(`'${root}'`)).toBe(path.resolve(root))
  expect(normaliseFolder('"relative"')).toBeNull()
})

test("isGitCheckout: a .git directory or a worktree .git file, not a plain folder", async () => {
  expect(await isGitCheckout(await repo("main-repo", "ref: refs/heads/main\n"))).toBe(true)
  const worktree = await folder("wt")
  await writeFile(path.join(worktree, ".git"), "gitdir: ../main-repo/.git/worktrees/wt\n")
  expect(await isGitCheckout(worktree)).toBe(true)
  expect(await isGitCheckout(await folder("plain"))).toBe(false)
  expect(await isGitCheckout(path.join(root, "missing"))).toBe(false)
})

test("describeFolder: isRepo for a repo, a worktree .git file and a plain folder", async () => {
  const main = await repo("main-repo", "ref: refs/heads/main\n")
  const worktree = await folder("wt")
  await writeFile(path.join(worktree, ".git"), "gitdir: ../main-repo/.git/worktrees/wt\n")
  const plain = await folder("plain")
  const result = await Promise.all([main, worktree, plain].map((folder) => describeFolder(folder)))
  expect(result.map((entry) => [entry.repo, entry.isRepo])).toEqual([
    ["main-repo", true],
    ["wt", true],
    ["plain", false],
  ])
})

test("normaliseFolder: a resolved absolute path never starts with a dash", () => {
  const inputs = ["C:\\-rf", "/-rf", "-rf"]
  for (const input of inputs) {
    const result = normaliseFolder(input)
    expect(result === null || !result.startsWith("-")).toBe(true)
    if (path.isAbsolute(input)) expect(result).not.toBeNull()
  }
  expect(normaliseFolder("-rf")).toBeNull()
})

const QUICK_MS = 500
const BIG = 1024 * 1024

async function timed<T>(work: Promise<T>): Promise<T> {
  const started = Date.now()
  const result = await work
  expect(Date.now() - started).toBeLessThan(QUICK_MS)
  return result
}

test("describeFolder: an oversize .git file or HEAD comes back quickly with a null branch", async () => {
  const bigLink = await folder("big-link")
  await writeFile(path.join(bigLink, ".git"), `gitdir: ${"x".repeat(BIG)}`)
  expect(await timed(describeFolder(bigLink))).toEqual({ path: bigLink, repo: "big-link", branch: null, isRepo: true })
  const bigHead = await repo("big-head", `ref: refs/heads/${"a".repeat(BIG)}\n`)
  expect((await timed(describeFolder(bigHead))).branch).toBeNull()
})

test("describeFolder: only a ref-safe branch or a full hash is shown", async () => {
  const rejected = [
    "ref: refs/heads/has space",
    `ref: refs/heads/${"a".repeat(201)}`,
    "ref: refs/heads/a..b",
    "ref: refs/heads/-x",
    "ref: refs/heads//x",
    "ref: refs/heads/a\nmore",
    "ref: refs/heads/",
    HASH.slice(1),
    `${HASH}0`,
    "hello there",
  ]
  for (const [i, head] of rejected.entries()) expect((await describeFolder(await repo(`r${i}`, head))).branch).toBeNull()
  expect((await describeFolder(await repo("ok200", `ref: refs/heads/${"a".repeat(200)}`))).branch).toBe("a".repeat(200))
  expect((await describeFolder(await repo("sha256", "ab".repeat(32)))).branch).toBe("abababa")
})

test.skipIf(process.platform === "win32")("describeFolder: a .git that is neither file nor directory is not read", async () => {
  const dir = await folder("fifo")
  execFileSync("mkfifo", [path.join(dir, ".git")])
  expect(await timed(describeFolder(dir))).toEqual({ path: dir, repo: "fifo", branch: null, isRepo: false })
})

test("describeFolder: UNC and device gitdir targets are never opened", async () => {
  const targets = ["\\\\host\\share\\x", "//host/share/x", "\\\\?\\C:\\x", "\\\\.\\pipe\\x", "  \\\\host\\share"]
  if (process.platform === "win32") targets.push("/\\host\\share")
  for (const target of targets) {
    const dir = await folder(`unc-${targets.indexOf(target)}`)
    await writeFile(path.join(dir, ".git"), `gitdir: ${target}\n`)
    const opened: string[] = []
    const read = async (file: string): Promise<string | null> => {
      opened.push(file)
      return file === path.join(dir, ".git") ? `gitdir: ${target}` : "ref: refs/heads/main"
    }
    expect((await describeFolder(dir, { read })).branch).toBeNull()
    expect(opened).toEqual([path.join(dir, ".git")])
  }
})

test("describeFolder: a slow read gives up after the timeout with what it knows", async () => {
  const dir = await repo("slow", "ref: refs/heads/main\n")
  const read = (): Promise<string | null> => new Promise(() => {})
  expect(await timed(describeFolder(dir, { read, timeoutMs: 30 }))).toEqual({ path: dir, repo: "slow", branch: null, isRepo: true })
  const plain = await folder("slow-plain")
  expect((await describeFolder(plain, { read, timeoutMs: 30 })).isRepo).toBe(false)
})

function renameError(code: string): Error {
  return Object.assign(new Error(code), { code })
}

test("writeAtomically retries a rename held for a moment, then succeeds", async () => {
  const file = path.join(root, "data.json")
  let calls = 0
  await writeAtomically(file, "[1]", {
    rename: async (from, to) => {
      calls++
      if (calls <= 2) throw renameError("EPERM")
      await rename(from, to)
    },
  })
  expect(calls).toBe(3)
  expect(await readFile(file, "utf8")).toBe("[1]")
  expect(await readdir(root)).toEqual(["data.json"])
})

test("writeAtomically gives up after repeated failures, throws and leaves no temp file", async () => {
  const file = path.join(root, "data.json")
  let calls = 0
  const always = async (): Promise<void> => {
    calls++
    throw renameError("EPERM")
  }
  await expect(writeAtomically(file, "[1]", { rename: always })).rejects.toMatchObject({ code: "EPERM" })
  expect(calls).toBe(5)
  expect(await readdir(root)).toEqual([])
})

test("writeAtomically does not retry other errors", async () => {
  let calls = 0
  const missing = async (): Promise<void> => {
    calls++
    throw renameError("ENOENT")
  }
  await expect(writeAtomically(path.join(root, "data.json"), "x", { rename: missing })).rejects.toMatchObject({ code: "ENOENT" })
  expect(calls).toBe(1)
})
