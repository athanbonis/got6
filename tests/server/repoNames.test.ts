import Fastify from "fastify"
import { expect, test } from "vitest"
import type { GitRunner } from "../../src/server/core/git.js"
import { createMemoryRepoRecords } from "../../src/server/repos/repoRecords.js"
import { listNames } from "../../src/server/repos/repoNames.js"
import { registerRepoNamesRoutes } from "../../src/server/repos/repoNamesRoutes.js"

const ok = (stdout: string) => ({ code: 0, stdout, stderr: "" })

function fakeGit(files: Record<string, string[]>, heads: Record<string, string>) {
  const calls: string[][] = []
  const git: GitRunner = async (cwd, args) => {
    calls.push([cwd, ...args])
    if (args[0] === "rev-parse") return ok(`${heads[cwd] ?? "aaa"}\n`)
    if (args[0] === "symbolic-ref") return ok("main\n")
    if (args[0] === "ls-files") return ok((files[cwd] ?? []).join("\0") + "\0")
    return { code: 1, stdout: "", stderr: "no" }
  }
  return { git, calls }
}

const limits = (over: Partial<{ maxFiles: number; budgetMs: number; now: () => number }> = {}) => ({ maxFiles: 20_000, budgetMs: 1500, now: () => 0, ...over })

async function app(files: Record<string, string[]>, heads: Record<string, string> = {}, over = limits()) {
  const fake = fakeGit(files, heads)
  const repos = createMemoryRepoRecords()
  const record = await repos.ensure("/work/shop")
  await repos.attach("w1", record.id)
  const server = Fastify()
  registerRepoNamesRoutes(server, { poller: { current: () => ({ spaces: [{ id: "w1", label: "shop" }], agents: [] }) }, repos, git: fake.git, limits: over })
  return { server, ...fake }
}

const get = (server: Awaited<ReturnType<typeof app>>["server"], id = "w1") => server.inject({ method: "GET", url: `/api/spaces/${id}/repo-names` })

test("basenames once, top-level names, repo label only", async () => {
  const { server } = await app({ "/work/shop": ["src/a/index.ts", "src/b/index.ts", "README.md"] })
  const body = (await get(server)).json()
  expect(body.names).toEqual([
    { name: "src", kind: "top", repo: "shop" },
    { name: "index.ts", kind: "file", repo: "shop" },
    { name: "README.md", kind: "top", repo: "shop" },
    { name: "README.md", kind: "file", repo: "shop" },
  ])
  expect(body.truncated).toBe(false)
  expect(JSON.stringify(body)).not.toContain("/work")
})

test("skips long and control-character names", async () => {
  const { server } = await app({ "/work/shop": [`${"x".repeat(121)}.ts`, "a\u0007b.ts", "ok.ts"] })
  const files = (await get(server)).json().names.filter((n: { kind: string }) => n.kind === "file")
  expect(files.map((n: { name: string }) => n.name)).toEqual(["ok.ts"])
})

test("file cap sets truncated", async () => {
  const { server } = await app({ "/work/shop": ["a", "b", "c", "d"] }, {}, limits({ maxFiles: 2 }))
  const body = (await get(server)).json()
  expect(body.truncated).toBe(true)
  expect(body.names.length).toBe(4)
})

test("time cap sets truncated", async () => {
  let t = 0
  const inner = fakeGit({ "/work/a": ["x"], "/work/b": ["y"] }, {}).git
  const slow: GitRunner = async (cwd, args) => {
    if (args[0] === "ls-files") t += 2000
    return inner(cwd, args)
  }
  const repos = [{ label: "a", path: "/work/a" }, { label: "b", path: "/work/b" }]
  const result = await listNames(repos, "k", slow, limits({ now: () => t }))
  expect(result.truncated).toBe(true)
  expect(result.names.every((n) => n.repo === "a")).toBe(true)
})

test("cache hit while HEAD is unchanged, re-list when it moves", async () => {
  const heads: Record<string, string> = { "/work/shop": "111" }
  const { server, calls } = await app({ "/work/shop": ["a.ts"] }, heads)
  const listed = () => calls.filter((c) => c[1] === "ls-files").length
  await get(server)
  await get(server)
  expect(listed()).toBe(1)
  heads["/work/shop"] = "222"
  const moved = (await get(server)).json()
  expect(listed()).toBe(2)
  expect(moved.key).toContain("222")
})

test("only attached main checkouts are listed, never contents", async () => {
  const { server, calls } = await app({ "/work/shop": ["a.ts"], "/work/shop-wt": ["secret.ts"] })
  await get(server)
  expect(calls.every((c) => c[0] === "/work/shop")).toBe(true)
  expect(calls.every((c) => ["rev-parse", "symbolic-ref", "ls-files"].includes(c[1]))).toBe(true)
})

const wait = () => new Promise((resolve) => setTimeout(resolve, 20))

test("partial list is kept, retried once in the background after 10 minutes", async () => {
  let t = 0
  const over = limits({ maxFiles: 2, now: () => t })
  const { server, calls } = await app({ "/work/shop": ["a", "b", "c", "d"] }, {}, over)
  const listed = () => calls.filter((c) => c[1] === "ls-files").length
  expect((await get(server)).json().truncated).toBe(true)
  t = 9 * 60_000
  await get(server)
  expect(listed()).toBe(1)
  t = 10 * 60_000
  over.maxFiles = 20_000
  expect((await get(server)).json().truncated).toBe(true)
  await wait()
  expect(listed()).toBe(2)
  expect((await get(server)).json().truncated).toBe(false)
  t = 60 * 60_000
  await get(server)
  expect(listed()).toBe(2)
})

test("a list that is still partial is not retried again for the same HEAD", async () => {
  let t = 0
  const { server, calls } = await app({ "/work/shop": ["a", "b", "c", "d"] }, {}, limits({ maxFiles: 2, now: () => t }))
  await get(server)
  t = 11 * 60_000
  await get(server)
  await wait()
  t = 30 * 60_000
  await get(server)
  await wait()
  expect(calls.filter((c) => c[1] === "ls-files")).toHaveLength(2)
})

test("unknown space is 404", async () => {
  const { server } = await app({})
  const res = await get(server, "nope")
  expect(res.statusCode).toBe(404)
  expect(res.json()).toEqual({ error: "not_found" })
})
