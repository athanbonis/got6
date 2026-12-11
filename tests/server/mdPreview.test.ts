import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { MAX_MD_BYTES, plainMdPath } from "../../src/server/previews/mdPreview.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { pageHeaders, sessionHeaders } from "./session.js"

const KEY = "session-key-123"

let dir: string
let root: string
let app: FastifyInstance

async function tryLink(target: string, link: string, type: "junction" | "file" | "dir"): Promise<boolean> {
  try {
    await symlink(target, link, type)
    return true
  } catch {
    return false
  }
}

beforeEach(async () => {
  dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "got6-md-")))
  root = path.join(dir, "root")
  await mkdir(path.join(root, "spaces", "alpha"), { recursive: true })
  await writeFile(path.join(root, "spaces", "alpha", "handoff.md"), "# Handoff\n\n- one\n")
  await writeFile(path.join(root, "spaces", "alpha", "UPPER.MD"), "# Upper\n")
  await writeFile(path.join(root, "spaces", "alpha", "notes.txt"), "secret")
  await writeFile(path.join(root, "spaces", "alpha", "big.md"), "x".repeat(MAX_MD_BYTES + 1))
  await mkdir(path.join(dir, "elsewhere"))
  await writeFile(path.join(dir, "elsewhere", "other.md"), "# Other\n")
  const store = await openStore(dir)
  const engine = fakeEngine(sampleSnapshot())
  app = buildApp({
    engine,
    store,
    poller: createPoller(engine, store),
    spaceHomes: await openSpaceHomes(dir),
    profile: await openProfile(dir, { readGitConfig: async () => null, userName: () => "ada" }),
    sessionKey: KEY,
    hookToken: "hook-token",
    webRoot: null,
    managed: { root, git: async () => ({ code: 1, stdout: "", stderr: "" }) },
  })
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const ask = (body: unknown, headers = sessionHeaders(KEY)) => app.inject({ method: "POST", url: "/api/md-preview", headers, payload: body as object })

describe("plainMdPath", () => {
  test("only .md, never UNC or stream names", () => {
    expect(plainMdPath("C:\\a\\b.md")).toBe(true)
    expect(plainMdPath("/home/a/b.MD")).toBe(true)
    expect(plainMdPath("C:\\a\\b.mdx")).toBe(false)
    expect(plainMdPath("\\\\server\\share\\b.md")).toBe(false)
    expect(plainMdPath(42)).toBe(false)
  })
})

describe("POST /api/md-preview", () => {
  test("needs the session", async () => {
    expect((await ask({ path: path.join(root, "spaces", "alpha", "handoff.md") }, pageHeaders())).statusCode).toBe(403)
  })

  test("returns size, and the text when asked", async () => {
    const file = path.join(root, "spaces", "alpha", "handoff.md")
    expect((await ask({ path: file })).json()).toEqual({ bytes: 17 })
    expect((await ask({ path: file, content: true })).json()).toEqual({ bytes: 17, text: "# Handoff\n\n- one\n" })
    expect((await ask({ path: path.join(root, "spaces", "alpha", "UPPER.MD"), content: true })).json()).toMatchObject({ text: "# Upper\n" })
  })

  test("refuses a file outside the roots", async () => {
    const res = await ask({ path: path.join(dir, "elsewhere", "other.md"), content: true })
    expect(res.statusCode).toBe(403)
    expect(res.json()).toEqual({ error: "not_allowed" })
  })

  test("refuses a .. escape", async () => {
    const sneaky = `${root}${path.sep}spaces${path.sep}..${path.sep}..${path.sep}elsewhere${path.sep}other.md`
    expect((await ask({ path: sneaky, content: true })).json()).toEqual({ error: "not_allowed" })
  })

  test("refuses a link that leads outside", async () => {
    const link = path.join(root, "spaces", "alpha", "link.md")
    if (!(await tryLink(path.join(dir, "elsewhere", "other.md"), link, "file"))) return
    expect((await ask({ path: link, content: true })).json()).toEqual({ error: "not_allowed" })
    const folder = path.join(root, "spaces", "out")
    if (!(await tryLink(path.join(dir, "elsewhere"), folder, "junction"))) return
    expect((await ask({ path: path.join(folder, "other.md"), content: true })).json()).toEqual({ error: "not_allowed" })
  })

  test("refuses other file types, folders and bad input", async () => {
    expect((await ask({ path: path.join(root, "spaces", "alpha", "notes.txt") })).json()).toEqual({ error: "not_allowed" })
    expect((await ask({ path: path.join(root, "spaces", "alpha") })).json()).toEqual({ error: "not_allowed" })
    expect((await ask({})).json()).toEqual({ error: "not_allowed" })
    expect((await ask({ path: "relative/a.md" })).json()).toEqual({ error: "not_allowed" })
  })

  test("says too large over 1 MB", async () => {
    const res = await ask({ path: path.join(root, "spaces", "alpha", "big.md"), content: true })
    expect(res.statusCode).toBe(413)
    expect(res.json()).toEqual({ error: "too_large", bytes: MAX_MD_BYTES + 1 })
  })

  test("says not found for a missing file in a root", async () => {
    const res = await ask({ path: path.join(root, "spaces", "alpha", "gone.md") })
    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({ error: "not_found" })
  })
})
