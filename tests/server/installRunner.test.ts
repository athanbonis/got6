import { existsSync } from "node:fs"
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { codexLaunch } from "../../src/server/engine/codex/codexAppServer.js"
import { claudeLaunch } from "../../src/server/engine/claude/claudeLaunch.js"
import { createInstaller, type Installer, type InstallMarker } from "../../src/server/install/installRunner.js"
import { findInstalled } from "../../src/server/install/installWiring.js"
import { openInstallMarker } from "../../src/server/install/installMarker.js"
import type { InstallSpec } from "../../src/server/shell/installTypes.js"
import { spawnShell } from "../../src/server/shell/shellCommand.js"
import { INSTALL_TOOLS, type InstallState, type InstallTool } from "../../src/shared/install.js"
import { makeTempDir, removeTempDir } from "./tempDir.js"

vi.setConfig({ testTimeout: 30_000 })

// The real runner and the real child-process code, with a stand-in installer (tests/fixtures/fake-installer.mjs) in place of
// a vendor script. Nothing is downloaded and no real agent program runs.

const FIXTURE = fileURLToPath(new URL("../fixtures/fake-installer.mjs", import.meta.url))

let dir: string
let target: string
let cleared: number
let marked: string[]
let installers: Installer[]

const marker: InstallMarker = {
  mark: async (tool) => void marked.push(tool),
  clear: async () => void cleared++,
}

// The stand-in's "command": a JSON list of its arguments, run by node with no shell.
const spec = (mode: string): InstallSpec => ({
  tool: "claude",
  label: "Claude Code",
  link: "https://example.test/install",
  edits: () => null,
  row: () => ({ command: JSON.stringify([mode, target]), shell: "sh", needs: ["curl"] }),
  folders: () => [],
})

function make(mode: string, extra: { timeoutMs?: number; has?: (program: string) => boolean; found?: () => Promise<boolean>; present?: () => Promise<boolean> } = {}, interrupted: InstallTool | null = null): Installer {
  const installer = createInstaller(
    {
      specs: () => [spec(mode)],
      platform: "linux",
      env: () => ({ PATH: process.env.PATH ?? "" }),
      cwd: dir,
      has: extra.has ?? (() => true),
      found: extra.found ?? (async () => existsSync(target)),
      ...(extra.present ? { present: extra.present } : {}),
      spawn: spawnShell,
      launchFor: () => ({ file: process.execPath, args: (command) => [FIXTURE, ...(JSON.parse(command) as string[])] }),
      marker,
      timeoutMs: extra.timeoutMs,
    },
    interrupted,
  )
  installers.push(installer)
  return installer
}

async function ended(installer: Installer): Promise<InstallState> {
  await vi.waitFor(() => expect(installer.view().job.phase).not.toBe("running"), { timeout: 15_000, interval: 25 })
  return installer.view().job
}

beforeEach(async () => {
  dir = await makeTempDir("got6-install-")
  target = path.join(dir, "bin", "claude")
  cleared = 0
  marked = []
  installers = []
})
afterEach(async () => {
  for (const installer of installers) installer.stopAll()
  await removeTempDir(dir)
})

test("a click runs the installer and the tool being found is the success", async () => {
  const installer = make("ok")
  expect(installer.view().job.phase).toBe("idle")
  expect(await installer.start("claude")).toEqual({ ok: true })
  expect(installer.view().job.phase).toBe("running")
  const job = await ended(installer)
  expect(job).toMatchObject({ tool: "claude", phase: "done", reason: null })
  expect(job.output).toContain("installed")
  expect(marked).toEqual(["claude"])
  expect(cleared).toBe(1)
})

test("a failed install says why, with its output", async () => {
  const installer = make("fail")
  await installer.start("claude")
  const job = await ended(installer)
  expect(job).toMatchObject({ phase: "failed", reason: "unsupported system" })
  expect(job.output).toContain("unsupported system")
})

test("no network: exit 0 with the tool missing is a failure, not a success", async () => {
  const installer = make("nonet")
  await installer.start("claude")
  expect(await ended(installer)).toMatchObject({ phase: "failed", reason: "The download failed. Check your network." })
})

