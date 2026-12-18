import { expect, test } from "vitest"
import type { Note, NoteHandover } from "../../src/shared/types.js"
import { foldNotes, isRoutineNote, notebookLineText, withoutFinishedSetups } from "../../web/src/noteFold.js"

let n = 0
const note = (text: string, extra: Partial<Note> = {}): Note => ({ kind: "note", id: `n${++n}`, workspaceId: "w1", paneId: "w1:p1", agentName: "Ada", text, at: "2026-12-18T10:00:00Z", ...extra })
const compact = (tokens: number, paneId = "w1:p1"): Note => note("compacted", { paneId, handover: { kind: "compact", tokens } satisfies NoteHandover })

test("Got6's own record-keeping notes are routine; anything else, or with a job or limit, is not", () => {
  expect(isRoutineNote(note("Added PR #12 to Links"))).toBe(true)
  expect(isRoutineNote(note("Setting up worktree…"))).toBe(true)
  expect(isRoutineNote(note("Worktree set up in 4s."))).toBe(true)
  expect(isRoutineNote(note("Permissions set to Auto (safe)"))).toBe(true)
  expect(isRoutineNote(note("Something brand new happened"))).toBe(false)
  expect(isRoutineNote(note("Added PR #12 to Links", { job: { id: "j1" } as Note["job"] }))).toBe(false)
  expect(isRoutineNote(note("Added a\nto Links"))).toBe(false)
})

test("a started setup goes once its end is in the chat, for the same agent only", () => {
  const start = note("Setting up worktree…")
  const other = note("Setting up worktree…", { paneId: "w1:p2" })
  const done = note("Worktree set up in 3s.")
  expect(withoutFinishedSetups([start, other, done]).map((x) => x.id)).toEqual([other.id, done.id])
})

test("back-to-back compactions of one agent fold into the newest, with a count", () => {
  const a = compact(127_000)
  const b = compact(131_000)
  const items = foldNotes([a, b])
  expect(items).toEqual([{ kind: "notebook", note: b, count: 2 }])
  expect(notebookLineText(b, 2, false)).toBe("Compacted 2×")
  expect(notebookLineText(a, 1, false)).toBe("Compacted at 127k")
  expect(notebookLineText(a, 1, true)).toBe("Ada compacted at 127k")
})

test("another agent's compaction or a handover does not fold into a compaction", () => {
  const items = foldNotes([compact(1000), compact(2000, "w1:p2"), note("h", { handover: { kind: "handover", tokens: null } })])
  expect(items.map((item) => (item.kind === "notebook" ? item.count : 0))).toEqual([1, 1, 1])
  expect(notebookLineText(note("h", { handover: { kind: "handover", tokens: null } }), 1, false)).toBe("Handed over")
  expect(notebookLineText(note("s", { shift: true }), 1, true)).toBe("New shift · Ada")
})

test("routine notes gather in one run; a note to act on and a warned handover stay whole", () => {
  const r1 = note("Added PR #1 to Links")
  const plain = note("Your message waits for Ada")
  const r2 = note("Worktree set up in 2s.")
  const warned = compact(5000)
  const items = foldNotes([r1, plain, r2, warned], (x) => x.id === warned.id)
  expect(items).toEqual([{ kind: "routine", notes: [r1, r2] }, { kind: "plain", note: plain }, { kind: "plain", note: warned }])
})
