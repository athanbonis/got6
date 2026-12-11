import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { checkOpenPath, editorLaunch, launchFor, type Launch, type PathKind } from "../../src/server/shell/openPath.js"
import type { Editor } from "../../src/server/shell/vsCode.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { pageHeaders, sessionHeaders } from "./session.js"

const KEY = "session-key-123"
const IS_WINDOWS = process.platform === "win32"
// Valid in a file name on every platform, and each means something to a shell.
const NASTY = "a&b;$(calc) `x` ^%PATH%' c"

let dir: string
let app: FastifyInstance
let launches: Launch[]

beforeEach(async () => {
  dir = path.resolve(await mkdtemp(path.join(os.tmpdir(), "got6-open-")))
  const store = await openStore(dir)
  const engine = fakeEngine(sampleSnapshot())
  const poller = createPoller(engine, store)
  launches = []
  app = buildApp({
    engine,
    store,
    poller,
    spaceHomes: await openSpaceHomes(dir),
    profile: await openProfile(dir, { readGitConfig: async () => null, userName: () => "ada" }),
    sessionKey: KEY,
    hookToken: "hook-token",
    webRoot: null,
    launch: async (launch) => {
      launches.push(launch)
    },
  })
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

function openPath(body: Record<string, unknown>, headers = sessionHeaders(KEY)) {
  return app.inject({ method: "POST", url: "/api/open-path", headers, payload: body })
}

describe("POST /api/open-path", () => {
  test("opens an existing folder with the path as one argument", async () => {
    const folder = path.join(dir, NASTY)
    await mkdir(folder)
    const res = await openPath({ path: folder })
    expect(res.statusCode).toBe(204)
    expect(launches).toHaveLength(1)
    expect(launches[0].args).toEqual([folder])
  })

  test("reveals a file in its folder and never opens it", async () => {
    const file = path.join(dir, `${NASTY}.cmd`)
    await writeFile(file, "echo hi")
    const res = await openPath({ path: file })
    expect(res.statusCode).toBe(204)
    expect(launches).toHaveLength(1)
    expect(launches[0]).toEqual(launchFor({ path: file, isDirectory: false }))
    expect(launches[0].args).not.toEqual([file])
    if (IS_WINDOWS) expect(launches[0].args).toEqual([`/select,${file}`])
  })

  test("refuses a relative path", async () => {
    const res = await openPath({ path: "src\\server" })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: "bad_path" })
    expect(launches).toEqual([])
  })

  test("refuses UNC and device paths", async () => {
    for (const unc of ["\\\\server\\share\\x", "//server/share/x", "\\\\?\\C:\\Windows", "\\\\.\\pipe\\x"]) {
      const res = await openPath({ path: unc })
      expect(res.statusCode).toBe(400)
    }
    expect(launches).toEqual([])
  })

  test("refuses a missing path", async () => {
    const res = await openPath({ path: path.join(dir, "missing") })
    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({ error: "not_found" })
    expect(launches).toEqual([])
  })

  test("refuses a body without a path", async () => {
    expect((await openPath({})).statusCode).toBe(400)
    expect((await openPath({ path: 42 })).statusCode).toBe(400)
    expect(launches).toEqual([])
  })

  test("needs the session like every /api route", async () => {
    const res = await openPath({ path: dir }, pageHeaders())
    expect(res.statusCode).toBe(403)
    const crossSite = await openPath({ path: dir }, { ...sessionHeaders(KEY), origin: "http://evil.example", "sec-fetch-site": "cross-site" })
    expect(crossSite.statusCode).toBe(403)
    const { "x-standup": _header, ...noHeader } = sessionHeaders(KEY)
    expect((await openPath({ path: dir }, noHeader)).statusCode).toBe(403)
    expect(launches).toEqual([])
  })

  test("a launch failure is reported, not thrown", async () => {
    const failing = buildApp({
      engine: fakeEngine(null),
      store: await openStore(dir),
      poller: createPoller(fakeEngine(null), await openStore(dir)),
      spaceHomes: await openSpaceHomes(dir),
      profile: await openProfile(dir, { readGitConfig: async () => null, userName: () => "ada" }),
      sessionKey: KEY,
      hookToken: "hook-token",
      webRoot: null,
      launch: async () => {
        throw new Error("ENOENT")
      },
    })
    const res = await failing.inject({ method: "POST", url: "/api/open-path", headers: sessionHeaders(KEY), payload: { path: dir } })
    expect(res.statusCode).toBe(500)
    await failing.close()
  })

  test("without a launcher the route does not exist", async () => {
    const bare = buildApp({
      engine: fakeEngine(null),
      store: await openStore(dir),
      poller: createPoller(fakeEngine(null), await openStore(dir)),
      spaceHomes: await openSpaceHomes(dir),
      profile: await openProfile(dir, { readGitConfig: async () => null, userName: () => "ada" }),
      sessionKey: KEY,
      hookToken: "hook-token",
      webRoot: null,
    })
    const res = await bare.inject({ method: "POST", url: "/api/open-path", headers: sessionHeaders(KEY), payload: { path: dir } })
    expect(res.statusCode).toBe(404)
    await bare.close()
  })
})

