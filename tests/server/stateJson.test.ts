import { describe, expect, it } from "vitest"
import { stateFileNamed } from "../../src/server/core/data/stateFiles.js"
import { stateText, versionOf } from "../../src/server/core/data/stateJson.js"

const desk = stateFileNamed("lead-desk.json")!
const spaces = stateFileNamed("spaces.json")!

describe("stateText", () => {
  it("adds a version to an object file and keeps the rest", () => {
    const out = JSON.parse(stateText(desk, JSON.stringify({ workspaceId: "w", decisions: [] }), null))
    expect(out).toEqual({ version: 1, workspaceId: "w", decisions: [] })
  })

  it("leaves bare lists and manifest files alone", () => {
    expect(stateText(spaces, "[1,2]", "[3]")).toBe("[1,2]")
    expect(stateText(desk, "[1]", null)).toBe("[1]")
    expect(stateText(desk, "not json", null)).toBe("not json")
  })

  it("keeps a key it does not know (a newer build's field in lead-desk.json) and uses the new value when the build writes it", () => {
    const later = [{ id: "l1" }]
    const onDisk = JSON.stringify({ version: 1, workspaceId: "w", decisions: [], later })
    // This build does not know `later`: the write keeps it.
    expect(JSON.parse(stateText(desk, JSON.stringify({ workspaceId: "w", decisions: [{ id: "a" }] }), onDisk))).toEqual({ version: 1, workspaceId: "w", decisions: [{ id: "a" }], later })
    // A key the build writes uses the new value.
    expect(JSON.parse(stateText(desk, JSON.stringify({ workspaceId: "w", decisions: [], later: [] }), onDisk)).later).toEqual([])
    // Not on disk, not written: it does not appear.
    expect("later" in JSON.parse(stateText(desk, JSON.stringify({ workspaceId: "w" }), JSON.stringify({ workspaceId: "w" })))).toBe(false)
  })

  it("lead-desk.json knows sets: a write without them drops them", () => {
    const onDisk = JSON.stringify({ version: 1, workspaceId: "w", sets: [{ id: "s1" }] })
    expect("sets" in JSON.parse(stateText(desk, JSON.stringify({ workspaceId: "w" }), onDisk))).toBe(false)
  })

  it("never lowers a version a newer build wrote", () => {
    expect(versionOf(stateText(desk, JSON.stringify({ workspaceId: "w" }), JSON.stringify({ version: 5, workspaceId: "w" })))).toBe(5)
  })

  it("does not resurrect a key the build knows and dropped", () => {
    const out = JSON.parse(stateText(desk, JSON.stringify({ workspaceId: "w" }), JSON.stringify({ workspaceId: "w", paneId: "p" })))
    expect("paneId" in out).toBe(false)
  })

  it("keeps the layout: pretty stays pretty, compact stays compact", () => {
    expect(stateText(desk, JSON.stringify({ a: 1 }), null)).not.toContain("\n")
    expect(stateText(desk, JSON.stringify({ a: 1 }, null, 2), null)).toContain("\n  ")
  })
})

describe("versionOf", () => {
  it("reads a number or null", () => {
    expect(versionOf('{"version":2}')).toBe(2)
    expect(versionOf("[]")).toBeNull()
    expect(versionOf(null)).toBeNull()
  })
})
