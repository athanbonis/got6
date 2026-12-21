import { expect, test } from "vitest"
import { downloadPercent, parseReply, parseRequest } from "../../web/src/voiceProtocol.js"

test("replies are checked", () => {
  expect(parseReply({ type: "done", id: 1, text: "hi" })).toEqual({ type: "done", id: 1, text: "hi" })
  expect(parseReply({ type: "progress", id: 2, percent: 40 })).toEqual({ type: "progress", id: 2, percent: 40 })
  expect(parseReply({ type: "failed", id: 3 })).toEqual({ type: "failed", id: 3 })
  expect(parseReply({ type: "done", id: 1 })).toBeNull()
  expect(parseReply({ type: "other", id: 1 })).toBeNull()
  expect(parseReply("x")).toBeNull()
  expect(parseReply(null)).toBeNull()
})

test("requests are checked", () => {
  expect(parseRequest({ type: "load", id: 1, model: "m", device: "wasm", keep: null })).toEqual({ type: "load", id: 1, model: "m", device: "wasm", keep: null })
  expect(parseRequest({ type: "load", id: 1, model: "m", device: "wasm", keep: "abc" })).toEqual({ type: "load", id: 1, model: "m", device: "wasm", keep: "abc" })
  expect(parseRequest({ type: "load", id: 1, model: "m", device: "wasm", keep: 3 })).toBeNull()
  expect(parseRequest({ type: "load", id: 1, model: "m", device: "cuda" })).toBeNull()
  const audio = new Float32Array(2)
  expect(parseRequest({ type: "transcribe", id: 2, audio, language: null })?.type).toBe("transcribe")
  expect(parseRequest({ type: "transcribe", id: 2, audio: [1], language: null })).toBeNull()
})

test("download percent sums all files", () => {
  expect(downloadPercent(new Map())).toBe(0)
  const files = new Map([
    ["a", { loaded: 50, total: 100 }],
    ["b", { loaded: 0, total: 100 }],
  ])
  expect(downloadPercent(files)).toBe(25)
  expect(downloadPercent(new Map([["a", { loaded: 100, total: 100 }]]))).toBe(100)
})
