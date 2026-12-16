import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { createCommandRunner, type CommandSpec } from "../../src/server/lead/commandRunner.js"

// Real small child processes (node scripts); never a real agent.
let dir: string
const runner = createCommandRunner()
const windows = process.platform === "win32"

beforeEach(async () => {
  dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "got6-cmd-")))
})
afterEach(async () => {
  runner.killAll()
  await rm(dir, { recursive: true, force: true })
})

async function script(name: string, body: string): Promise<string> {
  const file = path.join(dir, name)
  await writeFile(file, body)
  return file
}

function spec(file: string, args: string[] = [], more: Partial<CommandSpec> = {}): CommandSpec {
  return { file: process.execPath, args: [file, ...args], cwd: dir, env: { PATH: path.dirname(process.execPath) }, timeoutMs: 20_000, maxChars: 30_000, signal: new AbortController().signal, ...more }
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

// A parent that starts a grandchild and records its pid, then waits.
const TREE = `
const { spawn } = require("node:child_process")
const { writeFileSync } = require("node:fs")
const ignore = process.argv[3] === "ignore"
const code = (ignore ? 'process.on("SIGTERM", () => {}); ' : "") + "setInterval(() => {}, 1000)"
const child = spawn(process.execPath, ["-e", code], { stdio: "ignore" })
writeFileSync(process.argv[2], String(child.pid))
setInterval(() => {}, 1000)
`

async function gone(pidFile: string): Promise<void> {
  const pid = Number(await readFile(pidFile, "utf8"))
  await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 10_000, interval: 100 })
}

test("it runs in the given folder, reports the exit code and keeps stdout and stderr in order", async () => {
  const file = await script("a.js", `process.stdout.write("out1 "); setTimeout(() => { process.stderr.write("err "); setTimeout(() => { console.log("out2 " + process.cwd()); process.exit(3) }, 50) }, 50)`)
  const result = await runner.run(spec(file))
  expect(result).toMatchObject({ end: "exit", code: 3, cut: 0, error: null })
  expect(result.output).toBe(`out1 err out2 ${dir}\n`)
})

test("there is no shell: an argument with quotes, pipes and variables reaches the program as one string", async () => {
  const file = await script("args.js", `console.log(JSON.stringify(process.argv.slice(2)))`)
  const odd = ["a b", "$HOME; echo x | cat > /dev/null", "'q' \"d\"", "*", "", "--flag=v w"]
  const result = await runner.run(spec(file, odd))
  expect(JSON.parse(result.output)).toEqual(odd)
})

test("the program's input is closed: it reads an end at once", async () => {
  const file = await script("stdin.js", `let n = 0; process.stdin.on("data", (d) => { n += d.length }); process.stdin.on("end", () => console.log("ended " + n))`)
  expect(await runner.run(spec(file))).toMatchObject({ end: "exit", output: "ended 0\n" })
})

test("it gets only the environment it is given", async () => {
  const file = await script("env.js", `console.log(JSON.stringify({ a: process.env.A_VAR ?? null, home: process.env.HOME ?? null }))`)
  const result = await runner.run(spec(file, [], { env: { PATH: path.dirname(process.execPath), A_VAR: "1" } }))
  expect(JSON.parse(result.output)).toEqual({ a: "1", home: null })
})

test("a program that does not exist fails with its reason and nothing else", async () => {
  const result = await runner.run({ ...spec("x"), file: path.join(dir, "no-such-program") })
  expect(result).toMatchObject({ end: "failed", code: null, output: "" })
  expect(result.error).toBe("ENOENT")
})

test("output beyond the limit is dropped, counted, and the program is still read to its end", async () => {
  const file = await script("big.js", `process.stdout.write("x".repeat(40000)); process.stdout.write("y".repeat(5000))`)
  const result = await runner.run(spec(file, [], { maxChars: 30_000 }))
  expect(result.end).toBe("exit")
  expect(result.output).toHaveLength(30_000)
  expect(result.output).toBe("x".repeat(30_000))
  expect(result.cut).toBe(15_000)
})

