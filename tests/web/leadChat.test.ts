import { autoCancelledNoteText, choiceNoteText, couldNotStartNoteText, failedNoteText, firstMessageFailedNoteText, heldLostNoteText } from "../../src/server/handover/handoverText.js"
import { describe, expect, test } from "vitest"
import type { Decision } from "../../src/shared/leadDesk.js"
import type { DoneEntry } from "../../src/shared/leadDone.js"
import type { BoardCard } from "../../web/src/boardCards.js"
import {
  answeredLine,
  leadChatNotes,
  leadChatLines,
  withoutSystemPrompts,
  quietNoteText,
  shortTitle,
  leadNotResponding,
  chatCards,
  dockLines,
  backParts,
  eventIcon,
  isFirstRun,
  landingAskKey,
  landingDue,
  readLeadSeen,
  writeLeadSeen,
  leadStream,
  linkInLine,
  otherPrefix,
  projectLines,
  readRailFolded,
  streamItems,
  doneBursts,
  withPrefix,
  writeRailFolded,
  type ChatCard,
  type StreamItem,
} from "../../web/src/leadChat.js"

const about = { workspaceId: "w1", space: "alpha", paneId: null, agent: null, sessionId: null, pr: null }
const decision = (id: string, extra: Partial<Decision> = {}): Decision => ({ id, title: id, options: ["Port it", "Pin 4.1"], pick: 0, why: "", assumed: [], priority: "today", about, at: "2026-12-01T10:00:00Z", answer: null, ...extra })
const entry = (minute: number, extra: Partial<DoneEntry> = {}): DoneEntry => ({ at: new Date(Date.UTC(2026, 11, 1, 9, minute)).toISOString(), tool: "send_task", targets: [], summary: `step ${minute}`, result: "sent", ...extra })
const at = (minute: number): number => Date.UTC(2026, 11, 1, 9, minute)
const event = (minute: number): StreamItem => ({ kind: "event", key: `e${minute}`, at: at(minute), entry: entry(minute) })

describe("leadStream", () => {
  test("groups each line under the lead message before it, in time order", () => {
    const card: StreamItem = { kind: "card", key: "c", at: at(12), card: { kind: "decision", key: "c", decision: decision("c"), at: at(12) } }
    const lines = leadStream([event(14), card, event(3)], [at(1), at(10)], new Set())
    expect(lines.map((line) => [line.key, line.anchor])).toEqual([
      ["e3", at(1)],
      ["c", at(10)],
      ["e14", at(10)],
    ])
  })

  test("a line before any lead message sits at its own time", () => {
    expect(leadStream([event(3)], [], new Set())[0]?.anchor).toBe(at(3))
  })

  test("a run past five folds behind N more, and opens", () => {
    const run = [0, 1, 2, 3, 4, 5, 6].map(event)
    const folded = leadStream(run, [], new Set(), 5)
    expect(folded.map((line) => line.key)).toEqual(["e0", "e1", "e2", "e3", "e4", "more-e0"])
    const more = folded.at(-1)
    expect(more?.kind === "more" && more.count).toBe(2)
    const open = leadStream(run, [], new Set(["more-e0"]), 5)
    expect(open).toHaveLength(8)
    expect(open.at(-1)?.kind === "more" && open.at(-1)).toMatchObject({ open: true })
  })

  test("runs never fold across a lead message or a card", () => {
    const lines = leadStream([0, 1, 2, 3, 4, 5].map(event), [at(3)], new Set(), 5)
    expect(lines.some((line) => line.kind === "more")).toBe(false)
  })
})

describe("doneBursts", () => {
  const done = (seconds: number): DoneEntry => ({ ...entry(0), at: new Date(at(0) + seconds * 1000).toISOString(), summary: `s${seconds}` })
  const shape = (bursts: DoneEntry[][]) => bursts.map((burst) => burst.map((one) => one.summary))

  test("newest first; rows within 30 s of the next group together, oldest first inside", () => {
    expect(shape(doneBursts([done(0), done(200), done(20), done(80), done(45)]))).toEqual([["s200"], ["s80"], ["s0", "s20", "s45"]])
  })

  test("nothing groups when rows are far apart", () => {
    expect(shape(doneBursts([done(0), done(31), done(62)]))).toEqual([["s62"], ["s31"], ["s0"]])
  })
})

