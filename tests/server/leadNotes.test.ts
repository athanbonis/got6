import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { NewDoneEntry } from "../../src/shared/leadDone.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { createMemoryLeadDesk } from "../../src/server/lead/leadDesk.js"
import { checkNoteInput, checkNotePath, checkNoteText, leadWriteNote, MAX_NOTE_FILE, MAX_NOTE_TEXT, writeSpaceNote, type NoteInput } from "../../src/server/lead/leadNotes.js"
import { leadIntroText, leadMcpTools } from "../../src/server/lead/leadTools.js"
import { LEAD_TOOL_NAMES, LEAD_WRITE_NOTE_TOOL } from "../../src/server/engine/toolNames.js"
import { claudeLeadArgs, claudeReadOnlyArgs } from "../../src/server/engine/claude/claudeHeadless.js"

let root: string
let home: string

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "got6-lead-notes-"))
  home = path.join(root, "spaces", "plans")
  await mkdir(home, { recursive: true })
  await writeFile(path.join(home, "SPACE.md"), "# Plans\n")
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function input(file: string, text = "a line", mode: "append" | "replace" = "append"): NoteInput {
  const checked = checkNoteInput({ file, text, mode })
  if (!checked.ok) throw new Error(checked.error)
  return checked.value
}

test("paths: only notes/ or docs/, .md or .txt, plain names", () => {
  expect(checkNotePath("docs/plan.md")).toEqual({ ok: true, value: ["docs", "plan.md"] })
  expect(checkNotePath("notes/2026/12/today.txt")).toEqual({ ok: true, value: ["notes", "2026", "12", "today.txt"] })
  for (const bad of [
    "plan.md",
    "SPACE.md",
    "src/plan.md",
    "Docs/plan.md",
    "docs/../SPACE.md",
    "docs/./plan.md",
    "docs//plan.md",
    "docs/.hidden.md",
    "docs/.claude/settings.md",
    "/etc/passwd.md",
    "C:/Users/x/plan.md",
    "docs\\plan.md",
    "docs/plan.md:stream",
    "docs/plan.js",
    "docs/plan",
    "docs/.md",
    "docs/plan.md.",
    "docs/plan.md ",
    "docs/con.md",
    "docs/a/b/c/plan.md",
    "docs/plan\0.md",
    "",
    42,
    null,
  ]) {
    expect(checkNotePath(bad).ok, String(bad)).toBe(false)
  }
})

test("text: plain text up to the cap; input defaults to append and the desk", () => {
  expect(checkNoteText("line\n\tmore\r\n").ok).toBe(true)
  expect(checkNoteText("").ok).toBe(false)
  expect(checkNoteText("bell\u0007").ok).toBe(false)
  expect(checkNoteText("nul\0").ok).toBe(false)
  expect(checkNoteText("x".repeat(MAX_NOTE_TEXT + 1)).ok).toBe(false)
  expect(checkNoteInput({ file: "docs/a.md", text: "hi" })).toEqual({ ok: true, value: { space: null, file: "docs/a.md", parts: ["docs", "a.md"], text: "hi", mode: "append" } })
  expect(checkNoteInput({ file: "docs/a.md", text: "hi", mode: "delete" }).ok).toBe(false)
  expect(checkNoteInput({ file: "docs/a.md", text: "hi", space: 3 }).ok).toBe(false)
})

test("creates, appends and replaces inside docs and notes", async () => {
  const made = await writeSpaceNote(home, input("docs/plan.md", "one"))
  expect(made).toMatchObject({ ok: true, value: { created: true } })
  expect(await writeSpaceNote(home, input("docs/plan.md", "two"))).toMatchObject({ ok: true, value: { created: false } })
  expect(await readFile(path.join(home, "docs", "plan.md"), "utf8")).toBe("one\ntwo\n")
  await writeSpaceNote(home, input("docs/plan.md", "new", "replace"))
  expect(await readFile(path.join(home, "docs", "plan.md"), "utf8")).toBe("new\n")
  expect((await writeSpaceNote(home, input("notes/sub/today.txt", "x"))).ok).toBe(true)
  expect(await readFile(path.join(home, "notes", "sub", "today.txt"), "utf8")).toBe("x\n")
})

test("instruction files, hidden files and git checkouts are refused", async () => {
  expect((await writeSpaceNote(home, input("docs/CLAUDE.md"))).ok).toBe(false)
  expect((await writeSpaceNote(home, input("docs/agents.md"))).ok).toBe(false)
  expect((await writeSpaceNote(home, { parts: ["docs", ".env.md"], text: "x", mode: "append" })).ok).toBe(false)
  expect((await writeSpaceNote(home, { parts: ["SPACE.md"], text: "x", mode: "append" })).ok).toBe(false)
  await mkdir(path.join(home, "docs", "repo", ".git"), { recursive: true })
  expect((await writeSpaceNote(home, input("docs/repo/readme.md"))).ok).toBe(false)
  await mkdir(path.join(home, ".git"))
  expect((await writeSpaceNote(home, input("notes/a.md"))).ok).toBe(false)
})

test("a docs folder linked out of the space, or back to its top, is refused", async () => {
  const outside = path.join(root, "outside")
  await mkdir(outside)
  await symlink(outside, path.join(home, "docs"), "junction")
  expect((await writeSpaceNote(home, input("docs/plan.md"))).ok).toBe(false)
  await symlink(home, path.join(home, "notes"), "junction")
  expect((await writeSpaceNote(home, input("notes/plan.md"))).ok).toBe(false)
  await expect(readFile(path.join(outside, "plan.md"), "utf8")).rejects.toThrow()
  await expect(readFile(path.join(home, "plan.md"), "utf8")).rejects.toThrow()
})

