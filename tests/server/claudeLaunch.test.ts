import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, expect, test } from "vitest"
import { claudeInstallHint, claudeLaunch } from "../../src/server/engine/claude/claudeLaunch.js"
import { findProgram, shimProgram } from "../../src/server/shell/programPath.js"

// npm's cmd-shim for a package whose bin is a native program (no node in between).
const EXE_SHIM = `@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n`
// npm's cmd-shim for a script bin: it names node.exe too, which is never taken as the program.
const JS_SHIM = `@ECHO off\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n)\r\n"%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n`

let dir: string | null = null
afterEach(async () => {
  if (dir !== null) await rm(dir, { recursive: true, force: true })
  dir = null
})

test("an npm shim for a native bin names that program; node.exe and other names are not taken", () => {
  expect(shimProgram(EXE_SHIM, "C:\\npm", "claude")).toBe("C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe")
  expect(shimProgram(EXE_SHIM, "C:\\npm", "codex")).toBeNull()
  expect(shimProgram(JS_SHIM, "C:\\npm", "claude")).toBeNull()
  expect(shimProgram(JS_SHIM, "C:\\npm", "node")).toBe("C:\\npm\\node.exe")
})

test("outside Windows claude starts by its name, as before", () => {
  expect(claudeLaunch({ PATH: "/nowhere" }, "linux")).toEqual({ file: "claude", prefix: [] })
  expect(claudeLaunch({ PATH: "/nowhere" }, "darwin")).toEqual({ file: "claude", prefix: [] })
})

test("on Windows with nothing runnable, the plain name, so the start note says what is missing", () => {
  expect(claudeLaunch({ Path: "C:\\nowhere" }, "win32")).toEqual({ file: "claude", prefix: [] })
  expect(claudeInstallHint("win32")).toBe("Install Claude Code (irm https://claude.ai/install.ps1 | iex), then check again in Setup.")
})

// The file checks skip the executable bit only on Windows, and shim paths are Windows paths.
test.runIf(process.platform === "win32")("Windows: claude.exe on PATH, or the program an npm claude.cmd names", async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-claude-launch-"))
  const native = path.join(dir, "native")
  const npm = path.join(dir, "npm")
  await mkdir(native)
  await mkdir(path.join(npm, "node_modules", "@anthropic-ai", "claude-code", "bin"), { recursive: true })
  await writeFile(path.join(native, "claude.exe"), "")
  await writeFile(path.join(npm, "claude.cmd"), EXE_SHIM)
  await writeFile(path.join(npm, "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe"), "")
  expect(claudeLaunch({ Path: native }, "win32")).toEqual({ file: path.join(native, "claude.exe"), prefix: [] })
  expect(findProgram("claude", { Path: npm }, "win32")).toEqual({ ok: true, launch: { file: path.win32.join(npm, "node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"), prefix: [] } })
})