test("chat cards: open ones from the sections, then answered ones", () => {
  const open = decision("open")
  const done = decision("done", { answer: { option: 1, at: "2026-12-01T10:05:00Z" } })
  const cards = chatCards({ blocking: [], today: [{ kind: "decision", key: "card-open", decision: open, at: 1 }], whenever: [decision("later", { priority: "whenever" })] }, [open, done])
  expect(cards.map((card) => `${card.kind}:${card.key}`)).toEqual(["decision:card-open", "decision:card-later", "answered:card-done"])
})

test("stream items skip entries with a bad time", () => {
  expect(streamItems([], [entry(1), { ...entry(2), at: "soon" }])).toHaveLength(1)
})

test("an action line's icon follows what it did", () => {
  expect(eventIcon({ tool: "x", result: "noted", summary: "eta-fix opened PR #57" })).toBe("pr")
  expect(eventIcon({ tool: "start_agent", result: "started", summary: "Started reviewer-2" })).toBe("play")
  expect(eventIcon({ tool: "send_task", result: "sent", summary: "Sent the plan" })).toBe("hand")
  expect(eventIcon({ tool: "end_agent", result: "ended", summary: "Ended it" })).toBe("stop")
  expect(eventIcon({ tool: "create_space", result: "added", summary: "Made billing" })).toBe("folder")
  expect(eventIcon({ tool: "attach_repo", result: "added", summary: "Attached org/billing" })).toBe("repo")
  expect(eventIcon({ tool: "edit", result: "annotated", summary: "Noted" })).toBe("dot")
})

test("an action line's link sits on the name it already says", () => {
  expect(linkInLine("Started reviewer-2 on PR #12", "reviewer-2")).toEqual({ before: "Started ", after: " on PR #12" })
  expect(linkInLine("Sent the plan", "eta-fix")).toBeNull()
  expect(linkInLine("Sent", "")).toBeNull()
})

test("an answered card says what was chosen and where it went", () => {
  const raised = decision("d", { answer: { option: 0, at: "t" }, raisedBy: { paneId: "p1", name: "sdk-bump" } })
  expect(answeredLine(raised, "Got6")).toEqual({ choice: "Port it", to: "sent to sdk-bump" })
  expect(answeredLine(decision("d", { answer: { option: null, text: "Wait a day", at: "t" } }), "Got6")).toEqual({ choice: "Wait a day", to: "sent to Got6" })
  expect(answeredLine({ ...raised, delivery: { state: "dropped", at: "t" } }, "Got6").to).toBe("not sent to sdk-bump")
})

describe("dockLines", () => {
  const ask = { id: "a", paneId: "p1", toolName: "Bash", description: "", at: 5 }
  const cards: ChatCard[] = [
    { kind: "decision", key: "old-today", decision: decision("old-today"), at: 1 },
    { kind: "decision", key: "new-today", decision: decision("new-today"), at: 9 },
    { kind: "ask", key: "ask", ask, agent: "eta-fix", space: "alpha", workspaceId: "w1", at: 5 },
    { kind: "decision", key: "block", decision: decision("block", { priority: "blocking" }), at: 3 },
    { kind: "answered", key: "done", decision: decision("done", { answer: { option: 0, at: "t" } }), at: 10 },
  ]
  test("open items only, blocking first, newest first, three then N more", () => {
    const dock = dockLines(cards, false)
    expect(dock.lines.map((line) => [line.key, line.kind, line.blocking])).toEqual([
      ["ask", "Permission", true],
      ["block", "Decision", true],
      ["new-today", "Decision", false],
    ])
    expect(dock.lines[0]?.title).toBe("eta-fix wants to run a command")
    expect(dock.more).toBe(1)
    expect(dockLines(cards, true)).toMatchObject({ more: 0 })
    expect(dockLines(cards, true).lines).toHaveLength(4)
  })
})