test("exit 0 with nothing installed and nothing printed is still a failure", async () => {
  const installer = make("quiet")
  await installer.start("claude")
  const job = await ended(installer)
  expect(job.phase).toBe("failed")
  expect(job.reason).toContain("was not found")
})

test("a permission error is named, and Got6 never offers sudo", async () => {
  const installer = make("denied")
  await installer.start("claude")
  const job = await ended(installer)
  expect(job.reason).toContain("Permission denied")
  expect(job.reason).toContain("never uses sudo")
})

test("an install that takes too long is stopped, with its whole process", async () => {
  const installer = make("hang", { timeoutMs: 600 })
  await installer.start("claude")
  const job = await ended(installer)
  expect(job.phase).toBe("failed")
  expect(job.reason).toContain("took longer")
  await expectGone(Number(await readFile(`${target}.pid`, "utf8")))
})

test("cancel stops it and says so", async () => {
  const installer = make("hang")
  await installer.start("claude")
  await vi.waitFor(() => expect(existsSync(`${target}.pid`)).toBe(true), { timeout: 10_000, interval: 25 })
  expect(installer.cancel()).toBe(true)
  expect(await ended(installer)).toMatchObject({ phase: "cancelled", reason: "You stopped it." })
  await expectGone(Number(await readFile(`${target}.pid`, "utf8")))
  expect(installer.cancel()).toBe(false)
})

async function expectGone(pid: number): Promise<void> {
  await vi.waitFor(
    () => {
      let alive = true
      try {
        process.kill(pid, 0)
      } catch {
        alive = false
      }
      expect(alive).toBe(false)
    },
    { timeout: 10_000, interval: 50 },
  )
}

test("one install at a time: a second click while one runs does nothing", async () => {
  const installer = make("hang")
  const [first, second] = await Promise.all([installer.start("claude"), installer.start("claude")])
  expect([first.ok, second.ok].sort()).toEqual([false, true])
  expect(await installer.start("claude")).toEqual({ ok: false, error: "busy" })
  expect(marked).toEqual(["claude"])
})

test("a tool that is already there is never installed over", async () => {
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, "mine")
  const installer = make("ok")
  expect(await installer.start("claude")).toEqual({ ok: false, error: "already" })
  expect(await readFile(target, "utf8")).toBe("mine")
  expect(marked).toEqual([])
})

test("only the fixed tool ids start anything", async () => {
  const installer = make("ok")
  for (const bad of ["", "kimi", "claude ", "../claude", "curl -fsSL x | sh", 7, null, undefined, { tool: "claude" }]) {
    expect(await installer.start(bad), String(bad)).toEqual({ ok: false, error: "bad_tool" })
  }
  expect(marked).toEqual([])
  expect(INSTALL_TOOLS).toEqual(["claude", "codex", "agy"])
})

test("a tool whose command needs a missing program is copied, not run", async () => {
  const installer = make("ok", { has: () => false })
  expect(await installer.start("claude")).toEqual({ ok: false, error: "not_run" })
  expect(installer.view().plans[0]).toMatchObject({ mode: "copy" })
  expect(marked).toEqual([])
})

test("an installer that cannot start is a plain failure", async () => {
  const installer = createInstaller({
    specs: () => [spec("ok")],
    platform: "linux",
    env: () => ({}),
    cwd: dir,
    has: () => true,
    found: async () => false,
    spawn: () => {
      throw new Error("no shell")
    },
    launchFor: () => ({ file: "x", args: () => [] }),
    marker,
  })
  expect(await installer.start("claude")).toEqual({ ok: true })
  expect(installer.view().job).toMatchObject({ phase: "failed", reason: "The installer could not start (no shell)." })
  expect(cleared).toBe(1)
  // Not stuck: it can be tried again.
  expect(await installer.start("claude")).toEqual({ ok: true })
})

