import { createElement, type FunctionComponent } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, expect, test, vi } from "vitest"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

// A .tsx file: the root tsconfig (which checks tests) has no JSX, so it is imported by path.
const SPEAK_BUTTON = "../../web/src/SpeakButton.js"

const settingsView = (speakEngine: "browser" | "kokoro") => ({
  settings: [
    { id: "voiceOn", value: false, source: "got6", locked: false, lockedWhy: null },
    { id: "speakEngine", value: speakEngine, source: "got6", locked: false, lockedWhy: null },
  ],
  tokensToday: null,
})

// A browser with a local English voice. speak() holds each sentence until the test ends it.
function stubBrowser(speakEngine: "browser" | "kokoro" = "browser") {
  const fetches = vi.fn(async (url: string) => {
    expect(url).toBe("/api/settings")
    return new Response(JSON.stringify(settingsView(speakEngine)), { status: 200, headers: { "content-type": "application/json" } })
  })
  const workers = vi.fn()
  const audio = vi.fn()
  const spoken: { text: string; onend: (() => void) | null }[] = []
  const speech = {
    speak: vi.fn((utterance: { text: string; onend: (() => void) | null }) => void spoken.push(utterance)),
    cancel: vi.fn(),
    speaking: false,
    pending: false,
    getVoices: vi.fn(() => [{ name: "Local", lang: "en-US", voiceURI: "local", localService: true, default: true }]),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }
  const page = new EventTarget()
  vi.stubGlobal("fetch", fetches)
  vi.stubGlobal("Worker", workers)
  vi.stubGlobal("AudioContext", audio)
  vi.stubGlobal("speechSynthesis", speech)
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      voice: unknown = null
      lang = ""
      onend: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(public text: string) {}
    },
  )
  vi.stubGlobal("window", page)
  vi.stubGlobal("navigator", { language: "en-US" })
  return { fetches, workers, audio, speech, spoken, page }
}

// Each lead reply has a Read aloud button, always. Until it is clicked nothing loads, asks or plays.
test("the Read aloud button is always there, and nothing starts until it is clicked", async () => {
  const browser = stubBrowser("kokoro")
  await import("../../web/src/speech.js")
  await import("../../web/src/voiceServer.js")
  const { SpeakButton } = (await import(SPEAK_BUTTON)) as { SpeakButton: FunctionComponent<{ id: string; text: string }> }
  const html = renderToStaticMarkup(createElement(SpeakButton, { id: "m1", text: "The tests pass." }))
  expect(html).toContain("Read aloud")
  expect(html).toContain('aria-pressed="false"')
  // Even with Kokoro chosen: no request, no worker, no audio, no speech.
  expect(browser.fetches).not.toHaveBeenCalled()
  expect(browser.workers).not.toHaveBeenCalled()
  expect(browser.audio).not.toHaveBeenCalled()
  expect(browser.speech.speak).not.toHaveBeenCalled()
  expect(browser.speech.cancel).not.toHaveBeenCalled()
})

test("clicking play reads with the chosen voice (browser by default), and Esc stops it", async () => {
  const browser = stubBrowser("browser")
  const { speakReply } = await import("../../web/src/speech.js")
  const { readVoiceServer } = await import("../../web/src/voiceServer.js")
  expect(readVoiceServer().known).toBe(false)
  const reading = speakReply("m1", "The tests pass. I opened the PR.")
  // Still inside the click, before any await: an empty utterance, so iOS lets the page speak after the fetch.
  expect(browser.spoken.map((said) => said.text)).toEqual([""])
  // The click asks for the settings once, as the page did not know them yet, then speaks locally.
  await vi.waitFor(() => expect(browser.spoken).toHaveLength(2))
  expect(browser.fetches).toHaveBeenCalledTimes(1)
  expect(readVoiceServer().speakEngine).toBe("browser")
  expect(browser.spoken[1].text).toBe("The tests pass.")
  // Esc stops the speech only.
  const escape = Object.assign(new Event("keydown"), { key: "Escape" })
  browser.page.dispatchEvent(escape)
  expect(browser.speech.cancel).toHaveBeenCalled()
  browser.spoken[1].onend?.()
  await reading
  expect(browser.spoken).toHaveLength(2)
  expect(browser.workers).not.toHaveBeenCalled()
  expect(browser.audio).not.toHaveBeenCalled()
})
