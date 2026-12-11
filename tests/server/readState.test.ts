import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { mergeRead, moveBack, openReadState, parseReadUpdates, unreadPoint } from "../../src/server/messages/readState.js"
import type { Message } from "../../src/shared/types.js"

const T1 = "2026-01-01T10:00:00.000Z"
const T2 = "2026-01-01T11:00:00.000Z"

describe("parseReadUpdates", () => {
  test("takes space ids with exact ISO times", () => {
    expect(parseReadUpdates({ w1: T1, w2: T2 })).toEqual({ w1: T1, w2: T2 })
    expect(parseReadUpdates({})).toEqual({})
  })

  test("refuses anything malformed or too large", () => {
    for (const bad of [null, [], "x", { w1: "yesterday" }, { w1: "2026-01-01T10:00:00Z" }, { w1: 5 }, { "": T1 }, { ["x".repeat(201)]: T1 }]) {
      expect(parseReadUpdates(bad)).toBeNull()
    }
    const many = Object.fromEntries(Array.from({ length: 1001 }, (_, index) => [`w${index}`, T1]))
    expect(parseReadUpdates(many)).toBeNull()
  })
})

describe("mergeRead", () => {
  test("only moves a space forward, and says when nothing changed", () => {
    expect(mergeRead({ w1: T2 }, { w1: T1, w2: T1 })).toEqual({ w1: T2, w2: T1 })
    expect(mergeRead({ w1: T2 }, { w1: T1 })).toBeNull()
  })

  test("keeps the most recently seen spaces over the cap", () => {
    expect(mergeRead({ a: T1, b: T2 }, { c: T2 }, 2)).toEqual({ b: T2, c: T2 })
  })

  test("an id like __proto__ is plain data", () => {
    const merged = mergeRead({}, JSON.parse(`{"__proto__":"${T1}"}`))
    expect(merged !== null && Object.hasOwn(merged, "__proto__")).toBe(true)
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype)
  })
})

describe("unreadPoint", () => {
  const base = (id: string, at: string, workspaceId: string) => ({ id, workspaceId, paneId: "w1:p1", agentName: "alpha", agentType: "claude", at, text: id })
  const message = (id: string, kind: "reply" | "prompt", at: string, workspaceId = "w1"): Message =>
    kind === "reply" ? { ...base(id, at, workspaceId), kind, transcriptPath: "" } : { ...base(id, at, workspaceId), kind, queued: false }
  const messages = [message("a", "reply", T1), message("b", "reply", T2), message("c", "prompt", "2026-01-01T12:00:00.000Z"), message("x", "reply", "2026-01-01T13:00:00.000Z", "w2")]

  test("just before the given message", () => {
    expect(unreadPoint(messages, "w1", "b")).toBe("2026-01-01T10:59:59.999Z")
  })

  test("without a message, just before the newest agent message", () => {
    expect(unreadPoint(messages, "w1", undefined)).toBe("2026-01-01T10:59:59.999Z")
  })

  test("null for a message in another space, an unknown id, or no agent message", () => {
    expect(unreadPoint(messages, "w1", "x")).toBeNull()
    expect(unreadPoint(messages, "w1", "nope")).toBeNull()
    expect(unreadPoint([message("c", "prompt", T1)], "w1", undefined)).toBeNull()
  })
})

describe("moveBack", () => {
  test("moves a space back, never forward", () => {
    expect(moveBack({ w1: T2, w2: T2 }, null, "w1", T1)).toEqual({ w1: T1, w2: T2 })
    expect(moveBack({ w1: T1 }, null, "w1", T2)).toBeNull()
    expect(moveBack({ w1: T1 }, null, "w1", T1)).toBeNull()
  })

  test("a space with no entry stands at the cutoff", () => {
    expect(moveBack({}, T2, "w1", T1)).toEqual({ w1: T1 })
    expect(moveBack({}, T1, "w1", T2)).toBeNull()
    expect(moveBack({}, null, "w1", T1)).toBeNull()
  })
})

describe("openReadState", () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "standup-read-"))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test("survives a restart", async () => {
    const first = await openReadState(dir)
    await first.merge({ w1: T1 })
    await first.merge({ w1: T2, w2: T1 })
    expect(JSON.parse(await readFile(path.join(dir, "read-state.json"), "utf8"))).toEqual({ seen: { w1: T2, w2: T1 } })
    expect((await openReadState(dir)).get()).toEqual({ w1: T2, w2: T1 })
  })

  test("mark unread moves back, is saved, and a later merge still moves forward", async () => {
    const first = await openReadState(dir)
    await first.merge({ w1: T2 })
    expect(await first.markUnread("w1", T1, null)).toBe(T1)
    await first.merge({ w1: T1 })
    expect((await openReadState(dir)).get()).toEqual({ w1: T1 })
    await first.merge({ w1: T2 })
    expect(first.get()).toEqual({ w1: T2 })
  })

  test("a damaged file starts empty and keeps only valid entries", async () => {
    await writeFile(path.join(dir, "read-state.json"), "{not json")
    expect((await openReadState(dir)).get()).toEqual({})
    await writeFile(path.join(dir, "read-state.json"), JSON.stringify({ seen: { w1: T1, w2: "bad" } }))
    expect((await openReadState(dir)).get()).toEqual({ w1: T1 })
  })
})
