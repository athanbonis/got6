import { existsSync } from "node:fs"
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { decodePrevious, oldEntries, undoSetup, worktreeHookSettings, type SetupScripts } from "../../src/server/engine/claude/installHook.js"

const SESSION_START = { hooks: [{ type: "command", command: "powershell -File agent-state.ps1" }] }
const OTHER_STOP = { hooks: [{ type: "command", command: "notify-done.cmd", timeout: 10 }] }
const USER_STATUS_LINE = { type: "command", command: "bash ~/.claude/my-status.sh", padding: 2, refreshInterval: 5 }
const GUARD_MATCHER = "Edit|Write|MultiEdit|NotebookEdit|Bash|PowerShell"

let dir: string
let settingsPath: string
let scripts: SetupScripts

function scriptsUnder(root: string): SetupScripts {
  const hookDir = path.join(root, "src", "hook")
  return {
    stop: path.join(hookDir, "stop-hook.mjs"),
    subagent: path.join(hookDir, "subagent-hook.mjs"),
    prompt: path.join(hookDir, "prompt-hook.mjs"),
    guard: path.join(hookDir, "guard-hook.mjs"),
    worktree: path.join(hookDir, "worktree-hook.mjs"),
    statusline: path.join(hookDir, "statusline.mjs"),
  }
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-install-"))
  settingsPath = path.join(dir, "settings.json")
  scripts = scriptsUnder(path.join(dir, "app"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function readSettings(): Promise<Record<string, unknown>> {
  const parsed: unknown = JSON.parse(await readFile(settingsPath, "utf8"))
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object")
  return { ...parsed }
}

function entry(script: string) {
  return { hooks: [{ type: "command", command: `node "${script}" --got6-hook`, timeout: 5 }] }
}

function guardEntry(s: SetupScripts = scripts) {
  return { matcher: GUARD_MATCHER, hooks: [{ type: "command", command: `node "${s.guard}" --got6-hook`, timeout: 10 }] }
}

function enterEntry(s: SetupScripts = scripts) {
  return { matcher: "EnterWorktree", hooks: [{ type: "command", command: `node "${s.worktree}" --got6-hook`, timeout: 720 }] }
}

// What an older version wrote: its status line carries the user's own one, base64url-encoded.
function oldStatusLine(original: unknown, s: SetupScripts = scripts) {
  const payload = Buffer.from(JSON.stringify(original ?? null), "utf8").toString("base64url")
  return { type: "command", command: `node "${s.statusline.replaceAll("\\", "/")}" --got6-statusline-prev ${payload}` }
}

function oldHooks(s: SetupScripts = scripts) {
  return {
    Stop: [entry(s.stop)],
    SubagentStart: [entry(s.subagent)],
    SubagentStop: [entry(s.subagent)],
    UserPromptSubmit: [entry(s.prompt)],
    PreToolUse: [guardEntry(s)],
    PostToolUse: [enterEntry(s)],
  }
}

test("finds every old entry, from any checkout, and changes nothing", async () => {
  const other = scriptsUnder(path.join(dir, "elsewhere"))
  const text = JSON.stringify({ hooks: oldHooks(other), statusLine: oldStatusLine(USER_STATUS_LINE, other) })
  await writeFile(settingsPath, text)
  expect(await oldEntries(settingsPath, scripts)).toEqual(["Stop", "SubagentStart", "SubagentStop", "UserPromptSubmit", "PreToolUse", "PostToolUse", "statusLine"])
  expect(await readFile(settingsPath, "utf8")).toBe(text)
  expect(existsSync(`${settingsPath}.got6.bak`)).toBe(false)
})

test("an old entry without the marker is ours only at this checkout's exact path", async () => {
  await writeFile(settingsPath, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: `node "${scripts.stop}"` }] }], SubagentStart: [{ hooks: [{ type: "command", command: `node "${path.join(dir, "x", "src", "hook", "subagent-hook.mjs")}"` }] }] } }))
  expect(await oldEntries(settingsPath, scripts)).toEqual(["Stop"])
})

test("no settings file, or only the user's own entries, finds nothing", async () => {
  expect(await oldEntries(settingsPath, scripts)).toEqual([])
  await writeFile(settingsPath, JSON.stringify({ hooks: { SessionStart: [SESSION_START], Stop: [OTHER_STOP] }, statusLine: USER_STATUS_LINE }))
  expect(await oldEntries(settingsPath, scripts)).toEqual([])
})

test("removal takes out exactly the old entries, puts the status line back and keeps the user's own", async () => {
  await writeFile(settingsPath, JSON.stringify({ model: "invented-model", hooks: { SessionStart: [SESSION_START], Stop: [OTHER_STOP, ...oldHooks().Stop], PreToolUse: [guardEntry()] }, statusLine: oldStatusLine(USER_STATUS_LINE) }))
  const result = await undoSetup(settingsPath, scripts)
  expect(result).toEqual({ removed: ["Stop", "PreToolUse", "statusLine"], notes: [] })
  expect(await readSettings()).toEqual({ model: "invented-model", hooks: { SessionStart: [SESSION_START], Stop: [OTHER_STOP] }, statusLine: USER_STATUS_LINE })
  expect(await oldEntries(settingsPath, scripts)).toEqual([])
})

test("a user hook in the same group as ours stays", async () => {
  const shared = { hooks: [...OTHER_STOP.hooks, ...entry(scripts.stop).hooks] }
  await writeFile(settingsPath, JSON.stringify({ hooks: { Stop: [shared] } }))
  await undoSetup(settingsPath, scripts)
  expect(await readSettings()).toEqual({ hooks: { Stop: [OTHER_STOP] } })
})