describe("checkOpenPath", () => {
  const found: PathKind = async () => "file"

  test.runIf(IS_WINDOWS)("on Windows takes only drive paths", async () => {
    expect(await checkOpenPath("/home/u/x", found)).toEqual({ ok: false, error: "bad_path" })
    expect(await checkOpenPath("C:relative", found)).toEqual({ ok: false, error: "bad_path" })
    expect(await checkOpenPath("C:\\a,b\\c.txt", found)).toEqual({ ok: false, error: "bad_path" })
    expect(await checkOpenPath("C:\\repos\\x\\..\\y.md", found)).toEqual({ ok: true, path: "C:\\repos\\y.md", isDirectory: false })
  })

  test.runIf(!IS_WINDOWS)("elsewhere takes only paths from the root", async () => {
    expect(await checkOpenPath("home/u/x", found)).toEqual({ ok: false, error: "bad_path" })
    expect(await checkOpenPath("/home/u/../v/x.md", found)).toEqual({ ok: true, path: "/home/v/x.md", isDirectory: false })
  })

  test("refuses control characters and anything not a file or folder", async () => {
    const root = IS_WINDOWS ? "C:\\x" : "/x"
    expect(await checkOpenPath(`${root}\nmore`, found)).toEqual({ ok: false, error: "bad_path" })
    expect(await checkOpenPath(root, async () => null)).toEqual({ ok: false, error: "not_found" })
  })
})

describe("launchFor", () => {
  test("Windows: explorer opens a folder and selects a file", () => {
    const folder = launchFor({ path: "C:\\a b\\c&d", isDirectory: true }, "win32")
    expect(folder.command.toLowerCase()).toMatch(/\\explorer\.exe$/)
    expect(folder.args).toEqual(["C:\\a b\\c&d"])
    expect(launchFor({ path: "C:\\a b\\run.exe", isDirectory: false }, "win32").args).toEqual(["/select,C:\\a b\\run.exe"])
  })

  test("macOS: a folder opens, a file or bundle is only revealed", () => {
    expect(launchFor({ path: "/Users/u/x", isDirectory: true }, "darwin")).toEqual({ command: "open", args: ["/Users/u/x"] })
    expect(launchFor({ path: "/Users/u/run.sh", isDirectory: false }, "darwin")).toEqual({ command: "open", args: ["-R", "/Users/u/run.sh"] })
    expect(launchFor({ path: "/Applications/Evil.app", isDirectory: true }, "darwin")).toEqual({ command: "open", args: ["-R", "/Applications/Evil.app"] })
  })

  test("Linux: a folder opens, a file opens its folder instead", () => {
    expect(launchFor({ path: "/home/u/x", isDirectory: true }, "linux")).toEqual({ command: "xdg-open", args: ["/home/u/x"] })
    expect(launchFor({ path: "/home/u/run.sh", isDirectory: false }, "linux")).toEqual({ command: "xdg-open", args: ["/home/u"] })
  })
})

