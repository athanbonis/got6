import { expect, test } from "vitest"
import { applyStress, createLexicon, sentencePhonemes, toPhonemes } from "../../src/shared/kokoroG2p.js"

// A few real entries from misaki's us_gold.json (commit fba1236).
const GOLD = {
  hello: "həlˈO",
  world: "wˈɜɹld",
  the: "ði",
  to: "tu",
  agent: "ˈAʤᵊnt",
  test: "tˈɛst",
  start: "stˈɑɹt",
  wait: "wˈAt",
  used: { DEFAULT: "jˈuzd", VBD: "jˈust" },
  read: { ADJ: "ɹˈɛd", DEFAULT: "ɹˈid", VBD: "ɹˈɛd" },
  be: { DEFAULT: "bi", None: "bˈi" },
  A: "ˈA",
  B: "bˈi",
  C: "sˈi",
  E: "ˈi",
  F: "ˈɛf",
  P: "pˈi",
  R: "ˈɑɹ",
  one: "wˈʌn",
  two: "tˈu",
  three: "θɹˈi",
  twenty: "twˈɛnti",
  hundred: "hˈʌndɹəd",
  five: "fˈIv",
  second: "sˈɛkənd",
  fifty: "fˈɪfti",
  dollars: "dˈɑləɹz",
  cents: "sˈɛnts",
  and: "ænd",
  apple: "ˈæpᵊl",
  cat: "kˈæt",
}
const SILVER = { kitten: "kˈɪʔn" }
const lexicon = createLexicon(GOLD, SILVER)

test("words are looked up and joined with the text's own spaces and punctuation", () => {
  expect(toPhonemes(lexicon, "Hello, world!")).toEqual({ phonemes: "həlˈO, wˈɜɹld!", unknown: [] })
})

test("the and to depend on the next sound", () => {
  expect(toPhonemes(lexicon, "the apple").phonemes).toBe("ði ˈæpᵊl")
  expect(toPhonemes(lexicon, "the cat").phonemes).toBe("ðə kˈæt")
  expect(toPhonemes(lexicon, "to wait").phonemes).toBe("tə wˈAt")
  expect(toPhonemes(lexicon, "to.").phonemes).toBe("tu.")
  expect(toPhonemes(lexicon, "to agent").phonemes).toBe("tʊ ˈAʤᵊnt")
})

test("tagged entries use the default, the sentence-end form before a pause, and used to", () => {
  expect(toPhonemes(lexicon, "read").phonemes).toBe("ɹˈid")
  expect(toPhonemes(lexicon, "be.").phonemes).toBe("bˈi.")
  expect(toPhonemes(lexicon, "be cat").phonemes).toBe("bi kˈæt")
  expect(toPhonemes(lexicon, "used to wait").phonemes).toBe("jˈust tə wˈAt")
  expect(toPhonemes(lexicon, "used cat").phonemes).toBe("jˈuzd kˈæt")
})

test("-s, -ed and -ing come from the stem", () => {
  expect(toPhonemes(lexicon, "tests").phonemes).toBe("tˈɛsts")
  expect(toPhonemes(lexicon, "agents").phonemes).toBe("ˈAʤᵊnts")
  expect(toPhonemes(lexicon, "started").phonemes).toBe("stˈɑɹTᵻd")
  expect(toPhonemes(lexicon, "waiting").phonemes).toBe("wˈATɪŋ")
  expect(toPhonemes(lexicon, "tested").phonemes).toBe("tˈɛstᵻd")
})

test("capitals: Hello is found as hello, unknown capitals are spelled", () => {
  expect(toPhonemes(lexicon, "Hello").phonemes).toBe("həlˈO")
  expect(toPhonemes(lexicon, "PR").phonemes).toBe("pˌiˈɑɹ")
  expect(toPhonemes(lexicon, "ABC")).toEqual({ phonemes: "ˌAbˌisˈi", unknown: [] })
})

test("unknown lowercase words are spelled if they can be, and reported", () => {
  expect(toPhonemes(lexicon, "cab")).toEqual({ phonemes: "sˌiˌAbˈi", unknown: ["cab"] })
  expect(toPhonemes(lexicon, "café")).toEqual({ phonemes: "sˌiˌAˌɛfˈi", unknown: ["café"] })
  expect(toPhonemes(lexicon, "日本").unknown).toEqual(["日本"])
})

test("numbers, ordinals and words stuck to digits", () => {
  expect(toPhonemes(lexicon, "25").phonemes).toBe("twˈɛnti fˈIv")
  expect(toPhonemes(lexicon, "2nd").phonemes).toBe("sˈɛkənd")
  expect(toPhonemes(lexicon, "B2").phonemes).toBe("bˈi tˈu")
})

test("hyphens and slashes between words are spaces", () => {
  expect(toPhonemes(lexicon, "hello-world").phonemes).toBe("həlˈO wˈɜɹld")
})

test("flap and glottal stop are written T and t, as Kokoro v1.0 expects", () => {
  expect(toPhonemes(lexicon, "kitten").phonemes).toBe("kˈɪtn")
})

test("sentencePhonemes normalizes first: money", () => {
  expect(sentencePhonemes(lexicon, "$3.50").phonemes).toBe("θɹˈi dˈɑləɹz ænd fˈɪfti sˈɛnts")
})

test("applyStress follows misaki", () => {
  expect(applyStress("həlˈO", null)).toBe("həlˈO")
  expect(applyStress("həlˈO", -1)).toBe("həlˌO")
  expect(applyStress("həlˈO", -2)).toBe("həlO")
  expect(applyStress("kæt", 0)).toBe("kˌæt")
  expect(applyStress("kæt", 2)).toBe("kˈæt")
  expect(applyStress("kˌæt", 1)).toBe("kˈæt")
  expect(applyStress("st", 2)).toBe("st")
})
