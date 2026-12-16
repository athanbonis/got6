import { chmod, mkdtemp, mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { resolveProgram, sameProgram, type ProgramEnv } from "../../src/server/lead/commandProgram.js"

let dir: string
const windows = process.platform === "win32"

beforeEach(async () => {
  dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "got6-prog-")))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const io = (more: Partial<ProgramEnv> = {}): ProgramEnv => ({ env: { PATH: path.dirname(process.execPath) }, platform: process.platform, execPath: process.execPath, ...more })

test("a bare name is found on PATH and shown by its real path", async () => {
  const found = await resolveProgram("node", io())
  expect(found.ok).toBe(true)
  if (found.ok) expect(found.file).toBe(await realpath(found.file))
})

test("an empty or relative PATH entry (the working folder) is never searched", async () => {
  const name = windows ? "mytool.exe" : "mytool"
  await writeFile(path.join(dir, name), "x")
  if (!windows) await chmod(path.join(dir, name), 0o755)
  expect((await resolveProgram("mytool", io({ env: { PATH: "" } }))).ok).toBe(false)
  expect((await resolveProgram("mytool", io({ env: { PATH: `.${path.delimiter}${path.delimiter}relative` } }))).ok).toBe(false)
  expect((await resolveProgram("mytool", io({ env: { PATH: dir } }))).ok).toBe(true)
})

test("a relative path is refused, even one that exists", async () => {
  for (const program of ["./tool", "sub/tool", "../tool", "tool/"]) {
    const found = await resolveProgram(program, io())
    expect(found.ok).toBe(false)
  }
})

test("a name with odd characters is refused", async () => {
  for (const program of ["-rf", "a b", "a;b", "$HOME", "a*", "~", ".hidden"]) expect((await resolveProgram(program, io())).ok).toBe(false)
})

test("an absolute path is allowed and shows its real path", async () => {
  const found = await resolveProgram(process.execPath, io())
  expect(found.ok).toBe(true)
  if (found.ok) expect(found.file).toBe(await realpath(process.execPath))
})

test("an absolute path that is not a runnable file is not found", async () => {
  expect((await resolveProgram(path.join(dir, "nothing"), io())).ok).toBe(false)
  expect((await resolveProgram(dir, io())).ok).toBe(false)
})

test.runIf(!windows)("a link is shown by where it really points", async () => {
  const link = path.join(dir, "linked")
  await symlink(process.execPath, link)
  const found = await resolveProgram(link, io())
  expect(found.ok).toBe(true)
  if (found.ok) expect(found.file).toBe(await realpath(process.execPath))
})

test.runIf(!windows)("a file that is not executable is not found", async () => {
  const file = path.join(dir, "plain")
  await writeFile(file, "x")
  await chmod(file, 0o644)
  expect((await resolveProgram(file, io())).ok).toBe(false)
})

test("the same program compares equal, a different one does not", async () => {
  const a = await resolveProgram("node", io())
  const b = await resolveProgram("node", io())
  expect(sameProgram(a, b)).toBe(true)
  const none = await resolveProgram("no-such-program-here", io())
  expect(sameProgram(a, none)).toBe(false)
  expect(sameProgram(none, none)).toBe(false)
  if (a.ok) expect(sameProgram(a, { ...a, file: `${a.file}-other` })).toBe(false)
})

test.runIf(windows)("a .cmd that is not an npm shim is refused, never run through cmd.exe", async () => {
  await mkdir(path.join(dir, "bin"))
  const file = path.join(dir, "bin", "evil.cmd")
  await writeFile(file, "@echo off\r\ncalc.exe\r\n")
  const found = await resolveProgram(file, io())
  expect(found.ok).toBe(false)
})