describe("POST /api/open-path with app code", () => {
  const CODE = IS_WINDOWS ? "C:\\Programs\\Microsoft VS Code\\Code.exe" : "/usr/bin/code"
  let found: Editor | null

  async function withEditor(): Promise<FastifyInstance> {
    return buildApp({
      engine: fakeEngine(null),
      store: await openStore(dir),
      poller: createPoller(fakeEngine(null), await openStore(dir)),
      spaceHomes: await openSpaceHomes(dir),
      profile: await openProfile(dir, { readGitConfig: async () => null, userName: () => "ada" }),
      sessionKey: KEY,
      hookToken: "hook-token",
      webRoot: null,
      launch: async (launch) => {
        launches.push(launch)
      },
      findEditor: async () => found,
    })
  }

  beforeEach(() => {
    found = { command: CODE, args: [] }
  })

  test("opens a file in VS Code with the path as one argument", async () => {
    const file = path.join(dir, `${NASTY}.cmd`)
    await writeFile(file, "echo hi")
    const editorApp = await withEditor()
    const res = await editorApp.inject({ method: "POST", url: "/api/open-path", headers: sessionHeaders(KEY), payload: { path: file, app: "code" } })
    expect(res.statusCode).toBe(204)
    expect(launches).toEqual([{ command: CODE, args: [file] }])
    await editorApp.close()
  })

  test("says editor_not_found when VS Code is missing, and the check says so too", async () => {
    found = null
    const editorApp = await withEditor()
    const res = await editorApp.inject({ method: "POST", url: "/api/open-path", headers: sessionHeaders(KEY), payload: { path: dir, app: "code" } })
    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({ error: "editor_not_found" })
    const check = await editorApp.inject({ method: "GET", url: "/api/open-path/editor", headers: sessionHeaders(KEY) })
    expect(check.json()).toEqual({ code: false })
    expect(launches).toEqual([])
    await editorApp.close()
  })

  test("the check says yes when VS Code is found, and needs the session", async () => {
    const editorApp = await withEditor()
    expect((await editorApp.inject({ method: "GET", url: "/api/open-path/editor", headers: sessionHeaders(KEY) })).json()).toEqual({ code: true })
    expect((await editorApp.inject({ method: "GET", url: "/api/open-path/editor", headers: pageHeaders() })).statusCode).toBe(403)
    await editorApp.close()
  })

  test("checks the path the same way and refuses an unknown app", async () => {
    const editorApp = await withEditor()
    const post = (payload: Record<string, unknown>) => editorApp.inject({ method: "POST", url: "/api/open-path", headers: sessionHeaders(KEY), payload })
    expect((await post({ path: "\\\\server\\share\\x", app: "code" })).statusCode).toBe(400)
    expect((await post({ path: path.join(dir, "missing"), app: "code" })).json()).toEqual({ error: "not_found" })
    expect((await post({ path: dir, app: "calc" })).json()).toEqual({ error: "bad_app" })
    expect(launches).toEqual([])
    await editorApp.close()
  })

  test("without a finder the editor is never found", async () => {
    const res = await openPath({ path: dir, app: "code" })
    expect(res.json()).toEqual({ error: "editor_not_found" })
    expect(launches).toEqual([])
  })
})

describe("editorLaunch", () => {
  test("puts the path last, as one argument", () => {
    expect(editorLaunch({ command: "open", args: ["-a", "Visual Studio Code"] }, "/Users/u/a b;c.sh")).toEqual({
      command: "open",
      args: ["-a", "Visual Studio Code", "/Users/u/a b;c.sh"],
    })
  })
})
