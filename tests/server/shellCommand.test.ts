import { rm } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { createOutputKeeper, realShellLaunch, shellEnv, shellLaunch, spawnShell, type ShellProcess } from "../../src/server/shell/shellCommand.js"
import { makeTempDir } from "./tempDir.js"

vi.setConfig({ testTimeout: 30_000 })

let dir: string
beforeEach(async () => {
  dir = await makeTempDir("got6-shell-")
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

test("Windows uses pwsh when found, else Windows PowerShell, with the command as one argument", () => {
  const pwsh = shellLaunch("win32", {}, (name) => (name === "pwsh" ? "C:\\pwsh\\pwsh.exe" : null))
  expect(pwsh.file).toBe("C:\\pwsh\\pwsh.exe")
  expect(pwsh.args('echo "a b"; dir')).toEqual(["-NoProfile", "-NonInteractive", "-Command", 'echo "a b"; dir'])
  expect(shellLaunch("win32", {}, (name) => (name === "powershell" ? "C:\\ps\\powershell.exe" : null)).file).toBe("C:\\ps\\powershell.exe")
  // Never a bare name: Windows would look in the run's folder (a cloned repo) first.
  expect(shellLaunch("win32", { SystemRoot: "C:\\Windows" }, () => null).file).toBe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe")
  expect(shellLaunch("win32", {}, () => null).file).toBe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe")
})

test("elsewhere the owner's absolute $SHELL, else /bin/sh, with -c", () => {
  expect(shellLaunch("linux", { SHELL: "/bin/zsh" }, () => null).file).toBe("/bin/zsh")
  expect(shellLaunch("darwin", { SHELL: "zsh" }, () => null).file).toBe("/bin/sh")
  expect(shellLaunch("linux", {}, () => null).args("ls -la")).toEqual(["-c", "ls -la"])
})

test("a command starting with - is never read as an option", () => {
  expect(shellLaunch("linux", {}, () => null).args("-x")).toEqual(["-c", " -x"])
  expect(shellLaunch("win32", {}, () => null).args("-x").at(-1)).toBe(" -x")
})

test("the environment keeps everything but values holding Got6's secrets", () => {
  const secret = "s".repeat(32)
  const env = shellEnv({ PATH: "/bin", HOME: "/h", LEAK: `x${secret}`, EMPTY: undefined }, [secret, "short"])
  expect(env).toEqual({ PATH: "/bin", HOME: "/h" })
})

test("the output keeper keeps the end and counts what it cut", () => {
  const keeper = createOutputKeeper(10)
  keeper.add("12345")
  keeper.add("67890ABC")
  expect(keeper.text()).toBe("4567890ABC")
  expect(keeper.cut()).toBe(3)
  for (let index = 0; index < 100; index++) keeper.add("xy")
  expect(keeper.text()).toBe("xyxyxyxyxy")
  expect(keeper.cut()).toBe(203)
})

// The launch is Node itself, so the command is JavaScript and the test runs the same on every OS.
const nodeLaunch = { file: process.execPath, args: (command: string) => ["-e", command] }

function finished(child: ShellProcess): Promise<{ code: number | null; error: string | null; output: string }> {
  let output = ""
  child.onOutput((chunk) => {
    output += chunk
  })
  return new Promise((resolve) => child.onExit((code, error) => resolve({ code, error, output })))
}

test("runs in the folder with stdin closed, stdout and stderr together, and gives the exit code", async () => {
  const child = spawnShell(nodeLaunch, "console.log(process.cwd()); console.error('warn'); process.stdin.on('data', () => console.log('got input')).on('end', () => { console.log('no input'); process.exit(3) })", dir, { ...process.env, MARK: "1" })
  const result = await finished(child)
  expect(result.code).toBe(3)
  expect(result.error).toBeNull()
  expect(result.output).toContain("warn")
  expect(result.output).toContain("no input")
  expect(result.output.toLowerCase()).toContain(path.basename(dir).toLowerCase())
})

test("kill ends the process and what it started", async () => {
  const child = spawnShell(nodeLaunch, "require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit' }); console.log('up'); setTimeout(() => {}, 60000)", dir, process.env)
  const done = finished(child)
  await new Promise<void>((resolve) => child.onOutput((chunk) => chunk.includes("up") && resolve()))
  child.kill()
  const result = await done
  expect(result.code).not.toBe(0)
})

test("a program that cannot start says so", async () => {
  const result = await finished(spawnShell({ file: path.join(dir, "missing-shell"), args: () => [] }, "x", dir, process.env))
  expect(result.code).toBeNull()
  expect(result.error).not.toBeNull()
})

test("the real shell runs a command line", async () => {
  const launch = realShellLaunch()
  const result = await finished(spawnShell(launch, `node -e "process.stdout.write('a' + 'b')"`, dir, process.env))
  expect(result.output).toContain("ab")
  expect(result.code).toBe(0)
})