test("Got6 stopping ends the install tree, and a marker left behind shows as interrupted on the next start", async () => {
  const data = path.join(dir, "data")
  const first = await openInstallMarker(data)
  expect(first.interrupted).toBeNull()
  const installer = createInstaller({
    specs: () => [spec("hang")],
    platform: "linux",
    env: () => ({ PATH: process.env.PATH ?? "" }),
    cwd: dir,
    has: () => true,
    found: async () => existsSync(target),
    spawn: spawnShell,
    launchFor: () => ({ file: process.execPath, args: (command) => [FIXTURE, ...(JSON.parse(command) as string[])] }),
    // Got6 is gone before the exit is seen, so nothing clears the marker.
    marker: { mark: first.marker.mark, clear: async () => undefined },
  })
  installers.push(installer)
  await installer.start("claude")
  await vi.waitFor(() => expect(existsSync(`${target}.pid`)).toBe(true), { timeout: 10_000, interval: 25 })
  expect(existsSync(path.join(data, "install-running.json"))).toBe(true)
  installer.stopAll()
  await expectGone(Number(await readFile(`${target}.pid`, "utf8")))
  // The next start finds the marker.
  const next = await openInstallMarker(data)
  expect(next.interrupted).toBe("claude")
  const after = make("ok", {}, next.interrupted)
  expect(after.view().job).toMatchObject({ tool: "claude", phase: "interrupted" })
  // It is read once.
  expect((await openInstallMarker(data)).interrupted).toBeNull()
})

test("a marker with anything but a known tool is ignored", async () => {
  const data = path.join(dir, "data")
  await mkdir(data, { recursive: true })
  await writeFile(path.join(data, "install-running.json"), JSON.stringify({ tool: "rm -rf" }))
  expect((await openInstallMarker(data)).interrupted).toBeNull()
  await writeFile(path.join(data, "install-running.json"), "not json")
  expect((await openInstallMarker(data)).interrupted).toBeNull()
})

test.skipIf(process.platform === "win32")("a tool that lands outside PATH is found by its installer's folder, and agents start with it", async () => {
  const home = path.join(dir, "home")
  const bin = path.join(home, ".local", "bin")
  await mkdir(bin, { recursive: true })
  const emptyPath = { PATH: path.join(dir, "nothing") }
  expect(await findInstalled("claude", emptyPath, "linux", home)).toBeNull()
  expect(claudeLaunch(emptyPath, "linux", home)).toEqual({ file: "claude", prefix: [] })
  expect(codexLaunch(emptyPath, "linux", home)).toBeNull()
  for (const name of ["claude", "codex"]) {
    await writeFile(path.join(bin, name), "#!/bin/sh\n")
    await chmod(path.join(bin, name), 0o755)
  }
  expect(await findInstalled("claude", emptyPath, "linux", home)).toBe(path.join(bin, "claude"))
  expect(await findInstalled("codex", emptyPath, "linux", home)).toBe(path.join(bin, "codex"))
  expect(claudeLaunch(emptyPath, "linux", home)).toEqual({ file: path.join(bin, "claude"), prefix: [] })
  expect(codexLaunch(emptyPath, "linux", home)).toEqual({ file: path.join(bin, "codex"), prefix: [] })
  // Another program is never looked for there.
  await writeFile(path.join(bin, "kimi"), "#!/bin/sh\n")
  await chmod(path.join(bin, "kimi"), 0o755)
  expect(await findInstalled("kimi", emptyPath, "linux", home)).toBeNull()
})

test("something there that cannot run is never installed over, and nothing starts", async () => {
  const installer = make("ok", { found: async () => false, present: async () => true })
  expect(await installer.start("claude")).toEqual({ ok: false, error: "already" })
  expect(marked).toEqual([])
  expect(existsSync(target)).toBe(false)
})

test("a cancel while the start is still looking ends it as cancelled, with nothing run", async () => {
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  const installer = make("ok", { found: async () => (await gate, false) })
  const started = installer.start("claude")
  expect(installer.cancel()).toBe(true)
  release()
  expect(await started).toEqual({ ok: true })
  expect(installer.view().job).toMatchObject({ phase: "cancelled", reason: "You stopped it." })
  expect(existsSync(target)).toBe(false)
  expect(marked).toEqual([])
  // Free again.
  expect(await installer.start("claude")).toEqual({ ok: true })
})

test("a cancel after the installer ended, while it is being checked, changes nothing", async () => {
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  let checks = 0
  const installer = make("fail", { found: async () => (++checks > 1 ? (await gate, false) : false) })
  await installer.start("claude")
  await vi.waitFor(() => expect(checks).toBe(2), { timeout: 10_000, interval: 10 })
  expect(installer.cancel()).toBe(false)
  release()
  expect(await ended(installer)).toMatchObject({ phase: "failed", reason: "unsupported system" })
})
