import { beforeEach, expect, test } from "vitest"
import { ASK_MARGIN_PERCENT, askMarkTokens, createCompactionSave, type CompactionSave } from "../../src/server/handover/compactionSave.js"
import { notebookSaveAsk } from "../../src/server/handover/handoverText.js"
import { compactContext } from "../../src/server/engine/claude/compactHook.js"
import { memoryNotebooks } from "../../src/server/handover/notebooks.js"
import type { EngineEvent } from "../../src/server/engine/engineEvents.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"

type Agent = EngineSnapshot["agents"][number]
const agent = (over: Partial<Agent> = {}): Agent => ({ paneId: "p1", tabId: "t1", workspaceId: "w1", name: "fixer", agentType: "codex", status: "working", sessionId: "s1", cwd: "/x", ...over })

let current: Agent
let sent: string[]
let steerResult: boolean
let notes: { text: string; handover?: unknown }[]
let on: boolean
let busy: boolean
let guardBusy: boolean
let notebooks: ReturnType<typeof memoryNotebooks>
let save: CompactionSave
// Handover mark 200k, compaction at 245k: ask at min(200k, 220.5k).
const HANDOVER = 200_000
const POINT = 245_000

const reading = (tokens: number, over: Partial<Extract<EngineEvent, { kind: "contextLive" }>> = {}): EngineEvent => ({ kind: "contextLive", paneId: "p1", sessionId: "s1", tokens, windowSize: 272_000, compactAt: POINT, ...over })
const compaction = (phase: "started" | "ended", sessionId: string | null = "s1"): EngineEvent => ({ kind: "compaction", paneId: "p1", sessionId, phase })

beforeEach(() => {
  current = agent()
  sent = []
  steerResult = true
  notes = []
  on = true
  busy = false
  guardBusy = false
  notebooks = memoryNotebooks()
  save = createCompactionSave({
    run: async (change) => (guardBusy ? { ok: false, error: "busy" } : { ok: true, value: await change({ spaces: [], agents: [current] }) }),
    on: () => on,
    handoverMark: () => HANDOVER,
    quickMark: () => HANDOVER,
    busy: () => busy,
    steer: async (_pane, text) => {
      if (steerResult) sent.push(text)
      return steerResult
    },
    notebooks,
    decisionsFileOf: () => "/d/decisions.md",
    restoreContext: (notebook, file) => compactContext(notebook, file, false),
    addNote: async (_source, text, _shift, _lead, handover) => void notes.push({ text, ...(handover === undefined ? {} : { handover }) }),
  })
})

test("the ask comes at the handover mark, but at least the margin below Codex's own point", () => {
  expect(ASK_MARGIN_PERCENT).toBe(10)
  expect(askMarkTokens(200_000, 245_000)).toBe(200_000)
  expect(askMarkTokens(240_000, 245_000)).toBe(220_500)
  expect(askMarkTokens(100_000, 245_000)).toBe(100_000)
})

test("one ask when the context passes the mark in a running turn, and never a second in the same window", async () => {
  await save.event(reading(150_000))
  expect(sent).toEqual([])
  await save.event(reading(201_000))
  expect(sent).toEqual([notebookSaveAsk("/d/decisions.md", true)])
  await save.event(reading(230_000))
  expect(sent).toHaveLength(1)
})

test("a refused or impossible steer is tried again at the next reading", async () => {
  steerResult = false
  await save.event(reading(201_000))
  steerResult = true
  await save.event(reading(202_000))
  expect(sent).toHaveLength(1)
})

test("no ask when the owner switched it off, a handover is under way, the agent is not working or the guard is busy", async () => {
  on = false
  await save.event(reading(201_000))
  on = true
  busy = true
  await save.event(reading(201_000))
  busy = false
  current = agent({ status: "idle" })
  await save.event(reading(201_000))
  current = agent()
  guardBusy = true
  await save.event(reading(201_000))
  expect(sent).toEqual([])
  guardBusy = false
  await save.event(reading(201_000))
  expect(sent).toHaveLength(1)
})