test("Other… prefixes the box and keeps what was typed", () => {
  const prefix = otherPrefix("SDK  4.2\nport?")
  expect(prefix).toBe("About SDK 4.2 port?: ")
  expect(withPrefix("", prefix)).toBe(prefix)
  expect(withPrefix("my note", prefix)).toBe(`${prefix}my note`)
  expect(withPrefix(`${prefix}my note`, prefix)).toBe(`${prefix}my note`)
})

describe("projectLines", () => {
  const card = (paneId: string, spaceId: string, column: BoardCard["column"], helpers: string | null = null) => ({ paneId, spaceId, column, closed: false, helpers })
  const spaces = [
    { id: "desk", label: "Lead desk" },
    { id: "w1", label: "idle-one" },
    { id: "w2", label: "busy" },
    { id: "w3", label: "asking" },
    { id: "w4", label: "deciding" },
  ]
  test("one line per space but the desk, needs first, with a state word", () => {
    const lines = projectLines({
      spaces,
      deskId: "desk",
      cards: [card("p2", "w2", "working"), card("p3", "w3", "working"), card("p4", "w3", "needs")],
      asks: [{ paneId: "p4" }],
      decisions: [decision("d", { about: { ...about, workspaceId: "w4" } })],
    })
    expect(lines.map((line) => [line.name, line.tone, line.state])).toEqual([
      ["asking", "needs", "Permission"],
      ["deciding", "needs", "Decision"],
      ["busy", "ok", "Working"],
      ["idle-one", "idle", "Idle"],
    ])
  })

  test("each line carries the space's emoji, or a tile made from its name", () => {
    const lines = projectLines({
      spaces: [{ id: "desk", label: "Lead desk" }, { id: "a", label: "Orderify Porthmos", emoji: "🧾" }, { id: "b", label: "Orderify Zones" }, { id: "c", label: "Billing API", emoji: "" }],
      deskId: "desk",
      cards: [],
      asks: [],
      decisions: [],
    })
    expect(lines.map((line) => [line.name, line.emoji, line.mono])).toEqual([
      ["Orderify Porthmos", "🧾", "P"],
      ["Orderify Zones", "", "Z"],
      ["Billing API", "", "BA"],
    ])
    expect(lines[1]!.hue).toBeGreaterThanOrEqual(0)
  })

  test("a space with running helpers is Working even when its agent is done", () => {
    const lines = projectLines({ spaces, deskId: "desk", cards: [card("p1", "w1", "done", "2 helpers")], asks: [], decisions: [] })
    expect(lines.find((line) => line.name === "idle-one")?.state).toBe("Working")
  })

  test("an agent whose last reply waits on you is Working while its helpers run", () => {
    const lines = projectLines({ spaces, deskId: "desk", cards: [card("p1", "w1", "needs", "2 helpers")], asks: [], decisions: [] })
    expect(lines.find((line) => line.name === "idle-one")).toMatchObject({ tone: "ok", state: "Working" })
  })

  test("an agent only waiting on a reply is Idle, never blank; only Allow/Deny or an open card says it needs you", () => {
    // A card without options, or answered, is not a Decision either.
    const noOptions = decision("n", { options: [], about: { ...about, workspaceId: "w4" } })
    const answered = decision("a", { answer: { option: 0, at: "2026-12-01T10:05:00Z" }, about: { ...about, workspaceId: "w3" } })
    const lines = projectLines({ spaces, deskId: "desk", cards: [card("p1", "w1", "needs"), card("p2", "w2", "needs"), card("p3", "w2", "working")], asks: [], decisions: [noOptions, answered] })
    expect(lines.map((line) => [line.name, line.tone, line.state])).toEqual([
      ["busy", "ok", "Working"],
      ["idle-one", "idle", "Idle"],
      ["asking", "idle", "Idle"],
      ["deciding", "idle", "Idle"],
    ])
  })
})

