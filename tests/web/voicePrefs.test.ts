import { expect, test } from "vitest"
import { DEFAULT_VOICE, LANGUAGES, languageName, parseVoicePrefs, serializeVoicePrefs , voiceOnFrom, withServerOn } from "../../web/src/voicePrefs.js"

test("off by default, auto model and language", () => {
  expect(DEFAULT_VOICE).toEqual({ on: false, model: "auto", language: "auto" })
  expect(parseVoicePrefs(null)).toEqual(DEFAULT_VOICE)
})

test("round trips", () => {
  const prefs = { on: true, model: "small", language: "de" } as const
  expect(parseVoicePrefs(serializeVoicePrefs(prefs))).toEqual(prefs)
})

test("junk falls back per field, never throws", () => {
  expect(parseVoicePrefs("{nope")).toEqual(DEFAULT_VOICE)
  expect(parseVoicePrefs("[1]")).toEqual(DEFAULT_VOICE)
  expect(parseVoicePrefs(JSON.stringify({ on: "yes", model: "huge", language: "xx" }))).toEqual(DEFAULT_VOICE)
  expect(parseVoicePrefs(JSON.stringify({ on: true, model: "bogus", language: "fr" }))).toEqual({ on: true, model: "auto", language: "fr" })
})

test("language names for the model; auto is none", () => {
  expect(languageName("auto")).toBeNull()
  expect(languageName("de")).toBe("german")
  expect(LANGUAGES.every((language) => language.code === "auto" || languageName(language.code) !== null)).toBe(true)
})

test("voice is on only when the Got6 setting says so (it also sets the page policy)", () => {
  const view = (value: unknown) => ({ settings: [{ id: "voiceOn", value }], tokensToday: null }) as unknown as Parameters<typeof voiceOnFrom>[0]
  expect(voiceOnFrom(null)).toBe(false)
  expect(voiceOnFrom(view(false))).toBe(false)
  expect(voiceOnFrom(view("true"))).toBe(false)
  expect(voiceOnFrom(view(true))).toBe(true)
})

test("a saved 'on' from this browser alone does not turn voice on", () => {
  expect(withServerOn({ on: true, model: "small", language: "de" }, false)).toEqual({ on: false, model: "small", language: "de" })
  expect(withServerOn({ on: false, model: "auto", language: "auto" }, true)).toEqual({ on: true, model: "auto", language: "auto" })
})
