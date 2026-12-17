import { expect, test } from "vitest"
import { searchingSources, snapshotFrom, splitLines } from "../../src/shared/foundSnapshot.js"

test("a snapshot line parses; anything else is not one", () => {
  const sources = { ...searchingSources(), herdr: { kind: "not_running" }, git: { kind: "found", count: 2 } }
  const line = JSON.stringify({ sources, projects: [], notes: ["Orca did not answer."], done: false })
  expect(snapshotFrom(line)).toEqual({ sources, projects: [], notes: ["Orca did not answer."], done: false })
  expect(snapshotFrom("not json")).toBeNull()
  expect(snapshotFrom(JSON.stringify({ sources, projects: [] }))).toBeNull()
  expect(snapshotFrom(JSON.stringify({ sources: { ...sources, git: { kind: "found", count: -1 } }, projects: [], done: true }))).toBeNull()
  expect(snapshotFrom(JSON.stringify({ sources: { herdr: { kind: "searching" } }, projects: [], done: true }))).toBeNull()
})

test("the stream is cut into whole lines; the unfinished one waits for the next chunk", () => {
  expect(splitLines('{"a":1}\n{"b"')).toEqual({ lines: ['{"a":1}'], rest: '{"b"' })
  expect(splitLines('{"a":1}\n\n')).toEqual({ lines: ['{"a":1}'], rest: "" })
  expect(splitLines("")).toEqual({ lines: [], rest: "" })
})