test("first run: only the desk, no lead messages, nothing sent yet", () => {
  expect(isFirstRun([{ id: "desk" }], "desk", 0, false)).toBe(true)
  expect(isFirstRun([], null, 0, false)).toBe(true)
  expect(isFirstRun([{ id: "desk" }, { id: "w1" }], "desk", 0, false)).toBe(false)
  expect(isFirstRun([{ id: "desk" }], "desk", 1, false)).toBe(false)
  expect(isFirstRun([{ id: "desk" }], "desk", 0, true)).toBe(false)
  expect(isFirstRun([{ id: "desk" }], "desk", 0, false, false)).toBe(false)
})

test("the rail's fold is kept locally", () => {
  const map = new Map<string, string>()
  const store = { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value) }
  expect(readRailFolded(store)).toBe(false)
  writeRailFolded(store, true)
  expect(readRailFolded(store)).toBe(true)
  const throwing = { getItem: () => { throw new Error("blocked") }, setItem: () => { throw new Error("blocked") } }
  expect(readRailFolded(throwing)).toBe(false)
  expect(() => writeRailFolded(throwing, true)).not.toThrow()
})

describe("landing", () => {
  const now = Date.UTC(2026, 11, 1, 12, 0)
  test("lands after 30 minutes away, or when Lead was never seen", () => {
    expect(landingDue(null, now)).toBe(true)
    expect(landingDue(now - 29 * 60_000, now)).toBe(false)
    expect(landingDue(now - 30 * 60_000, now)).toBe(true)
  })
  test("gives way to the oldest waiting permission", () => {
    const ask = (key: string, at: number): ChatCard => ({ kind: "ask", key, ask: { id: key, paneId: "p1", toolName: "Bash", description: "", at }, agent: "Got6", space: "alpha", workspaceId: "w1", at })
    const card: ChatCard = { kind: "decision", key: "block", decision: decision("block", { priority: "blocking" }), at: 1 }
    expect(landingAskKey([card])).toBeNull()
    expect(landingAskKey([card, ask("late", 9), ask("early", 4)])).toBe("early")
  })
  test("the last view time is kept locally", () => {
    const map = new Map<string, string>()
    const store = { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value) }
    expect(readLeadSeen(store)).toBeNull()
    writeLeadSeen(store, now)
    expect(readLeadSeen(store)).toBe(now)
    map.set("got6:leadSeen", "soon")
    expect(readLeadSeen(store)).toBeNull()
    const throwing = { getItem: () => { throw new Error("blocked") }, setItem: () => { throw new Error("blocked") } }
    expect(readLeadSeen(throwing)).toBeNull()
    expect(() => writeLeadSeen(throwing, now)).not.toThrow()
  })
  test("the Earlier bar says what is open and when the chat last moved", () => {
    expect(backParts(3, "11:48")).toEqual(["Chat", "3 open", "11:48"])
    expect(backParts(0, "11:48")).toEqual(["Chat", "11:48"])
    expect(backParts(0, null)).toEqual(["Chat"])
  })
})

test("the Lead chat leaves out the lead's action lines, marked or from before the mark", () => {
  const notes = [
    { text: "Sent to jacky in Got6: \"Fix the tests.\"" },
    { text: "Started beta in api.", leadAction: true as const },
    { text: "Queued for beta in api (#2)." },
    { text: "Ended gamma in web." },
    { text: "Sent the plan to api-refactor · payments" },
    { text: "\"Ship?\": Merge. The lead isn't running, so it wasn't told." },
  ]
  expect(leadChatNotes(notes).map((note) => note.text)).toEqual(["\"Ship?\": Merge. The lead isn't running, so it wasn't told."])
})

test("the Lead chat leaves out how a card's answer went, marked or from before the mark", () => {
  const notes = [
    { text: "\"Leftover code: new ticket?\": Draft a ticket under ABC-7167. Queued for the-owner-had-a; it goes when the-owner-had-a is free." },
    { text: "\"Send it?\": Hold. Decision recorded." },
    { text: "\"Merge?\": Yes. Not delivered to beta: it ended." },
    { text: "\"Merge?\": Yes. Got6 could not confirm it reached beta; don't send it again." },
    { text: "\"Rebase?\": Rebase.", leadAction: true as const },
    { text: "\"Ship?\": Merge. The lead isn't running, so it wasn't told." },
  ]
  expect(leadChatNotes(notes).map((note) => note.text)).toEqual(["\"Ship?\": Merge. The lead isn't running, so it wasn't told."])
})

