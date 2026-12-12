import { expect, test } from "vitest"
import { SETTING_DEFAULTS, isSettingId, kokoroChosen, speechRuntimeOn, type SettingId } from "../../src/shared/got6Settings.js"
import { DEFAULT_SPEAK, parseSpeakPrefs } from "../../web/src/speakPrefs.js"
import { LONG_PIECE, kokoroPieces, replySentences, scriptLanguage } from "../../web/src/speechText.js"
import { parseTtsReply, parseTtsRequest } from "../../web/src/ttsProtocol.js"
import { VOICE_SERVER_OFF, runtimeAllowed, voiceServerFrom } from "../../web/src/voiceServer.js"

test("by default reading aloud uses the browser voice and the page policy is unchanged; only Kokoro loosens it", () => {
  expect(SETTING_DEFAULTS.speakEngine).toBe("browser")
  // The phase 1 "Speak the lead's replies" switch is gone; a stored value is skipped as unknown.
  expect(isSettingId("speakOn")).toBe(false)
  const defaults = (id: SettingId) => SETTING_DEFAULTS[id]
  expect(speechRuntimeOn(defaults)).toBe(false)
  expect(kokoroChosen(defaults)).toBe(false)
  expect(speechRuntimeOn((id) => (id === "speakEngine" ? "kokoro" : SETTING_DEFAULTS[id]))).toBe(true)
  expect(speechRuntimeOn((id) => (id === "voiceOn" ? true : SETTING_DEFAULTS[id]))).toBe(true)
  // Until the page knows the settings: the browser voice, strict policy.
  expect(VOICE_SERVER_OFF.speakEngine).toBe("browser")
  expect(runtimeAllowed(VOICE_SERVER_OFF)).toBe(false)
  expect(voiceServerFrom(null)).toBe(VOICE_SERVER_OFF)
})

test("voiceServerFrom reads the voice settings", () => {
  const view = { settings: [{ id: "speakEngine", value: "kokoro" }, { id: "voiceOn", value: false }, { id: "talkOn", value: true }], tokensToday: null } as unknown as Parameters<typeof voiceServerFrom>[0]
  expect(voiceServerFrom(view)).toEqual({ known: true, voiceOn: false, speakEngine: "kokoro", talkOn: true })
  expect(runtimeAllowed(voiceServerFrom(view))).toBe(true)
})

test("replySentences: markdown, code, emoji and tool words as they are said", () => {
  expect(replySentences("Done 🎉! Run `pnpm test`:\n\n```sh\npnpm test\n```\n\nThen open the PR.")).toEqual(["Done !", "Run P N P M test: I put code in the chat.", "Then open the P R."])
  expect(replySentences("```\nonly code\n```")).toEqual(["I put code in the chat."])
  expect(replySentences("")).toEqual([])
})

test("kokoroPieces: long sentences are cut at a comma near the middle, short ones stay whole", () => {
  const long = "I started two agents on the login bug, and the first one already found the cause: the session cookie expires after 10 minutes instead of 10 hours."
  const pieces = kokoroPieces([long, "Sure."])
  expect(pieces.length).toBeGreaterThan(2)
  expect(pieces.at(-1)).toBe("Sure.")
  expect(pieces.slice(0, -1).join(" ")).toBe(long)
  for (const piece of pieces.slice(0, -1)) expect(piece.length).toBeLessThanOrEqual(LONG_PIECE)
  const noCommas = "word ".repeat(40).trim()
  expect(kokoroPieces([noCommas])).toEqual([noCommas])
  // A comma near the start never leaves a tiny piece.
  expect(kokoroPieces([`Yes, ${"and then more words ".repeat(8).trim()}.`])).toHaveLength(1)
})

test("scriptLanguage: English and other Latin text is null, Greek and others are named", () => {
  expect(scriptLanguage("The tests pass.")).toBeNull()
  expect(scriptLanguage("Τα τεστ περνάνε. PR #12")).toBe("el")
  expect(scriptLanguage("Тесты проходят.")).toBe("ru")
  expect(scriptLanguage("123")).toBeNull()
})

test("speak prefs: defaults, and bad values fall back", () => {
  expect(parseSpeakPrefs(null)).toEqual(DEFAULT_SPEAK)
  expect(DEFAULT_SPEAK.allowOnline).toBe(false)
  expect(parseSpeakPrefs("{bad")).toEqual(DEFAULT_SPEAK)
  expect(DEFAULT_SPEAK.kokoroAnyway).toBe(false)
  expect(parseSpeakPrefs(JSON.stringify({ kokoroVoice: "am_michael", browserVoice: "Zira", allowOnline: true, kokoroAnyway: true }))).toEqual({ kokoroVoice: "am_michael", browserVoice: "Zira", allowOnline: true, kokoroAnyway: true })
  expect(parseSpeakPrefs(JSON.stringify({ kokoroVoice: "nope", browserVoice: "", allowOnline: "yes", kokoroAnyway: 1 }))).toEqual(DEFAULT_SPEAK)
})

test("tts worker messages are checked on arrival", () => {
  expect(parseTtsRequest({ type: "load", id: 1, dtype: "fp16", voice: "af_heart" })).toEqual({ type: "load", id: 1, dtype: "fp16", voice: "af_heart" })
  expect(parseTtsRequest({ type: "load", id: 1, dtype: "q8f16", voice: "af_heart" })).toBeNull()
  expect(parseTtsRequest({ type: "load", id: 1, dtype: "fp16", voice: "../x" })).toBeNull()
  expect(parseTtsRequest({ type: "speak", id: 2, text: "Hi." })).toEqual({ type: "speak", id: 2, text: "Hi." })
  expect(parseTtsRequest({ type: "speak", text: "Hi." })).toBeNull()
  const samples = new Float32Array(4)
  expect(parseTtsReply({ type: "audio", id: 2, samples, ms: 5 })).toEqual({ type: "audio", id: 2, samples, ms: 5 })
  expect(parseTtsReply({ type: "audio", id: 2, samples: [1], ms: 5 })).toBeNull()
  expect(parseTtsReply({ type: "failed", id: 3 })).toEqual({ type: "failed", id: 3, error: "failed" })
})
