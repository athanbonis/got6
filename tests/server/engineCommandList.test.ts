import { expect, test } from "vitest"
import { createEngineCommandList } from "../../src/server/engine/engineCommandList.js"

test("nothing is known before an engine reports", () => {
  expect(createEngineCommandList().get("claude", "m1")).toBeNull()
})

test("each engine and model keeps its own list", () => {
  const list = createEngineCommandList()
  list.set("claude", "m1", ["a", "b"])
  list.set("claude", "m2", ["a"])
  list.set("codex", null, ["x"])
  expect(list.get("claude", "m1")).toEqual(["a", "b"])
  expect(list.get("claude", "m2")).toEqual(["a"])
  expect(list.get("codex", null)).toEqual(["x"])
})

test("a model change replaces the list once the new run reports; before that the engine's latest shows", () => {
  const list = createEngineCommandList()
  list.set("claude", "m1", ["a", "b"])
  expect(list.get("claude", "m2")).toEqual(["a", "b"])
  list.set("claude", "m2", ["a", "c"])
  expect(list.get("claude", "m2")).toEqual(["a", "c"])
  expect(list.get("claude", "m1")).toEqual(["a", "b"])
  list.set("claude", "m1", ["z"])
  expect(list.get("claude", "m1")).toEqual(["z"])
})

test("another engine never borrows a list", () => {
  const list = createEngineCommandList()
  list.set("claude", "m1", ["a"])
  expect(list.get("codex", "m1")).toBeNull()
})