test("Got6 isn't responding only when its pane is gone, missing or failed to start; never while starting", () => {
  const up = { deskOn: true, lead: { gone: false }, starting: false }
  expect(leadNotResponding(up)).toBe(false)
  expect(leadNotResponding({ ...up, lead: { gone: true } })).toBe(true)
  expect(leadNotResponding({ ...up, lead: undefined })).toBe(true)
  expect(leadNotResponding({ ...up, lead: undefined, starting: true })).toBe(false)
  expect(leadNotResponding({ ...up, lead: undefined, deskOn: false })).toBe(false)
})

describe("the Lead chat quiet note lines", () => {
  test("a withdrawn card shows as Card closed: title, without the reason", () => {
    expect(quietNoteText('Got6 withdrew "Send the draft?": Owner sent it from Slack.')).toBe("Card closed: Send the draft?")
    expect(quietNoteText('Lead withdrew "Send the draft?": ')).toBe("Card closed: Send the draft?")
    expect(quietNoteText('Lead withdrew "Send the draft?".')).toBe("Card closed: Send the draft?")
  })
  test("a long title is cut to 40 characters with an ellipsis", () => {
    expect(quietNoteText('Got6 withdrew "Push v0.3.4 to Got6 main? (47 commits: modes, voice)": Owner approved.')).toBe("Card closed: Push v0.3.4 to Got6 main? (47 commits:…")
    expect(shortTitle("Short one")).toBe("Short one")
    expect(shortTitle("x".repeat(41))).toBe(`${"x".repeat(39)}…`)
  })
  test("other lines pass through with no trailing space", () => {
    expect(quietNoteText('Got6 put "Ship?" on Decisions. ')).toBe('Got6 put "Ship?" on Decisions.')
    expect(leadChatNotes([{ text: 'Got6 withdrew "A": b' }]).map((note) => note.text)).toEqual(["Card closed: A"])
  })
})

describe("the Lead chat's handover line", () => {
  test("the ask note and Got6's own prompts are left out; the handover line stays", () => {
    const notes = [
      { text: "Asked Lead to update its notebook before it hands over to a fresh session.", handover: { kind: "ask" as const } },
      { text: "New shift: Lead starts a fresh session from its notebook.", handover: { kind: "handover" as const } },
    ]
    expect(leadChatNotes(notes).map((note) => note.handover.kind)).toEqual(["handover"])
    const messages = [
      { kind: "prompt" as const, id: "a", system: true },
      { kind: "prompt" as const, id: "b" },
      { kind: "reply" as const, id: "c" },
    ]
    expect(withoutSystemPrompts(messages).map((message) => message.id)).toEqual(["b", "c"])
  })

  test("a good restart draws no line, nor one with a cut notebook; one with a bad notebook does, and so does every plain failure note", () => {
    const lines = leadChatLines(
      leadChatNotes([
        { text: "good", handover: { kind: "handover" as const } },
        { text: "cut", handover: { kind: "handover" as const, issue: "cut" as const } },
        { text: "old", handover: { kind: "handover" as const, issue: "old" as const } },
        { text: "compact", handover: { kind: "compact" as const } },
        ...[failedNoteText("Lead"), couldNotStartNoteText("Lead"), firstMessageFailedNoteText("Lead", true), autoCancelledNoteText("Lead", "timeout"), autoCancelledNoteText("Lead", "empty"), choiceNoteText("Lead", "timeout"), heldLostNoteText("Lead", "hi")].map((text) => ({ text })),
      ]),
    )
    expect(lines.map((line) => line.text).slice(0, 2)).toEqual(["old", "compact"])
    expect(lines).toHaveLength(9)
  })
})