test("no ask for another agent or another session than the one that reported", async () => {
  current = agent({ sessionId: "s2" })
  await save.event(reading(201_000))
  current = agent({ paneId: "p9" })
  await save.event(reading(201_000))
  expect(sent).toEqual([])
})

test("a fresh session is a fresh window: asked again", async () => {
  await save.event(reading(201_000))
  current = agent({ sessionId: "s2" })
  await save.event(reading(201_000, { sessionId: "s2" }))
  expect(sent).toHaveLength(2)
})

test("a compaction after a saved notebook hands the notebook back once, by steer when the turn runs, and says so in one note", async () => {
  await save.event(reading(201_000))
  expect(await save.save(current, "s1", "# Goal\nShip it")).toBe(true)
  sent.length = 0
  await save.event(compaction("started"))
  // Codex reports the new, small size before it says the compaction ended: not the size for the note.
  await save.event(reading(17_000))
  await save.event(compaction("ended"))
  expect(sent).toHaveLength(1)
  expect(sent[0]).toContain("# Goal\nShip it")
  expect(sent[0]).toContain("Do not mention this in your reply")
  expect(notes).toEqual([{ text: "fixer compacted its context; its notebook was saved first.", handover: { kind: "compact", tokens: 201_000 } }])
  expect(save.takeRestore(current)).toBeNull()
  // The window is new: it is asked again at the mark.
  await save.event(reading(201_000))
  expect(sent).toHaveLength(2)
})

test("when the turn is over, the notebook waits for the next message and goes once; a refused send gives it back", async () => {
  await save.save(current, "s1", "# Goal\nShip it")
  steerResult = false
  await save.event(compaction("ended"))
  const text = save.takeRestore(current)
  expect(text).toContain("# Goal\nShip it")
  expect(save.takeRestore(current)).toBeNull()
  save.giveBackRestore(current, text ?? "")
  expect(save.takeRestore(current)).toBe(text)
  // Not for another session.
  save.giveBackRestore(current, "later")
  expect(save.takeRestore(agent({ sessionId: "s2" }))).toBeNull()
})

test("a compaction with no notebook saved is said honestly, and the agent is asked for one now", async () => {
  await save.event(compaction("ended"))
  expect(notes).toEqual([{ text: "fixer compacted its context before it saved a notebook. Got6 asked it to save one now." }])
  expect(sent).toEqual([notebookSaveAsk("/d/decisions.md", false)])
})

test("when that ask has to wait for the next message, the note says so", async () => {
  steerResult = false
  await save.event(compaction("ended"))
  expect(notes).toEqual([{ text: "fixer compacted its context before it saved a notebook. Got6 will ask for one with its next message." }])
  expect(save.takeRestore(current)).toBe(notebookSaveAsk("/d/decisions.md", false))
})

test("an ask that still waits when the compaction comes is not sent twice; one the agent had read is asked again", async () => {
  await save.event(reading(201_000))
  // Of the call the ask cancelled: it never saw it.
  await save.event(reading(246_000))
  await save.event(compaction("started"))
  await save.event(reading(20_000))
  await save.event(compaction("ended"))
  expect(sent).toHaveLength(1)
  expect(notes[0]?.text).toContain("Got6 asked it to save one now.")
  expect(save.takeRestore(current)).toBeNull()
  // The next window: the agent read the ask and did not save.
  await save.event(reading(201_000))
  await save.event(reading(210_000))
  await save.event(reading(215_000))
  await save.event(compaction("started"))
  await save.event(compaction("ended"))
  expect(sent).toHaveLength(3)
  expect(sent[2]).toBe(notebookSaveAsk("/d/decisions.md", false))
})

test("switched off, a compaction brings no note and no text, now or later", async () => {
  await save.save(current, "s1", "# Goal\nA")
  on = false
  await save.event(compaction("ended"))
  await save.event(compaction("ended"))
  expect(sent).toEqual([])
  expect(notes).toEqual([])
  expect(save.takeRestore(current)).toBeNull()
})

