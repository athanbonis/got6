import { expect, test } from "vitest"
import { openTerminalWindow, type TerminalDeps, type WindowSpawnOptions } from "../../src/server/shell/terminalWindow.js"

type Call = { file: string; args: string[]; options: WindowSpawnOptions }

// A spawner that records and never starts anything; missing lists programs that are "not installed".
function fakeDeps(platform: NodeJS.Platform, env: Record<string, string> = {}, missing: readonly string[] = []) {
  const calls: Call[] = []
  const scripts: { file: string; text: string }[] = []
  const deps: TerminalDeps = {
    platform,
    env,
    homedir: platform === "win32" ? "C:\\Users\\me" : "/home/me",
    spawn: async (file, args, options) => {
      if (missing.includes(file)) throw Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" })
      calls.push({ file, args, options })
    },
    writeScript: async (file, text) => void scripts.push({ file, text }),
    tempDir: "/tmp",
    newName: () => "n1",
  }
  return { deps, calls, scripts }
}

const RUN = { command: "claude", env: { CLAUDE_CONFIG_DIR: "C:\\Users\\me\\.claude-smt\" & calc & \"" } }

test("Windows: a new PowerShell window through cmd's start, full paths, the folder only in the child's env", async () => {
  const { deps, calls } = fakeDeps("win32", { SystemRoot: "C:\\Windows", PATH: "p" })
  expect(await openTerminalWindow(RUN, deps)).toEqual({ ok: true })
  expect(calls).toHaveLength(1)
  const [call] = calls
  expect(call?.file).toBe("C:\\Windows\\System32\\cmd.exe")
  expect(call?.args).toEqual(["/d", "/c", "start", "", "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", "-NoExit", "-Command", "claude"])
  expect(call?.options.env).toEqual({ SystemRoot: "C:\\Windows", PATH: "p", CLAUDE_CONFIG_DIR: RUN.env.CLAUDE_CONFIG_DIR })
  expect(call?.options.cwd).toBe("C:\\Users\\me")
  expect(call?.args.join(" ")).not.toContain("calc")
})

test("macOS: Terminal opens a one-time script that sets the env single-quoted and removes itself", async () => {
  const { deps, calls, scripts } = fakeDeps("darwin")
  expect(await openTerminalWindow({ command: "claude", env: { CLAUDE_CONFIG_DIR: "/Users/me/it's $(x)" } }, deps)).toEqual({ ok: true })
  expect(scripts).toEqual([{ file: "/tmp/got6-sign-in-n1.command", text: "#!/bin/sh\nrm -f \"$0\"\ncd '/home/me'\nexport CLAUDE_CONFIG_DIR='/Users/me/it'\\''s $(x)'\nexec claude\n" }])
  expect(calls.map((c) => [c.file, c.args])).toEqual([["/usr/bin/open", ["-a", "Terminal", "/tmp/got6-sign-in-n1.command"]]])
})

test("macOS: when Terminal can't be opened, the script is removed", async () => {
  const { deps } = fakeDeps("darwin", {}, ["/usr/bin/open"])
  const removed: string[] = []
  deps.removeScript = async (file) => void removed.push(file)
  expect(await openTerminalWindow(RUN, deps)).toEqual({ ok: false, error: "failed" })
  expect(removed).toEqual(["/tmp/got6-sign-in-n1.command"])
})

test("macOS: when the script can't be written, whatever was made is removed", async () => {
  const { deps } = fakeDeps("darwin")
  const removed: string[] = []
  deps.writeScript = async () => {
    throw new Error("disk full")
  }
  deps.removeScript = async (file) => void removed.push(file)
  expect(await openTerminalWindow(RUN, deps)).toEqual({ ok: false, error: "failed" })
  expect(removed).toEqual(["/tmp/got6-sign-in-n1.command"])
})

test("Linux: the first terminal that starts; none, or no display, is no_terminal so the page shows the line", async () => {
  const some = fakeDeps("linux", { DISPLAY: ":0" }, ["x-terminal-emulator"])
  expect(await openTerminalWindow(RUN, some.deps)).toEqual({ ok: true })
  expect(some.calls.map((c) => [c.file, c.args, c.options.env.CLAUDE_CONFIG_DIR, c.options.detached])).toEqual([["gnome-terminal", ["--", "claude"], RUN.env.CLAUDE_CONFIG_DIR, true]])
  const none = fakeDeps("linux", { DISPLAY: ":0" }, ["x-terminal-emulator", "gnome-terminal", "konsole", "xfce4-terminal", "xterm"])
  expect(await openTerminalWindow(RUN, none.deps)).toEqual({ ok: false, error: "no_terminal" })
  const headless = fakeDeps("linux")
  expect(await openTerminalWindow(RUN, headless.deps)).toEqual({ ok: false, error: "no_terminal" })
  expect(headless.calls).toEqual([])
})

test("a command that is not a plain program name, or an odd env name, opens nothing", async () => {
  for (const run of [{ command: "claude & calc", env: {} as Record<string, string> }, { command: "-x", env: {} }, { command: "C:\\x\\claude", env: {} }, { command: "claude", env: { "A=B": "x" } }]) {
    const { deps, calls } = fakeDeps("win32")
    expect(await openTerminalWindow(run, deps)).toEqual({ ok: false, error: "bad_command" })
    expect(calls).toEqual([])
  }
})

test("a spawn that fails on Windows or macOS is failed", async () => {
  const { deps } = fakeDeps("win32", {}, ["C:\\Windows\\System32\\cmd.exe"])
  expect(await openTerminalWindow(RUN, deps)).toEqual({ ok: false, error: "failed" })
})
