import { existsSync } from "node:fs"
import { readFile, rm, writeFile } from "node:fs/promises"
import { createServer, type IncomingHttpHeaders, type Server } from "node:http"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { parseCommand, requestOpen, requestRestart, restartLines, setupLines, setupState, startLines, statusJson, statusLines, statusReport, uninstallLines, USAGE } from "../../src/server/cli/cli.js"
import { isRecord } from "../../src/shared/guards.js"
import type { SetupItem, SetupScripts } from "../../src/server/engine/claude/installHook.js"
import { tempDir } from "./tempDir.js"

let dir: string
let settingsPath: string
let dataDir: string
let scripts: SetupScripts

beforeEach(async () => {
  dir = await tempDir("got6-cli-")
  settingsPath = path.join(dir, "settings.json")
  dataDir = path.join(dir, "data")
  const hookDir = path.join(dir, "app", "src", "hook")
  scripts = {
    stop: path.join(hookDir, "stop-hook.mjs"),
    subagent: path.join(hookDir, "subagent-hook.mjs"),
    prompt: path.join(hookDir, "prompt-hook.mjs"),
    guard: path.join(hookDir, "guard-hook.mjs"),
    worktree: path.join(hookDir, "worktree-hook.mjs"),
    statusline: path.join(hookDir, "statusline.mjs"),
  }
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const USER_STATUS_LINE = { type: "command", command: "bash ~/.claude/my-status.sh" }

function entry(script: string) {
  return { hooks: [{ type: "command", command: `node "${script}" --got6-hook`, timeout: 5 }] }
}

// What an older version wrote into the settings.
async function writeOldSetup(): Promise<string> {
  const payload = Buffer.from(JSON.stringify(USER_STATUS_LINE), "utf8").toString("base64url")
  const text = JSON.stringify({
    model: "invented-model",
    hooks: { Stop: [entry(scripts.stop)], UserPromptSubmit: [entry(scripts.prompt)] },
    statusLine: { type: "command", command: `node "${scripts.statusline.replaceAll("\\", "/")}" --got6-statusline-prev ${payload}` },
  })
  await writeFile(settingsPath, text)
  return text
}

const yes = async () => true
const no = async () => false

test("parses the commands, with start as the default and the old names as aliases", () => {
  expect(parseCommand([])).toEqual({ kind: "start", open: true, setup: true, exitWithStdin: false })
  expect(parseCommand(["start", "--no-open", "--no-setup"])).toEqual({ kind: "start", open: false, setup: false, exitWithStdin: false })
  expect(parseCommand(["--no-open", "--exit-with-stdin"])).toEqual({ kind: "start", open: false, setup: true, exitWithStdin: true })
  expect(parseCommand(["--help"])).toEqual({ kind: "help" })
  expect(parseCommand(["--version"])).toEqual({ kind: "version" })
  expect(parseCommand(["-v"])).toEqual({ kind: "version" })
  expect(parseCommand(["--version", "extra"])).toEqual({ kind: "usage" })
  expect(parseCommand(["setup"])).toEqual({ kind: "setup", settingsPath: null, yes: false })
  expect(parseCommand(["setup", "--yes"])).toEqual({ kind: "setup", settingsPath: null, yes: true })
  expect(parseCommand(["install-hook", "--yes", "x.json"])).toEqual({ kind: "setup", settingsPath: "x.json", yes: true })
  expect(parseCommand(["uninstall-hook", "x.json"])).toEqual({ kind: "uninstall", settingsPath: "x.json" })
  expect(parseCommand(["status"])).toEqual({ kind: "status", settingsPath: null })
  expect(parseCommand(["open"])).toEqual({ kind: "open" })
  expect(parseCommand(["update"])).toEqual({ kind: "update" })
  expect(parseCommand(["restart"])).toEqual({ kind: "restart", force: false })
  expect(parseCommand(["restart", "--force"])).toEqual({ kind: "restart", force: true })
  expect(parseCommand(["restart", "--now"])).toEqual({ kind: "usage" })
  for (const bad of [["start", "--nope"], ["--nope"], ["setup", "a", "b"], ["setup", "--no"], ["setup", "x.json", "--yes"], ["status", "a", "b"], ["open", "x"], ["open", "--no-open"], ["update", "x"], ["frobnicate"]]) expect(parseCommand(bad)).toEqual({ kind: "usage" })
})

test("setup lists the old entries and removes nothing without a yes", async () => {
  const text = await writeOldSetup()
  const asked: (readonly SetupItem[])[] = []
  const lines = await setupLines(settingsPath, scripts, async (items) => {
    asked.push(items)
    return false
  })
  expect(asked).toEqual([["Stop", "UserPromptSubmit", "statusLine"]])
  expect(lines).toEqual([`Old Got6 entries in ${settingsPath}:`, "  Stop hook", "  UserPromptSubmit hook", "  status line", "Nothing changed. Run got6 setup --yes to remove them."])
  expect(await readFile(settingsPath, "utf8")).toBe(text)
  expect(existsSync(`${settingsPath}.got6.bak`)).toBe(false)
})

test("setup with a yes removes them, puts the status line back and says to restart agents", async () => {
  await writeOldSetup()
  const lines = await setupLines(settingsPath, scripts, yes)
  expect(lines).toContain(`Removed old Got6 entries from ${settingsPath} (a dated copy from just before is next to it; earliest backup: ${settingsPath}.got6.bak).`)
  expect(lines).toContain("Removed: status line (your previous one is back)")
  expect(lines.at(-1)).toBe("Restart running agents to pick up the changes.")
  expect(JSON.parse(await readFile(settingsPath, "utf8"))).toEqual({ model: "invented-model", statusLine: USER_STATUS_LINE })
  expect(await setupLines(settingsPath, scripts, yes)).toEqual([`No old Got6 entries in ${settingsPath}; nothing to do.`])
})

test("setup never asks when there is nothing to remove, and never adds anything", async () => {
  await writeFile(settingsPath, JSON.stringify({ model: "invented-model" }))
  let asked = false
  expect(await setupLines(settingsPath, scripts, async () => (asked = true))).toEqual([`No old Got6 entries in ${settingsPath}; nothing to do.`])
  expect(asked).toBe(false)
  expect(await readFile(settingsPath, "utf8")).toBe(JSON.stringify({ model: "invented-model" }))
})

test("the setup page's view: clean, found with plain labels, or unknown", async () => {
  expect(await setupState(settingsPath, scripts)).toEqual({ state: "clean", items: [] })
  await writeOldSetup()
  expect(await setupState(settingsPath, scripts)).toEqual({ state: "found", items: ["Stop hook", "UserPromptSubmit hook", "status line"] })
  await writeFile(settingsPath, "{ nope")
  expect(await setupState(settingsPath, scripts)).toEqual({ state: "unknown", items: [] })
})

test("start only says when old entries are there, and never changes the settings", async () => {
  expect(await startLines(settingsPath, scripts)).toEqual([])
  const text = await writeOldSetup()
  expect(await startLines(settingsPath, scripts)).toEqual([`Old Got6 entries found in ${settingsPath}; run got6 setup to remove them.`])
  expect(await readFile(settingsPath, "utf8")).toBe(text)
  await writeFile(settingsPath, "{ nope")
  expect(await startLines(settingsPath, scripts)).toEqual([])
})

test("uninstall removes every old entry, or says nothing was there", async () => {
  await writeOldSetup()
  const lines = await uninstallLines(settingsPath, scripts)
  expect(lines[0]).toBe(`Removed Got6 from ${settingsPath} (a dated copy from just before is next to it; earliest backup: ${settingsPath}.got6.bak).`)
  expect(lines).toContain("Removed: status line (your previous one is back)")
  expect(await uninstallLines(settingsPath, scripts)).toEqual([`Got6 is not set up in ${settingsPath}; nothing changed.`])
})

test("uninstall says when it leaves the status line in place", async () => {
  await writeFile(settingsPath, JSON.stringify({ statusLine: { type: "command", command: "node x --got6-statusline-prev %%%" } }))
  expect(await uninstallLines(settingsPath, scripts)).toEqual([
    `Got6 is not set up in ${settingsPath}; nothing changed.`,
    "The status line was left in place: its saved original cannot be read.",
  ])
  expect(await setupLines(settingsPath, scripts, no)).toEqual([`Old Got6 entries in ${settingsPath}:`, "  status line", "Nothing changed. Run got6 setup --yes to remove them."])
})

test("status shows the server, any old entries and the data directory without changing anything", async () => {
  expect(await statusLines(settingsPath, dataDir, scripts, async () => 4517)).toEqual(["Server: running on port 4517", `Old Got6 entries in ${settingsPath}: none`, `Data directory: ${dataDir}`])
  const text = await writeOldSetup()
  expect(await statusLines(settingsPath, dataDir, scripts, async () => null)).toEqual([
    "Server: not running",
    `Old Got6 entries in ${settingsPath} (got6 setup removes them):`,
    "  Stop hook",
    "  UserPromptSubmit hook",
    "  status line",
    `Data directory: ${dataDir}`,
  ])
  expect(await readFile(settingsPath, "utf8")).toBe(text)
  expect(existsSync(dataDir)).toBe(false)
})

test("status reports unreadable settings instead of failing", async () => {
  await writeFile(settingsPath, "{ nope")
  const lines = await statusLines(settingsPath, dataDir, scripts, async () => null)
  expect(lines[1]).toMatch(/^Settings: .*not valid JSON/)
})

test("status --json parses, and reports version, port, data folder and old entries", async () => {
  expect(parseCommand(["status", "--json"])).toEqual({ kind: "status", settingsPath: null, json: true })
  expect(parseCommand(["status", "x.json", "--json"])).toEqual({ kind: "status", settingsPath: "x.json", json: true })
  expect(parseCommand(["status", "--json", "--json"])).toEqual({ kind: "usage" })
  expect(parseCommand(["status", "--yaml"])).toEqual({ kind: "usage" })
  const running = JSON.parse(statusJson(await statusReport(settingsPath, dataDir, scripts, async () => 4517, "v0.5.3")))
  expect(running).toEqual({ version: "v0.5.3", running: true, port: 4517, dataDir, settingsPath, oldEntries: [] })
  await writeOldSetup()
  expect(await statusReport(settingsPath, dataDir, scripts, async () => null)).toEqual({ version: null, running: false, port: null, dataDir, settingsPath, oldEntries: ["Stop hook", "UserPromptSubmit hook", "status line"] })
  await writeFile(settingsPath, "{ nope")
  const broken = await statusReport(settingsPath, dataDir, scripts, async () => null)
  expect(broken.oldEntries).toBeNull()
  expect(broken.settingsError).toMatch(/not valid JSON/)
  expect(existsSync(dataDir)).toBe(false)
})

let server: Server | null = null
afterEach(async () => {
  const running = server
  server = null
  if (running) await new Promise<void>((resolve) => running.close(() => resolve()))
})

async function serve(reply: string, seen: IncomingHttpHeaders[], status = 200, bodies: string[] = []): Promise<number> {
  const created = createServer((req, res) => {
    seen.push({ ...req.headers, "x-url": req.url })
    let body = ""
    req.on("data", (chunk: Buffer) => (body += chunk.toString()))
    req.on("end", () => {
      bodies.push(body)
      res.statusCode = status
      res.setHeader("content-type", "application/json")
      res.end(reply)
    })
  })
  server = created
  await new Promise<void>((resolve) => created.listen(0, "127.0.0.1", resolve))
  const address = created.address()
  if (address === null || typeof address === "string") throw new Error("no port")
  return address.port
}

test("got6 open asks the server with the hook token and never gets a key back", async () => {
  const seen: IncomingHttpHeaders[] = []
  const bodies: string[] = []
  const port = await serve(JSON.stringify({ ok: true }), seen, 200, bodies)
  const serverFile = path.join(dir, "server.json")
  await writeFile(serverFile, JSON.stringify({ port, hookToken: "tok-1" }))
  expect(await requestOpen(serverFile)).toBe("done")
  expect(seen[0]["x-hook-token"]).toBe("tok-1")
  expect(seen[0]["x-url"]).toBe("/api/open-request")
  expect(bodies[0] ?? "").toBe("")
})

test("no server file, a refusal or a throttle is reported", async () => {
  const serverFile = path.join(dir, "server.json")
  expect(await requestOpen(serverFile)).toBe("failed")
  const port = await serve(JSON.stringify({ error: "too_soon" }), [], 429)
  await writeFile(serverFile, JSON.stringify({ port, hookToken: "tok-1" }))
  expect(await requestOpen(serverFile)).toBe("too_soon")
})

test("usage names the got6 command", () => {
  expect(USAGE).toMatch(/^Usage: got6 /)
})

test("the package installs only the got6 command", async () => {
  const pkg: unknown = JSON.parse(await readFile(path.resolve("package.json"), "utf8"))
  expect(pkg).toMatchObject({ name: "@got6/cli", bin: { got6: "dist/server/main.js" } })
  expect(isRecord(pkg) && isRecord(pkg.bin) ? Object.keys(pkg.bin) : []).toEqual(["got6"])
})

test("status starts with the version when it is given", async () => {
  const lines = await statusLines(settingsPath, dataDir, scripts, async () => null, "v0.5.2")
  expect(lines.slice(0, 2)).toEqual(["Version: v0.5.2", "Server: not running"])
})

test("service parses its action and --force only with on", () => {
  expect(parseCommand(["service", "on"])).toEqual({ kind: "service", action: "on", force: false })
  expect(parseCommand(["service", "on", "--force"])).toEqual({ kind: "service", action: "on", force: true })
  expect(parseCommand(["service", "status"])).toEqual({ kind: "service", action: "status", force: false })
  for (const argv of [["service"], ["service", "bogus"], ["service", "off", "--force"], ["service", "on", "--x"], ["service", "on", "--force", "--force"]]) expect(parseCommand(argv)).toEqual({ kind: "usage" })
})

test("got6 restart posts force and the caller's pane with the hook token, and waits as long as the server takes", async () => {
  const seen: IncomingHttpHeaders[] = []
  const bodies: string[] = []
  const port = await serve(JSON.stringify({ ok: true, forced: false }), seen, 200, bodies)
  const serverFile = path.join(dir, "server.json")
  await writeFile(serverFile, JSON.stringify({ port, hookToken: "tok-1" }))
  const answer = await requestRestart(serverFile, false, "w1:p2")
  expect(answer).toEqual({ status: 200, body: { ok: true, forced: false } })
  expect(seen[0]["x-hook-token"]).toBe("tok-1")
  expect(seen[0]["x-url"]).toBe("/api/restart-request")
  expect(JSON.parse(bodies[0] ?? "")).toEqual({ force: false, except: "w1:p2" })
  expect(restartLines(answer).code).toBe(0)
  expect(await requestRestart(path.join(dir, "missing.json"), true, null)).toBeNull()
})

test("got6 restart names who is busy after the wait and points at --force", () => {
  expect(restartLines({ status: 409, body: { ok: false, error: "busy", busy: ["alpha", "beta"] } })).toEqual({ code: 1, lines: ["Not restarted: still busy after 10 minutes: alpha, beta.", "Run got6 restart --force to restart anyway; they are told to continue after."] })
  expect(restartLines({ status: 501, body: { ok: false, error: "not_supported" } }).code).toBe(1)
  expect(restartLines(null)).toEqual({ code: 1, lines: ["The running Got6 did not answer. Try got6 status."] })
})