test("a hooks section that held only ours goes; no original status line removes the key", async () => {
  await writeFile(settingsPath, JSON.stringify({ hooks: oldHooks(), statusLine: oldStatusLine(null) }))
  await undoSetup(settingsPath, scripts)
  expect(await readSettings()).toEqual({})
})

test("writes the first backup only, and leaves no temp file behind", async () => {
  const first = JSON.stringify({ hooks: oldHooks() })
  await writeFile(settingsPath, first)
  await writeFile(`${settingsPath}.got6.bak`, "earlier")
  await undoSetup(settingsPath, scripts)
  expect(await readFile(`${settingsPath}.got6.bak`, "utf8")).toBe("earlier")
  await rm(`${settingsPath}.got6.bak`)
  await writeFile(settingsPath, first)
  await undoSetup(settingsPath, scripts)
  expect(await readFile(`${settingsPath}.got6.bak`, "utf8")).toBe(first)
  expect((await readdir(dir)).filter((name) => name.endsWith(".tmp"))).toEqual([])
})

test("every cleanup also keeps a dated copy of the settings exactly as they were just before", async () => {
  const before = JSON.stringify({ model: "mine", hooks: oldHooks() })
  await writeFile(`${settingsPath}.got6.bak`, "months old")
  await writeFile(settingsPath, before)
  await undoSetup(settingsPath, scripts)
  const dated = (await readdir(dir)).filter((name) => /^settings\.json\.got6-\d{8}-\d{6}\.bak$/.test(name))
  expect(dated).toHaveLength(1)
  expect(await readFile(path.join(dir, dated[0]), "utf8")).toBe(before)
})

test("nothing to remove writes no dated copy", async () => {
  await writeFile(settingsPath, JSON.stringify({ statusLine: USER_STATUS_LINE }))
  await undoSetup(settingsPath, scripts)
  expect((await readdir(dir)).filter((name) => name.includes(".got6-"))).toEqual([])
})

test("nothing to remove writes nothing, and a missing file stays missing", async () => {
  expect(await undoSetup(settingsPath, scripts)).toEqual({ removed: [], notes: [] })
  expect(existsSync(settingsPath)).toBe(false)
  const text = JSON.stringify({ hooks: { Stop: [OTHER_STOP] } })
  await writeFile(settingsPath, text)
  await undoSetup(settingsPath, scripts)
  expect(await readFile(settingsPath, "utf8")).toBe(text)
  expect(existsSync(`${settingsPath}.got6.bak`)).toBe(false)
})

test("reads a settings file with a UTF-8 BOM", async () => {
  await writeFile(settingsPath, `\uFEFF${JSON.stringify({ hooks: oldHooks() })}`)
  expect(await oldEntries(settingsPath, scripts)).toHaveLength(6)
})

test("invalid JSON or an odd hooks shape is an error and changes nothing", async () => {
  await writeFile(settingsPath, "{ nope")
  await expect(oldEntries(settingsPath, scripts)).rejects.toThrow(/not valid JSON/)
  await expect(undoSetup(settingsPath, scripts)).rejects.toThrow(/nothing was changed/)
  await writeFile(settingsPath, JSON.stringify({ hooks: [] }))
  await expect(undoSetup(settingsPath, scripts)).rejects.toThrow(/hooks in/)
  expect(await readFile(settingsPath, "utf8")).toBe(JSON.stringify({ hooks: [] }))
})

test("an undecodable status line marker is left in place, with a note", async () => {
  await writeFile(settingsPath, JSON.stringify({ statusLine: { type: "command", command: "node x --got6-statusline-prev %%%" } }))
  expect(await undoSetup(settingsPath, scripts)).toEqual({ removed: [], notes: ["The status line was left in place: its saved original cannot be read."] })
  expect(decodePrevious("node x --got6-statusline-prev %%%")).toEqual({ ok: false })
})

test("worktreeHookSettings refuses a checkout path that cannot be quoted safely", () => {
  for (const bad of ['C:/a"b', "C:/a$b", "C:/a`b"]) {
    expect(() => worktreeHookSettings({ guard: `${bad}/src/hook/guard-hook.mjs`, worktree: scripts.worktree })).toThrow(/cannot run from a folder/)
  }
})

function runEntry(matcher: string, nodePath: string, script: string, timeout: number) {
  return { matcher, hooks: [{ type: "command", command: `"${nodePath}" "${script}" --got6-hook`, timeout }] }
}

test("worktreeHookSettings: the guard and enter entries, as settings for one run, with an absolute Node path", () => {
  const node = path.join(dir, "Got6", "node.exe")
  expect(JSON.parse(worktreeHookSettings(scripts, node))).toEqual({
    hooks: { PreToolUse: [runEntry(GUARD_MATCHER, node, scripts.guard, 10)], PostToolUse: [runEntry("EnterWorktree", node, scripts.worktree, 720)] },
  })
})

test("worktreeHookSettings runs the hooks with this Node by default, not node from PATH", () => {
  const settings = JSON.parse(worktreeHookSettings(scripts))
  expect(settings.hooks.PreToolUse[0].hooks[0].command).toBe(`"${process.execPath}" "${scripts.guard}" --got6-hook`)
})

test("worktreeHookSettings refuses a Node path that cannot be quoted safely", () => {
  expect(() => worktreeHookSettings(scripts, 'C:/a"b/node.exe')).toThrow(/cannot run from a folder/)
})
