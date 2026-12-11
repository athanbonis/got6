import { expect, test } from "vitest"
import { MAX_KOKORO_RTF, engineFor, kokoroDtype, kokoroFastEnough, kokoroNote, onlineVoiceNote, pickBrowserVoice, usableVoices, type BrowserVoice } from "../../web/src/speechChoice.js"

const voice = (name: string, lang: string, localService: boolean, extra: Partial<BrowserVoice> = {}): BrowserVoice => ({ name, lang, voiceURI: name, localService, default: false, ...extra })
const LOCAL_EN = voice("Microsoft Zira - English (United States)", "en-US", true)
const LOCAL_GB = voice("Microsoft Hazel - English (United Kingdom)", "en-GB", true)
const LOCAL_EL = voice("Microsoft Stefanos - Greek", "el-GR", true)
const GOOGLE = voice("Google US English", "en-US", false)
const EDGE = voice("Microsoft Aria Online (Natural) - English (United States)", "en-US", false)

test("Kokoro only on WebGPU: fp16 with shader-f16, else fp32, never WASM", () => {
  expect(kokoroDtype({ webgpu: true, shaderF16: true })).toBe("fp16")
  expect(kokoroDtype({ webgpu: true, shaderF16: false })).toBe("fp32")
  expect(kokoroDtype({ webgpu: false, shaderF16: true })).toBeNull()
})

test("the speed check falls back above 0.9 seconds of work per second of speech", () => {
  expect(MAX_KOKORO_RTF).toBe(0.9)
  expect(kokoroFastEnough(0.3)).toBe(true)
  expect(kokoroFastEnough(0.9)).toBe(true)
  expect(kokoroFastEnough(0.91)).toBe(false)
  expect(kokoroFastEnough(Number.POSITIVE_INFINITY)).toBe(false)
  expect(kokoroFastEnough(Number.NaN)).toBe(false)
  expect(kokoroFastEnough(0)).toBe(false)
})

test("engineFor: Kokoro only when chosen, ready and the reply is English", () => {
  expect(engineFor("browser", { phase: "ready", rtf: 0.3 }, null)).toBe("browser")
  expect(engineFor("kokoro", { phase: "ready", rtf: 0.3 }, null)).toBe("kokoro")
  expect(engineFor("kokoro", { phase: "ready", rtf: 0.3 }, "el")).toBe("browser")
  expect(engineFor("kokoro", { phase: "loading" }, null)).toBe("wait")
  expect(engineFor("kokoro", { phase: "idle" }, null)).toBe("wait")
  for (const phase of ["no-webgpu", "not-downloaded", "failed"] as const) expect(engineFor("kokoro", { phase }, null)).toBe("browser")
  expect(engineFor("kokoro", { phase: "slow", rtf: 1.4 }, null)).toBe("browser")
})

test("Use Kokoro anyway: a slow check reads with Kokoro only when the owner chose it", () => {
  const slow = { phase: "slow", rtf: 0.93 } as const
  expect(engineFor("kokoro", slow, null)).toBe("browser")
  expect(engineFor("kokoro", slow, null, false)).toBe("browser")
  expect(engineFor("kokoro", slow, null, true)).toBe("kokoro")
  // Only the speed check is overridden: not a failed load, no WebGPU, another language or the browser engine.
  expect(engineFor("kokoro", { phase: "failed" }, null, true)).toBe("browser")
  expect(engineFor("kokoro", { phase: "no-webgpu" }, null, true)).toBe("browser")
  expect(engineFor("kokoro", slow, "el", true)).toBe("browser")
  expect(engineFor("browser", slow, null, true)).toBe("browser")
  expect(kokoroNote(slow, true)).toMatch(/Using Kokoro anyway.*0\.93.*pause/)
  expect(kokoroNote(slow, false)).toMatch(/too slow/)
})

test("Settings says why the browser voice reads", () => {
  expect(kokoroNote({ phase: "slow", rtf: 1.42 })).toMatch(/too slow.*1\.42.*0\.9.*browser voice/)
  expect(kokoroNote({ phase: "no-webgpu" })).toMatch(/WebGPU/)
  expect(kokoroNote({ phase: "failed" })).toMatch(/browser voice/)
  expect(kokoroNote({ phase: "ready", rtf: 0.25 })).toMatch(/4 times faster/)
  expect(kokoroNote({ phase: "idle" })).toBeNull()
})

test("online voices are hidden unless allowed, and say where the text goes", () => {
  const all = [LOCAL_EN, GOOGLE, EDGE, LOCAL_EN]
  expect(usableVoices(all, false)).toEqual([LOCAL_EN])
  expect(usableVoices(all, true)).toEqual([LOCAL_EN, GOOGLE, EDGE])
  expect(onlineVoiceNote(LOCAL_EN)).toBeNull()
  expect(onlineVoiceNote(GOOGLE)).toMatch(/Google/)
  expect(onlineVoiceNote(EDGE)).toMatch(/Microsoft/)
})

test("pickBrowserVoice: the owner's pick, else a local voice in the language, never online unless allowed", () => {
  const voices = [GOOGLE, LOCAL_GB, LOCAL_EN, LOCAL_EL]
  expect(pickBrowserVoice(voices, { allowOnline: false, preferred: null, language: "en", region: "en-US" })).toBe(LOCAL_EN)
  expect(pickBrowserVoice(voices, { allowOnline: false, preferred: null, language: "en", region: "en-GB" })).toBe(LOCAL_GB)
  expect(pickBrowserVoice(voices, { allowOnline: false, preferred: GOOGLE.voiceURI, language: "en" })).not.toBe(GOOGLE)
  expect(pickBrowserVoice(voices, { allowOnline: true, preferred: GOOGLE.voiceURI, language: "en" })).toBe(GOOGLE)
  expect(pickBrowserVoice(voices, { allowOnline: false, preferred: null, language: "el" })).toBe(LOCAL_EL)
  expect(pickBrowserVoice([GOOGLE], { allowOnline: false, preferred: null, language: "en" })).toBeNull()
  // A local voice beats an online one even when online voices are allowed.
  expect(pickBrowserVoice([GOOGLE, LOCAL_GB], { allowOnline: true, preferred: null, language: "en", region: "en-US" })).toBe(LOCAL_GB)
})
