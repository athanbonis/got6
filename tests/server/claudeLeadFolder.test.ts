import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { expect, test } from "vitest"
import { CLAUDE_HEADLESS } from "../../src/server/engine/claude/claudeHeadless.js"
import { LEAD_NOTES_RULES, mergeLeadSettings, prepareClaudeLeadFolder } from "../../src/server/engine/claude/claudeLeadFolder.js"
import { createProcessEngine } from "../../src/server/engine/processEngine.js"
import { createMemoryEngineEvents } from "../../src/server/engine/engineEvents.js"
import { createMemoryEngineSessions, createMemoryEngineSpaces, type EngineSession } from "../../src/server/engine/engineSessions.js"
import type { OwnedProcess } from "../../src/server/engine/ownedProcess.js"
import { makeTempDir } from "./tempDir.js"

class QuietProcess implements OwnedProcess {
  constructor(
    readonly command: string,
    readonly args: readonly string[],
    readonly cwd: string,
  ) {}
  write(): boolean {
    return true
  }
  closeInput(): void {}
  async kill(): Promise<void> {}
  killNow(): void {}
  onOutput(): void {}
  onExit(): void {}
}

function written(text: string | null): Record<string, unknown> {
  const merged = mergeLeadSettings(text)
  if (merged.kind !== "write") throw new Error(merged.kind)
  return JSON.parse(merged.text) as Record<string, unknown>
}

test("a missing or empty file gets both rules", () => {
  expect(written(null)).toEqual({ permissions: { allow: ["Edit(/notes/**)", "Write(/notes/**)"] } })
  expect(written("")).toEqual({ permissions: { allow: [...LEAD_NOTES_RULES] } })
})

test("other keys are kept", () => {
  const out = written(JSON.stringify({ model: "x", permissions: { deny: ["Bash(rm:*)"] }, env: { A: "1" } }))
  expect(out).toEqual({ model: "x", env: { A: "1" }, permissions: { deny: ["Bash(rm:*)"], allow: [...LEAD_NOTES_RULES] } })
})

test("existing allow entries are kept and nothing is duplicated", () => {
  expect(written(JSON.stringify({ permissions: { allow: ["Bash(ls)", "Edit(/notes/**)"] } }))).toEqual({ permissions: { allow: ["Bash(ls)", "Edit(/notes/**)", "Write(/notes/**)"] } })
  expect(mergeLeadSettings(JSON.stringify({ permissions: { allow: [...LEAD_NOTES_RULES] } }))).toEqual({ kind: "same" })
})

test("a file that is not valid JSON or the wrong shape is left alone", async () => {
  expect(mergeLeadSettings("{ nope")).toEqual({ kind: "invalid" })
  expect(mergeLeadSettings("[]")).toEqual({ kind: "invalid" })
  expect(mergeLeadSettings(JSON.stringify({ permissions: { allow: "x" } }))).toEqual({ kind: "invalid" })
  const dir = await makeTempDir("lead-folder-")
  await mkdir(path.join(dir, ".claude"))
  await writeFile(path.join(dir, ".claude", "settings.json"), "{ nope")
  const logged: string[] = []
  prepareClaudeLeadFolder(dir, (line) => logged.push(line))
  expect(await readFile(path.join(dir, ".claude", "settings.json"), "utf8")).toBe("{ nope")
  expect(logged).toHaveLength(1)
})

test("prepare creates the file, and a second call changes nothing", async () => {
  const dir = await makeTempDir("lead-folder-")
  prepareClaudeLeadFolder(dir)
  const file = path.join(dir, ".claude", "settings.json")
  const first = await readFile(file, "utf8")
  expect(JSON.parse(first)).toEqual({ permissions: { allow: [...LEAD_NOTES_RULES] } })
  const writes: string[] = []
  prepareClaudeLeadFolder(dir, undefined, { isFolder: () => true, read: () => first, write: (f) => writes.push(f) })
  expect(writes).toEqual([])
})

test("a folder that is not there is not created", async () => {
  const dir = await makeTempDir("lead-folder-")
  const gone = path.join(dir, "gone")
  prepareClaudeLeadFolder(gone)
  await expect(readFile(path.join(gone, ".claude", "settings.json"), "utf8")).rejects.toThrow()
})

test("starting the lead prepares its folder; another agent's start does not", async () => {
  const prepared: string[] = []
  const session = (paneId: string, cwd: string): EngineSession => ({ paneId, tabId: `t-${paneId}`, workspaceId: "w1", spaceLabel: "desk", name: paneId, agentType: "claude", sessionId: `s-${paneId}`, cwd })
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [session("lead", "/desk"), session("other", "/repo")]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd) => new QuietProcess(command, args, cwd),
    headlessFor: () => ({ ...CLAUDE_HEADLESS, prepareLeadFolder: (folder: string) => void prepared.push(folder) }),
    leadOf: (paneId) => paneId === "lead",
  })
  await engine.prompt("lead", "hi")
  await engine.prompt("other", "hi")
  expect(prepared).toEqual(["/desk"])
})
