import { expect, test } from "vitest"
import { MAX_PHONEMES, STYLE_SIZE, phonemeIds, styleFor, vocabFromTokenizer } from "../../src/shared/kokoroTokens.js"

// The shape of the model's tokenizer.json, cut down.
const TOKENIZER = { model: { vocab: { $: 0, ",": 3, ".": 4, " ": 16, h: 50, l: 54, ə: 83, ˈ: 156, O: 31 } } }

test("vocabFromTokenizer reads model.vocab and needs the pad id", () => {
  expect(vocabFromTokenizer(TOKENIZER).get("ə")).toBe(83)
  expect(() => vocabFromTokenizer({})).toThrow()
  expect(() => vocabFromTokenizer({ model: { vocab: { a: 1 } } })).toThrow()
})

test("phonemeIds pads both ends and drops unknown characters", () => {
  const vocab = vocabFromTokenizer(TOKENIZER)
  expect(phonemeIds("həlˈO.", vocab)).toEqual([0, 50, 83, 54, 156, 31, 4, 0])
  expect(phonemeIds("h?$h", vocab)).toEqual([0, 50, 50, 0])
})

test("phonemeIds cuts long input to 510 phonemes", () => {
  const ids = phonemeIds("h".repeat(600), vocabFromTokenizer(TOKENIZER))
  expect(ids).toHaveLength(MAX_PHONEMES + 2)
  expect(ids.at(-1)).toBe(0)
})

test("styleFor picks the row for the phoneme count", () => {
  const voice = new Float32Array(MAX_PHONEMES * STYLE_SIZE).map((_, index) => Math.floor(index / STYLE_SIZE))
  expect(styleFor(voice, 8)[0]).toBe(6)
  expect(styleFor(voice, 1)[0]).toBe(0)
  expect(styleFor(voice, 9999)[0]).toBe(MAX_PHONEMES - 1)
  expect(styleFor(voice, 8)).toHaveLength(STYLE_SIZE)
  expect(() => styleFor(new Float32Array(10), 8)).toThrow()
})
