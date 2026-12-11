import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { commandResult, killTree, resolveCommand, runCommand } from "../../src/server/extensions/extensionRunner.js"
import { findProgram } from "../../src/server/shell/programPath.js"
import { makeTempDir, removeTempDir } from "./tempDir.js"

let dir = ""
beforeEach(async () => {
  dir = await makeTempDir("got6-ext-run-")
})
afterEach(async () => {
  await removeTempDir(dir)
})

const deps = (env: NodeJS.ProcessEnv = {}, platform: NodeJS.Platform = process.platform) => ({ env, platform, execPath: process.execPath })

async function script(name: string, body: string): Promise<string> {
  const file = path.join(dir, name)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, body)
  return file
}

const run = (file: string, timeoutMs = 10_000, maxBytes?: number) => runCommand({ file: process.execPath, prefix: [file] }, ["one", "two words"], { cwd: dir, input: { settings: { a: 1 }, input: {} }, timeoutMs, env: process.env, maxBytes })

describe("resolveCommand", () => {
  test("node is Got6's own Node", () => {
    expect(resolveCommand(["node", "bin/prs.mjs", "--json"], dir, deps())).toEqual({ ok: true, launch: { file: process.execPath, prefix: [] }, args: ["bin/prs.mjs", "--json"] })
  })

  test("a .js file in the folder runs with Got6's Node", async () => {
    const file = await script("bin/prs.mjs", "")
    expect(resolveCommand(["bin/prs.mjs", "x"], dir, deps())).toEqual({ ok: true, launch: { file: process.execPath, prefix: [file] }, args: ["x"] })
  })

  test("refuses files outside the folder, missing files and Windows scripts", async () => {
    const outside = await makeTempDir("got6-ext-out-")
    try {
      await writeFile(path.join(outside, "x.mjs"), "")
      const relative = path.relative(dir, path.join(outside, "x.mjs")).split(path.sep).join("/")
      expect(resolveCommand([relative], dir, deps()).ok).toBe(false)
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
    expect(resolveCommand(["bin/none.mjs"], dir, deps()).ok).toBe(false)
    expect(resolveCommand(["bin/run.cmd"], dir, deps()).ok).toBe(false)
    expect(resolveCommand(["tool.bat"], dir, deps()).ok).toBe(false)
    expect(resolveCommand([], dir, deps()).ok).toBe(false)
  })

  test("a program not on PATH is reported, not looked for in the current folder", () => {
    expect(resolveCommand(["tool", "status"], dir, deps({ PATH: "." }))).toEqual({ ok: false, message: "tool is not on PATH." })
  })

  test.runIf(process.platform !== "win32")("elsewhere: an executable file in the folder, or a program on PATH", async () => {
    const tool = await script("bin/tool", "#!/bin/sh\n")
    const { chmod } = await import("node:fs/promises")
    await chmod(tool, 0o755)
    expect(resolveCommand(["bin/tool"], dir, deps())).toEqual({ ok: true, launch: { file: tool, prefix: [] }, args: [] })
    expect(resolveCommand(["tool", "a"], dir, deps({ PATH: path.join(dir, "bin") }))).toEqual({ ok: true, launch: { file: tool, prefix: [] }, args: ["a"] })
  })

  // The file checks skip the executable bit only on Windows.
  test.runIf(process.platform === "win32")("Windows: an npm .cmd shim runs through its script; a plain .cmd or .bat is refused", async () => {
    await script("node_modules/tool/index.js", "")
    await script("tool.cmd", `@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\tool\\index.js" %*\r\n`)
    await script("other.cmd", "@echo hi\r\n")
    await script("batty.bat", "@echo hi\r\n")
    expect(findProgram("tool", { Path: dir }, "win32", "node.exe")).toEqual({ ok: true, launch: { file: "node.exe", prefix: [path.win32.join(dir, "node_modules\\tool\\index.js")] } })
    expect(findProgram("other", { Path: dir }, "win32")).toEqual({ ok: false, reason: "refused" })
    expect(findProgram("batty", { Path: dir }, "win32")).toEqual({ ok: false, reason: "refused" })
    expect(findProgram("none", { Path: dir }, "win32")).toEqual({ ok: false, reason: "missing" })
    expect(resolveCommand(["other"], dir, deps({ Path: dir }, "win32"))).toEqual({ ok: false, message: "other is a Windows .cmd or .bat that Got6 will not run." })
  })
})

describe("commandResult", () => {
  test("JSON out is the answer; an error answer stands whatever the exit code", () => {
    expect(commandResult(0, '{"api":1,"items":[]}')).toEqual({ ok: true, value: { api: 1, items: [] } })
    expect(commandResult(3, '{"error":"sign_in","message":"Run tool login."}')).toEqual({ ok: true, value: { error: "sign_in", message: "Run tool login." } })
    expect(commandResult(2, '{"api":1,"items":[]}')).toEqual({ ok: false, error: "failed", message: "It stopped with code 2." })
    expect(commandResult(0, "hello")).toEqual({ ok: false, error: "failed", message: "It did not answer JSON." })
  })
})

describe("runCommand", () => {
  test("arguments arrive as given (no shell), JSON goes in on stdin and comes out on stdout, in the folder", async () => {
    const file = await script(
      "echo.mjs",
      `let input = ""
process.stdin.on("data", (c) => (input += c))
process.stdin.on("end", () => process.stdout.write(JSON.stringify({ args: process.argv.slice(2), input: JSON.parse(input), cwd: process.cwd() })))`,
    )
    expect(await run(file)).toEqual({ ok: true, value: { args: ["one", "two words"], input: { settings: { a: 1 }, input: {} }, cwd: dir } })
  })

  test("a command that never reads stdin still answers", async () => {
    const file = await script("quiet.mjs", `process.stdout.write('{"api":1,"items":[]}')`)
    expect(await run(file)).toEqual({ ok: true, value: { api: 1, items: [] } })
  })

  test("stops a command that takes too long", async () => {
    const file = await script("slow.mjs", "setTimeout(() => {}, 60_000)")
    expect(await run(file, 300)).toEqual({ ok: false, error: "failed", message: "It took longer than 1 s." })
  })

  test("the process is gone when a timeout answer comes back", async () => {
    const pidFile = path.join(dir, "pid")
    const file = await script("pid.mjs", `import { writeFileSync } from "node:fs"
writeFileSync(${JSON.stringify(pidFile)}, String(process.pid))
setTimeout(() => {}, 60_000)`)
    const result = await run(file, 3000)
    expect(result).toEqual({ ok: false, error: "failed", message: "It took longer than 3 s." })
    const pid = Number(await readFile(pidFile, "utf8"))
    expect(pid).toBeGreaterThan(0)
    expect(() => process.kill(pid, 0)).toThrow()
  })

  test("stops a command that answers too much", async () => {
    const file = await script("loud.mjs", `process.stdout.write("x".repeat(5000)); setTimeout(() => {}, 60_000)`)
    expect(await run(file, 10_000, 1000)).toEqual({ ok: false, error: "failed", message: "It answered more than 1 MB." })
  })

  // Under load the stop can take longer than any fixed wait: the answer comes once the process is gone, not on a clock.
  test("a stopped command answers only once its process is gone", async () => {
    const pidFile = path.join(dir, "pid")
    const file = await script("loud-pid.cjs", `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); process.stdout.write("x".repeat(5000)); setTimeout(() => {}, 60_000)`)
    const result = await runCommand({ file: process.execPath, prefix: [file] }, [], { cwd: dir, input: {}, timeoutMs: 10_000, env: process.env, maxBytes: 1000, stopGraceMs: 60_000 })
    expect(result).toEqual({ ok: false, error: "failed", message: "It answered more than 1 MB." })
    const pid = Number(await readFile(pidFile, "utf8"))
    expect(() => process.kill(pid, 0)).toThrow()
  }, 70_000)

  test("a process that will not go still gets an answer after the grace", async () => {
    const file = await script("stuck.mjs", "setTimeout(() => {}, 60_000)")
    const kill = vi.fn<(pid: number | undefined) => void>()
    const result = await runCommand({ file: process.execPath, prefix: [file] }, [], { cwd: dir, input: {}, timeoutMs: 50, env: process.env, stopGraceMs: 20, kill })
    expect(result).toEqual({ ok: false, error: "failed", message: "It took longer than 1 s." })
    expect(kill).toHaveBeenCalledOnce()
    // The fake kill left it running; end it here and wait until it is gone, so the folder can go.
    const pid = kill.mock.calls[0][0] as number
    process.kill(pid)
    for (let i = 0; i < 200; i++) {
      try {
        process.kill(pid, 0)
      } catch {
        return
      }
      await new Promise((done) => setTimeout(done, 25))
    }
    throw new Error("the stuck process did not end")
  })

  test("an abort stops a running command", async () => {
    const file = await script("slow.mjs", "setTimeout(() => {}, 60_000)")
    const controller = new AbortController()
    const running = runCommand({ file: process.execPath, prefix: [file] }, [], { cwd: dir, input: {}, timeoutMs: 30_000, env: process.env, signal: controller.signal })
    setTimeout(() => controller.abort(), 100)
    expect(await running).toEqual({ ok: false, error: "failed", message: "Stopped." })
  })

  test("an already aborted signal never starts it", async () => {
    const file = await script("mark.cjs", `require("node:fs").writeFileSync(${JSON.stringify(path.join(dir, "ran"))}, "")`)
    const controller = new AbortController()
    controller.abort()
    expect(await runCommand({ file: process.execPath, prefix: [file] }, [], { cwd: dir, input: {}, timeoutMs: 5000, env: process.env, signal: controller.signal })).toEqual({ ok: false, error: "failed", message: "Stopped." })
  })

  test("a program that cannot start fails with a short line", async () => {
    const result = await runCommand({ file: path.join(dir, "missing-program"), prefix: [] }, [], { cwd: dir, input: {}, timeoutMs: 5000, env: process.env })
    expect(result.ok).toBe(false)
  })
})

describe("killTree", () => {
  test("on Windows, a failed or slow taskkill falls back to ending the process itself", () => {
    const fallback = vi.fn()
    const exec = vi.fn((_file: string, _args: string[], _options: object, done: (error: Error | null) => void) => done(new Error("timed out")))
    killTree(123, "win32", fallback, exec)
    expect(exec.mock.calls[0][1]).toEqual(["/pid", "123", "/T", "/F"])
    expect(fallback).toHaveBeenCalledOnce()
  })

  test("on Windows, a taskkill that worked needs no fallback", () => {
    const fallback = vi.fn()
    killTree(123, "win32", fallback, (_file, _args, _options, done) => done(null))
    expect(fallback).not.toHaveBeenCalled()
  })
})