test("a program that runs too long is ended with its whole tree, grandchild included", async () => {
  const pidFile = path.join(dir, "pid.txt")
  const file = await script("tree.js", TREE)
  const started = Date.now()
  const result = await runner.run(spec(file, [pidFile], { timeoutMs: 700 }))
  expect(result.end).toBe("timeout")
  expect(Date.now() - started).toBeLessThan(10_000)
  await gone(pidFile)
  expect(runner.running()).toBe(0)
})

test.runIf(!windows)("a grandchild that ignores the polite end signal is ended for good", async () => {
  const pidFile = path.join(dir, "pid.txt")
  const file = await script("tree.js", TREE)
  const result = await runner.run(spec(file, [pidFile, "ignore"], { timeoutMs: 500 }))
  expect(result.end).toBe("timeout")
  await gone(pidFile)
})

test("a stop ends the tree and the result says stopped", async () => {
  const pidFile = path.join(dir, "pid.txt")
  const file = await script("tree.js", TREE)
  const stop = new AbortController()
  const running = runner.run(spec(file, [pidFile], { signal: stop.signal }))
  await vi.waitFor(async () => expect(Number(await readFile(pidFile, "utf8").catch(() => ""))).toBeGreaterThan(0), { timeout: 10_000 })
  expect(runner.running()).toBe(1)
  stop.abort()
  expect((await running).end).toBe("stopped")
  await gone(pidFile)
})

test("a stop before it starts runs nothing", async () => {
  const marker = path.join(dir, "ran.txt")
  const file = await script("mark.js", `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "x")`)
  const stop = new AbortController()
  stop.abort()
  expect((await runner.run(spec(file, [], { signal: stop.signal }))).end).toBe("stopped")
  await new Promise((resolve) => setTimeout(resolve, 300))
  await expect(readFile(marker, "utf8")).rejects.toThrow()
})

test("when Got6 exits, killAll ends every running tree", async () => {
  const pidFile = path.join(dir, "pid.txt")
  const file = await script("tree.js", TREE)
  const running = runner.run(spec(file, [pidFile]))
  await vi.waitFor(async () => expect(Number(await readFile(pidFile, "utf8").catch(() => ""))).toBeGreaterThan(0), { timeout: 10_000 })
  runner.killAll()
  const result = await running
  expect(result.end).toBe("exit")
  await gone(pidFile)
})

test("a child that keeps the output open after the program exits does not hold the run, and is ended", async () => {
  const pidFile = path.join(dir, "pid.txt")
  const file = await script("leave.js", `
const { spawn } = require("node:child_process")
const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: ["ignore", "inherit", "inherit"] })
require("node:fs").writeFileSync(process.argv[2], String(child.pid))
child.unref()
console.log("parent done")
`)
  const result = await runner.run(spec(file, [pidFile]))
  expect(result).toMatchObject({ end: "exit", code: 0 })
  expect(result.output).toContain("parent done")
  await gone(pidFile)
})

test.runIf(!windows)("when Got6 exits, a child that ignores the polite end signal is ended too", async () => {
  const pidFile = path.join(dir, "pid.txt")
  const file = await script("tree.js", TREE)
  const running = runner.run(spec(file, [pidFile, "ignore"]))
  await vi.waitFor(async () => expect(Number(await readFile(pidFile, "utf8").catch(() => ""))).toBeGreaterThan(0), { timeout: 10_000 })
  await new Promise((resolve) => setTimeout(resolve, 500))
  runner.killAll()
  await running
  await gone(pidFile)
})

test.runIf(!windows)("the program sees the name it was found by", async () => {
  const file = await script("name.js", `console.log(process.argv0)`)
  expect((await runner.run(spec(file, [], { argv0: "/shims/tool" }))).output).toBe("/shims/tool\n")
})