test("a save from before the ask does not count as saved first, unless the ask was never sent", async () => {
  await save.save(current, "s1", "# Goal\nOld")
  await save.event(reading(201_000))
  await save.event(compaction("ended"))
  expect(notes[0]?.text).toContain("before it saved a notebook")
  notes.length = 0
  await save.save(current, "s1", "# Goal\nOld")
  steerResult = false
  await save.event(reading(201_000))
  await save.event(compaction("ended"))
  expect(notes[0]?.text).toContain("saved first")
})

test("a saved notebook in an earlier window is not counted for the next one", async () => {
  await save.save(current, "s1", "# Goal\nA")
  await save.event(compaction("ended"))
  sent.length = 0
  notes.length = 0
  await save.event(compaction("ended"))
  expect(notes[0]?.text).toContain("before it saved a notebook")
})

test("nothing is done for a compaction of an agent that is gone or a different session", async () => {
  current = agent({ sessionId: "s2" })
  await save.event(compaction("ended"))
  expect(sent).toEqual([])
  expect(notes).toEqual([])
})

test("two readings at once ask once", async () => {
  await Promise.all([save.event(reading(201_000)), save.event(reading(202_000))])
  expect(sent).toHaveLength(1)
})

const limit = (sessionId = "s1"): EngineEvent => ({ kind: "limit", paneId: "p1", workspaceId: "w1", agentName: "fixer", sessionId, resetsAt: null, window: null })
const ASK = notebookSaveAsk("/d/decisions.md", true)

test("a usage limit before the agent read the ask: it goes once more with the next message, and is not steered again", async () => {
  await save.event(reading(201_000))
  await save.event(limit())
  expect(save.takeRestore(current)).toBe(ASK)
  expect(save.takeRestore(current)).toBeNull()
  await save.event(reading(202_000))
  await save.event(reading(203_000))
  expect(sent).toEqual([ASK])
  // Refused again before it did anything: the message that carried it is in its session, so no further copy.
  await save.event(limit())
  expect(save.takeRestore(current)).toBeNull()
})

test("a usage limit after the agent read the ask, or after it saved, brings no second ask, and the save counts", async () => {
  await save.event(reading(201_000))
  await save.event(reading(202_000))
  await save.event(reading(203_000))
  await save.event(limit())
  expect(save.takeRestore(current)).toBeNull()

  current = agent({ sessionId: "s2" })
  await save.event(reading(201_000, { sessionId: "s2" }))
  await save.save(current, "s2", "# Goal\nShip it")
  await save.event(limit("s2"))
  expect(save.takeRestore(current)).toBeNull()
  await save.event(compaction("started", "s2"))
  await save.event(compaction("ended", "s2"))
  expect(notes.map((note) => note.text)).toEqual(["fixer compacted its context; its notebook was saved first."])
})

test("a notebook given back just before a usage limit is given back with the next message", async () => {
  await save.event(reading(201_000))
  await save.save(current, "s1", "# Goal\nShip it")
  await save.event(compaction("started"))
  await save.event(compaction("ended"))
  await save.event(limit())
  expect(save.takeRestore(current)).toContain("# Goal\nShip it")
  expect(save.takeRestore(current)).toBeNull()
})

test("the ask that goes with the next message is not doubled by a compaction before it is read", async () => {
  await save.event(reading(201_000))
  await save.event(limit())
  expect(save.takeRestore(current)).toBe(ASK)
  await save.event(compaction("started"))
  await save.event(compaction("ended"))
  expect(sent).toEqual([ASK])
  expect(save.takeRestore(current)).toBeNull()
})

test("a compaction the usage limit cut off leaves no trace: the save still counts for the next one", async () => {
  await save.event(reading(201_000))
  await save.save(current, "s1", "# Goal\nShip it")
  await save.event(compaction("started"))
  await save.event(limit())
  await save.event(reading(205_000))
  await save.event(compaction("started"))
  await save.event(compaction("ended"))
  expect(notes).toEqual([{ text: "fixer compacted its context; its notebook was saved first.", handover: { kind: "compact", tokens: 205_000 } }])
})

test("a usage limit of another session changes nothing", async () => {
  await save.event(reading(201_000))
  await save.event(limit("s9"))
  expect(save.takeRestore(current)).toBeNull()
})
