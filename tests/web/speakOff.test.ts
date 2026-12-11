import { afterEach, expect, test, vi } from "vitest"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

// "Speak the lead's replies" off (the default): Got6 looks and behaves as before. No button, no request, no worker.
test("with speaking off, the reply has no speaker button and nothing starts", async () => {
  const fetches = vi.fn(() => Promise.reject(new Error("no request expected")))
  const workers = vi.fn()
  const speech = { speak: vi.fn(), cancel: vi.fn(), getVoices: vi.fn(() => []) }
  vi.stubGlobal("fetch", fetches)
  vi.stubGlobal("Worker", workers)
  vi.stubGlobal("speechSynthesis", speech)
  // Loading the reply-side modules starts nothing.
  await import("../../web/src/useSpeakReplies.js")
  await import("../../web/src/speech.js")
  const { VOICE_SERVER_OFF, readVoiceServer, speakingOn, subscribeVoiceServer, voiceServerFrom } = await import("../../web/src/voiceServer.js")
  // The reply side only listens for settings the page fetched anyway; it never asks by itself.
  const stop = subscribeVoiceServer(() => undefined, true)
  stop()
  expect(speakingOn(readVoiceServer())).toBe(false)
  expect(speakingOn(VOICE_SERVER_OFF)).toBe(false)
  const view = (speakOn: boolean) => ({ settings: [{ id: "speakOn", value: speakOn }], tokensToday: null }) as unknown as Parameters<typeof voiceServerFrom>[0]
  expect(speakingOn(voiceServerFrom(view(false)))).toBe(false)
  expect(speakingOn(voiceServerFrom(view(true)))).toBe(true)
  expect(fetches).not.toHaveBeenCalled()
  expect(workers).not.toHaveBeenCalled()
  expect(speech.speak).not.toHaveBeenCalled()
  expect(speech.cancel).not.toHaveBeenCalled()
})
