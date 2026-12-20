import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { expect, test } from "vitest"
import { CODEX_HEADLESS, codexDirArgs, codexDirsIn, codexMergeArgs, createCodexSession } from "../../src/server/engine/codex/codexAppServer.js"
import { codexWritableRoots, codexWorktreeFolder } from "../../src/server/engine/codex/codexRoots.js"
import { canWorkInFolder } from "../../src/server/engine/adapters.js"
import type { HeadlessIo, HeadlessLine, HeadlessSessionStart } from "../../src/server/engine/headless.js"
import { makeTempDir } from "./tempDir.js"
import { agentGuidance } from "../../src/shared/agentGuidance.js"
import { DIGEST_HEADER, parseDigest } from "../../src/shared/digest.js"
import { kitTemplatesDir } from "../../src/server/kit/kitAssets.js"

// A repo with a main checkout (.git folder) and one worktree (.git file, commondir), as git lays them out.
async function repoWithWorktree() {
  const top = await makeTempDir("codex-roots-")
  const common = path.join(top, "repo", ".git")
  const own = path.join(common, "worktrees", "wt")
  const tree = path.join(top, "repo", ".claude", "worktrees", "wt")
  await mkdir(path.join(own), { recursive: true })
  await mkdir(tree, { recursive: true })
  await writeFile(path.join(own, "commondir"), "../..\n")
  await writeFile(path.join(tree, ".git"), `gitdir: ${own}\n`)
  return { main: path.join(top, "repo"), common, own, tree }
}

test("a worktree may commit: its own git folder and the shared objects, refs and logs are writable; hooks and config are not", async () => {
  const repo = await repoWithWorktree()
  const roots = codexWritableRoots(repo.tree)
  expect(roots).toEqual([repo.own, path.join(repo.common, "objects"), path.join(repo.common, "refs"), path.join(repo.common, "logs")])
  expect(roots.some((root) => root.endsWith("hooks") || root.endsWith("config") || root === repo.common)).toBe(false)
})

test("a folder with no git worktree adds nothing", async () => {
  const dir = await makeTempDir("codex-plain-")
  expect(codexWritableRoots(dir)).toEqual([])
  expect(codexWritableRoots(dir, [path.join(dir, "missing")])).toEqual([])
})

test("in a plain space folder a repo's main checkout opens only its worktrees folder and git roots, never the checkout itself", async () => {
  const repo = await repoWithWorktree()
  const space = await makeTempDir("codex-space-")
  const roots = codexWritableRoots(space, [repo.main])
  expect(roots).toContain(path.join(repo.main, ".claude", "worktrees"))
  expect(roots).toContain(path.join(repo.common, "worktrees"))
  expect(roots).toContain(path.join(repo.common, "objects"))
  expect(roots).not.toContain(repo.main)
  expect(roots).not.toContain(repo.common)
})

test("an extra worktree in another repo is writable with its git folder", async () => {
  const repo = await repoWithWorktree()
  const home = await makeTempDir("codex-home-")
  const roots = codexWritableRoots(home, [repo.tree])
  expect(roots).toEqual([repo.tree, repo.own, path.join(repo.common, "objects"), path.join(repo.common, "refs"), path.join(repo.common, "logs")])
})

test("the Codex worktree folder is the one Got6 makes", () => {
  expect(codexWorktreeFolder("/r", "ana")).toBe(path.join("/r", ".claude", "worktrees", "ana"))
})

test("extra folders ride in the start arguments and never reach Codex", () => {
  const args = codexDirArgs(["/a", "/b"])
  expect(codexDirsIn(["x", ...args, "y"])).toEqual(["/a", "/b"])
  const merged = codexMergeArgs(["-c", 'sandbox_mode="read-only"', ...args, "-c", 'model="m"'])
  expect(merged).not.toContain("--got6-dir")
  expect(merged).not.toContain("/a")
  expect(CODEX_HEADLESS.dirsIn?.(args)).toEqual(["/a", "/b"])
})

test("Codex can work in a plain space folder with repos, guarded by its sandbox", () => {
  expect(canWorkInFolder("codex")).toBe(true)
})