test("a file link out of the space is refused", async () => {
  const outside = path.join(root, "secret.md")
  await writeFile(outside, "keep\n")
  await mkdir(path.join(home, "docs"))
  try {
    await symlink(outside, path.join(home, "docs", "plan.md"), "file")
  } catch {
    return // Windows without the right to make file links: the junction test covers links.
  }
  expect((await writeSpaceNote(home, input("docs/plan.md"))).ok).toBe(false)
  expect(await readFile(outside, "utf8")).toBe("keep\n")
})

test("big or non-text files and folders are refused", async () => {
  await mkdir(path.join(home, "docs", "dir.md"), { recursive: true })
  expect((await writeSpaceNote(home, input("docs/dir.md"))).ok).toBe(false)
  await writeFile(path.join(home, "docs", "bin.md"), Buffer.from([1, 0, 2]))
  expect((await writeSpaceNote(home, input("docs/bin.md"))).ok).toBe(false)
  await writeFile(path.join(home, "docs", "big.md"), "x".repeat(MAX_NOTE_FILE - 5))
  expect((await writeSpaceNote(home, input("docs/big.md", "more than five"))).ok).toBe(false)
  expect((await writeSpaceNote(home, input("docs/big.md", "small", "replace"))).ok).toBe(true)
})

const SNAPSHOT: EngineSnapshot = { spaces: [{ id: "desk", label: "Lead desk" }, { id: "w1", label: "Plans" }, { id: "w2", label: "Repo" }], agents: [] }

test("the lead's write goes to a plain space's folder, is logged, and obeys the switch", async () => {
  const done: NewDoneEntry[] = []
  let on = true
  const deps = {
    on: () => on,
    plainHome: async (space: { id: string }) => (space.id === "w1" ? home : space.id === "desk" ? path.join(root, "spaces", "lead-desk") : null),
    deskWorkspaceId: () => "desk",
    done: async (entry: NewDoneEntry) => void done.push(entry),
  }
  expect(await leadWriteNote(deps, { ...input("docs/plan.md"), space: "plans" }, SNAPSHOT)).toMatchObject({ ok: true })
  expect(done).toEqual([{ tool: "write_note", targets: [{ kind: "space", id: "w1", name: "Plans", workspaceId: "w1" }], summary: "Created docs/plan.md", result: "added" }])
  await mkdir(path.join(root, "spaces", "lead-desk"))
  expect(await leadWriteNote(deps, input("notes/log.md"), SNAPSHOT)).toMatchObject({ ok: true })
  expect(await readFile(path.join(root, "spaces", "lead-desk", "notes", "log.md"), "utf8")).toBe("a line\n")
  expect(await leadWriteNote(deps, { ...input("docs/plan.md"), space: "Repo" }, SNAPSHOT)).toMatchObject({ ok: false })
  expect(await leadWriteNote(deps, { ...input("docs/plan.md"), space: "nope" }, SNAPSHOT)).toMatchObject({ ok: false })
  on = false
  expect(await leadWriteNote(deps, { ...input("docs/plan.md"), space: "Plans" }, SNAPSHOT)).toMatchObject({ ok: false })
  expect(done).toHaveLength(2)
})

function tools(writeNote?: Parameters<typeof leadMcpTools>[0]["writeNote"]) {
  const desk = createMemoryLeadDesk()
  return leadMcpTools({
    active: () => "ok",
    snapshot: () => SNAPSHOT,
    messages: () => [],
    acknowledged: () => new Set(),
    waiting: () => new Map(),
    deskWorkspaceId: () => "desk",
    decisions: () => desk.data().decisions,
    addDecision: (decision) => desk.addDecision(decision),
    withdraw: (id, reason) => desk.close(id, { how: "withdrawn", at: "t", reason }),
    ...(writeNote ? { writeNote } : {}),
  })
}

test("write_note is offered only when wired, checks input first, and is pre-allowed for the lead only", async () => {
  expect(tools().some((tool) => tool.name === LEAD_WRITE_NOTE_TOOL)).toBe(false)
  const seen: NoteInput[] = []
  const tool = tools(async (note) => (seen.push(note), { ok: true, text: "written" })).find((candidate) => candidate.name === LEAD_WRITE_NOTE_TOOL)
  expect(tool).toBeDefined()
  expect(await tool!.call({ file: "../x.md", text: "hi" })).toMatchObject({ isError: true })
  expect(seen).toEqual([])
  expect(await tool!.call({ file: "docs/x.md", text: "hi", space: "Plans" })).toEqual({ text: "written", isError: false })
  expect(seen).toEqual([{ space: "Plans", file: "docs/x.md", parts: ["docs", "x.md"], text: "hi", mode: "append" }])
  expect(LEAD_TOOL_NAMES).toContain(LEAD_WRITE_NOTE_TOOL)
  expect(claudeLeadArgs()[1]).toContain(`mcp__got6__${LEAD_WRITE_NOTE_TOOL}`)
  // Claude's own file-writing tools stay off for the lead.
  expect(claudeReadOnlyArgs()).toEqual(["--disallowedTools", "Edit,Write,NotebookEdit"])
  const intro = leadIntroText("Lead", "")
  expect(intro).toContain(LEAD_WRITE_NOTE_TOOL)
  expect(intro).toContain("got6 status --json")
})
