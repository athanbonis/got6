import { describe, expect, test } from "vitest"
import { messagePage, messageWindow, readCutoff } from "../../src/server/messages/messageWindow.js"
import type { Message } from "../../src/shared/types.js"

const BASE = Date.UTC(2026, 0, 1)

function at(index: number): string {
  return new Date(BASE + index * 1000).toISOString()
}

function reply(index: number, paneId = "w1:p1"): Message {
  return { id: `m${index}`, kind: "reply", workspaceId: paneId.split(":")[0], paneId, agentName: "writer", agentType: "example", at: at(index), text: `reply ${index}`, transcriptPath: "" }
}

function prompt(index: number, paneId = "w1:p1"): Message {
  return { id: `m${index}`, kind: "prompt", workspaceId: paneId.split(":")[0], paneId, agentName: "writer", agentType: "example", at: at(index), text: `prompt ${index}`, queued: false }
}

const ids = (messages: readonly Message[]): string[] => messages.map((message) => message.id)
const small = { recent: 3, unread: 2 }

describe("messageWindow", () => {
  test("keeps everything and counts everything unread when the history is short and nothing was seen", () => {
    const all = [prompt(0), reply(1), reply(2, "w2:p1")]
    const shown = messageWindow(all, {}, small)
    expect(ids(shown.messages)).toEqual(["m0", "m1", "m2"])
    expect(shown.unread).toEqual({ w1: 1, w2: 1 })
    expect(shown.readCutoff).toBeNull()
    expect(shown.history).toEqual({ all: null, spaces: {} })
  })

  test("keeps the newest messages plus each pane's first and latest ones", () => {
    const all = [prompt(0, "w2:p1"), reply(1, "w2:p1"), prompt(2, "w2:p1"), reply(3), reply(4), reply(5), reply(6), reply(7)]
    const read = { w1: at(9), w2: at(9) }
    expect(ids(messageWindow(all, read, small).messages)).toEqual(["m0", "m1", "m2", "m3", "m5", "m6", "m7"])
  })

  test("unread beyond the window is still counted, and the newest unread ones are kept up to the cap", () => {
    const all = Array.from({ length: 10 }, (_, index) => reply(index))
    const shown = messageWindow(all, { w1: at(1) }, small)
    expect(shown.unread).toEqual({ w1: 8 })
    // Newest 3, the pane's first, and unread m8/m9 already in the window.
    expect(ids(shown.messages)).toEqual(["m0", "m7", "m8", "m9"])
    const wider = messageWindow(all, { w1: at(1) }, { recent: 3, unread: 5 })
    expect(ids(wider.messages)).toEqual(["m0", "m5", "m6", "m7", "m8", "m9"])
  })

  test("prompts are never unread", () => {
    const all = [prompt(0), prompt(1), reply(2)]
    expect(messageWindow(all, { w1: at(0) }, small).unread).toEqual({ w1: 1 })
  })

  test("with no read state, only what is in the recent window counts as unread", () => {
    const all = Array.from({ length: 6 }, (_, index) => reply(index, index < 2 ? "w2:p1" : "w1:p1"))
    const shown = messageWindow(all, {}, small)
    expect(shown.readCutoff).toBe(at(2))
    expect(readCutoff(all, 3)).toBe(at(2))
    expect(shown.unread).toEqual({ w1: 3 })
  })

  test("says where each history stops being complete", () => {
    const all = [reply(0, "w2:p1"), reply(1, "w2:p1"), reply(2, "w2:p1"), reply(3), reply(4), reply(5), reply(6), reply(7, "w2:p1")]
    const shown = messageWindow(all, { w1: at(99), w2: at(99) }, small)
    // w2 keeps m0 (first) and m7 (latest): only m7 has nothing missing after it.
    expect(ids(shown.messages)).toEqual(["m0", "m3", "m5", "m6", "m7"])
    expect(shown.history).toEqual({ all: at(5), spaces: { w1: at(5), w2: at(7) } })
  })

  test("a space whose whole history is kept is not listed", () => {
    const all = [reply(0, "w2:p1"), reply(1), reply(2), reply(3), reply(4), reply(5)]
    expect(messageWindow(all, { w1: at(99), w2: at(99) }, small).history.spaces).toEqual({ w1: at(3) })
  })
})

describe("messagePage", () => {
  const all = [reply(0), reply(1, "w2:p1"), reply(2), reply(3), reply(4, "w2:p1"), reply(5)]

  test("pages back through one space, oldest first, and says when the beginning is reached", () => {
    expect(messagePage(all, { space: "w1", before: "m5", limit: 2 })).toEqual({ messages: [reply(2), reply(3)], more: true })
    expect(messagePage(all, { space: "w1", before: "m2", limit: 2 })).toEqual({ messages: [reply(0)], more: false })
    expect(messagePage(all, { space: "w1", before: "m0", limit: 2 })).toEqual({ messages: [], more: false })
  })

  test("pages across all spaces, and from the newest without an anchor", () => {
    expect(messagePage(all, { space: null, before: "m3", limit: 2 })).toEqual({ messages: [reply(1, "w2:p1"), reply(2)], more: true })
    expect(messagePage(all, { space: null, before: null, limit: 2 })).toEqual({ messages: [reply(4, "w2:p1"), reply(5)], more: true })
  })

  test("an anchor that is unknown or from another space is refused", () => {
    expect(messagePage(all, { space: "w1", before: "nope", limit: 2 })).toBeNull()
    expect(messagePage(all, { space: "w1", before: "m4", limit: 2 })).toBeNull()
  })
})