function run(start: Partial<HeadlessSessionStart>) {
  const written: Record<string, unknown>[] = []
  const io: HeadlessIo = { write: (text) => (written.push(JSON.parse(text)), true), ask: () => new Promise(() => undefined), emit: () => undefined, stop: () => undefined }
  const codex = createCodexSession({ resumeId: null, cwd: "/work/garden", mode: "auto", readOnly: false, ...start }, io)
  const read = (value: unknown): HeadlessLine => codex.readLine(JSON.stringify(value))
  read({ id: 1, result: { userAgent: "codex/0" } })
  const config = written.find((message) => message.method === "config/read")
  read({ id: config?.id, result: { config: {} } })
  read({ id: 2, result: { thread: { id: "thr_1" }, model: "m", approvalPolicy: "on-request", cwd: start.cwd ?? "/work/garden", sandbox: { type: "readOnly" } } })
  return { codex, written, read }
}

test("every turn of a mode that may write carries the git roots and extra worktrees as writable roots", async () => {
  const repo = await repoWithWorktree()
  const env = run({ cwd: repo.tree, dirs: [] })
  env.codex.send("commit it")
  const start = env.written.find((message) => message.method === "turn/start")
  expect(start?.params).toMatchObject({ sandboxPolicy: { type: "workspaceWrite", writableRoots: [repo.own, path.join(repo.common, "objects"), path.join(repo.common, "refs"), path.join(repo.common, "logs")], excludeTmpdirEnvVar: true, excludeSlashTmp: true } })
})

test("Ask stays read-only whatever the extra folders", async () => {
  const repo = await repoWithWorktree()
  const env = run({ cwd: repo.tree, mode: "ask" })
  env.codex.send("look")
  const start = env.written.find((message) => message.method === "turn/start")
  expect((start?.params as Record<string, unknown>).sandboxPolicy).toBeUndefined()
})

test("a turn's usage is every model call of the turn, not only the last", () => {
  const env = run({})
  env.codex.send("work")
  env.read({ id: 3, result: { turn: { id: "t1", status: "inProgress", items: [] } } })
  const update = (total: [number, number, number], last: [number, number, number]) =>
    env.read({ method: "thread/tokenUsage/updated", params: { threadId: "thr_1", turnId: "t1", tokenUsage: { total: { inputTokens: total[0], cachedInputTokens: total[1], outputTokens: total[2], totalTokens: total[0] + total[2] }, last: { inputTokens: last[0], cachedInputTokens: last[1], outputTokens: last[2], totalTokens: last[0] + last[2] }, modelContextWindow: 100000 } } })
  // The thread had 5000 in, 4000 cached, 100 out before; three calls follow.
  update([6000, 4500, 150], [1000, 500, 50])
  update([8000, 6000, 260], [2000, 1500, 110])
  update([11000, 8500, 400], [3000, 2500, 140])
  const end = env.read({ method: "turn/completed", params: { threadId: "thr_1", turn: { id: "t1", status: "completed", items: [], error: null, durationMs: 5 } } })
  // in 6000 (11000-5000), cached 4500, out 300: uncached input 1500.
  expect(end.steps).toEqual([{ kind: "usage", ok: true, costUsd: null, inputTokens: 1500, outputTokens: 300, durationMs: 5, cacheReadTokens: 4500 }])
  // The next turn counts from where this one ended.
  env.codex.send("again")
  env.read({ id: 4, result: { turn: { id: "t2", status: "inProgress", items: [] } } })
  update([12000, 9000, 450], [1000, 500, 50])
  const next = env.read({ method: "turn/completed", params: { threadId: "thr_1", turn: { id: "t2", status: "completed", items: [], error: null, durationMs: 5 } } })
  expect(next.steps).toEqual([{ kind: "usage", ok: true, costUsd: null, inputTokens: 500, outputTokens: 50, durationMs: 5, cacheReadTokens: 500 }])
})

// The Digest reaches Codex in the thread's developer instructions (fakeCodex.test.ts checks they are sent once, at thread start).
test("Got6's guidance for a Codex worker asks for the Digest block, and a reply in the shape Codex 0.179.0 gave parses", () => {
  const { base } = agentGuidance({ lead: false, pack: false, tools: ["report_steps"], kitDir: kitTemplatesDir() })
  expect(base).toContain(DIGEST_HEADER)
  expect(base).toContain("open question")
  const reply = "Fixed `sum` and committed as 9c32653.\n\nDigest:\nstatus: done\nPR: none\ntests: npm test passed (1/1)\nchanged: sum.js\nopen question: none"
  expect(parseDigest(reply)).toEqual({ status: "done", pr: "none", tests: "npm test passed (1/1)", changed: "sum.js", openQuestion: "none" })
})
