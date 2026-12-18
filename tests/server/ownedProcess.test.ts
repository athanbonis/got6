import { realpath, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { expect, test } from "vitest"
import { ownedSpawn, runEnv, spawnOwnedProcess } from "../../src/server/engine/ownedProcess.js"
import { tempDir } from "./tempDir.js"

const SESSION = "s".repeat(64)
const HOOK = "h".repeat(64)

test("a run never inherits a variable holding Got6's session key or hook token", () => {
  const parent = { PATH: "/bin", LEAK: SESSION, URL: `http://127.0.0.1/?key=${SESSION}`, HOOKY: `x${HOOK}` }
  const env = runEnv(parent, { GOT6_PANE_ID: "p1", GOT6_MCP_TOKEN: "run-token-abc" }, [SESSION, HOOK])
  expect(env).toEqual({ PATH: "/bin", GOT6_PANE_ID: "p1", GOT6_MCP_TOKEN: "run-token-abc" })
  expect(JSON.stringify(env)).not.toContain(SESSION)
  expect(JSON.stringify(env)).not.toContain(HOOK)
})

test("a provider key in the owner's environment is dropped from every run; only the late slot puts it back", () => {
  const key = "sk-test-0123456789abcdef"
  const parent = { PATH: "/bin", OR_KEY: key }
  expect(runEnv(parent, {}, [key])).toEqual({ PATH: "/bin" })
  expect(runEnv(parent, {}, [key], { ANTHROPIC_AUTH_TOKEN: key })).toEqual({ PATH: "/bin", ANTHROPIC_AUTH_TOKEN: key })
})

// A stand-in child (node itself, never claude): prints its folder, echoes input upper-cased, exits 7 when input ends.
const ECHO = `process.stdout.write(process.cwd() + "\\n"); process.stdin.setEncoding("utf8"); process.stdin.on("data", (d) => process.stdout.write(d.toUpperCase())); process.stdin.on("end", () => process.exit(7))`

test("the child runs in the given folder with no shell; input goes in once and output comes back; closing input ends it", async () => {
  const dir = await realpath(await tempDir("got6-owned-"))
  try {
    const script = path.join(dir, "echo.cjs")
    await writeFile(script, ECHO)
    const proc = spawnOwnedProcess(process.execPath, [script], dir)
    let output = ""
    proc.onOutput((chunk) => {
      output += chunk
    })
    const exited = new Promise<number | null>((resolve) => proc.onExit((code) => resolve(code)))
    expect(proc.write("hello; $(x) && y\n")).toBe(true)
    proc.closeInput()
    expect(proc.write("again\n")).toBe(false)
    expect(await exited).toBe(7)
    expect(output).toContain("HELLO; $(X) && Y\n")
    expect(output.toLowerCase()).toContain(dir.toLowerCase())
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 15_000)

test("kill ends a running child; a missing command reports why it could not run", async () => {
  const proc = spawnOwnedProcess(process.execPath, ["-e", "setInterval(() => {}, 1000)"], await tempDir("got6-owned-cwd-"))
  const exited = new Promise<void>((resolve) => proc.onExit(() => resolve()))
  await proc.kill()
  await exited
  const missing = spawnOwnedProcess("got6-no-such-command-xyz", [], await tempDir("got6-owned-cwd-"))
  expect(await new Promise((resolve) => missing.onExit((_code, error) => resolve(error)))).toBe("ENOENT")
}, 15_000)

// The child is one this test started (node itself).
test("killNow ends a running child synchronously; after it exited it does nothing", async () => {
  const proc = spawnOwnedProcess(process.execPath, ["-e", "setInterval(() => {}, 1000)"], await tempDir("got6-owned-cwd-"))
  const exited = new Promise<void>((resolve) => proc.onExit(() => resolve()))
  proc.killNow()
  await exited
  expect(() => proc.killNow()).not.toThrow()
}, 15_000)

test("a wrapper decides the command that is run; the process is that one", async () => {
  const seen: string[] = []
  const spawn = ownedSpawn(() => [], (command, args) => (seen.push(command), { command: process.execPath, args: ["-e", "process.stdout.write('wrapped')", command, ...args] }))
  const proc = spawn("claude", ["-p"], process.cwd())
  let out = ""
  proc.onOutput((chunk) => (out += chunk))
  await new Promise<void>((resolve) => proc.onClose?.(resolve))
  expect(seen).toEqual(["claude"])
  expect(out).toBe("wrapped")
})
