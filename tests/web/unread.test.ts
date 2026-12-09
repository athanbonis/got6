import { describe, expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import { readUpdates, seenMap, totalUnread, unreadCounts } from "../../web/src/unread.js"

const T1 = "2026-01-01T10:00:00.000Z"
const T2 = "2026-01-01T11:00:00.000Z"
const T3 = "2026-01-01T12:00:00.000Z"

function reply(id: string, workspaceId: string, at: string): Message {
  return { id, kind: "reply", workspaceId, paneId: `${workspaceId}:p1`, agentName: "writer", agentType: "example", at, text: "done", transcriptPath: "" }
}

const local = (values: Record<string, string>) => (id: string): string | null => values[id] ?? null

describe("seenMap", () => {
  test("takes the later of this browser and the server, else the cutoff", () => {
    const seen = seenMap(["w1", "w2", "w3"], local({ w1: T3, w2: T1 }), { w1: T1, w2: T2 }, T1)
    expect([...seen]).toEqual([
      ["w1", T3],
      ["w2", T2],
      ["w3", T1],
    ])
    expect(seenMap(["w3"], local({}), {}, null).size).toBe(0)
  })
})

describe("readUpdates", () => {
  test("sends only what this browser saw further than the server, with valid times", () => {
    expect(readUpdates(["w1", "w2", "w3", "w4"], local({ w1: T2, w2: T1, w3: T1, w4: "yesterday" }), { w1: T1, w2: T2 })).toEqual({ w1: T2, w3: T1 })
  })
})

describe("unreadCounts", () => {
  test("unread beyond what is loaded still counts, from the server", () => {
    const counts = unreadCounts({ w1: 250, w2: 0 }, { w1: T1 }, null, local({}), [reply("a", "w1", T2)])
    expect(counts.get("w1")).toBe(250)
    expect(totalUnread(counts)).toBe(250)
  })

  test("a space seen here since the server counted is recounted on what is loaded", () => {
    const loaded = [reply("a", "w1", T2), reply("b", "w1", T3)]
    expect(unreadCounts({ w1: 250 }, { w1: T1 }, null, local({ w1: T2 }), loaded).get("w1")).toBe(1)
    expect(unreadCounts({ w1: 2 }, {}, T1, local({ w1: T3 }), loaded).get("w1")).toBe(0)
    // Seen here no further than the server knows: the server's count stands.
    expect(unreadCounts({ w1: 250 }, { w1: T2 }, null, local({ w1: T1 }), loaded).get("w1")).toBe(250)
  })
})
