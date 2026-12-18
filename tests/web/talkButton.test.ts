import { createElement, type FunctionComponent } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, expect, test, vi } from "vitest"
import type { TalkPoll } from "../../src/shared/talk.js"
import { SETTING_DEFAULTS, speechRuntimeOn } from "../../src/shared/got6Settings.js"
import { sentenceFeed } from "../../web/src/sentenceFeed.js"
import { followAnswer, TALK_POLL_MS } from "../../web/src/talkAnswer.js"
import { talkShown, voiceServerFrom, VOICE_SERVER_OFF } from "../../web/src/voiceServer.js"
import type { Talk } from "../../web/src/useTalk.js"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

// A .tsx file: the root tsconfig (which checks tests) has no JSX, so it is imported by path.
const TALK_BUTTON = "../../web/src/TalkButton.js"
const LEAD_HOME = "../../web/src/LeadHomePane.js"

const view = (values: Record<string, unknown>) => ({ settings: Object.entries(values).map(([id, value]) => ({ id, value, source: "got6", locked: false, lockedWhy: null })), tokensToday: null }) as unknown as Parameters<typeof voiceServerFrom>[0]

// Like the Read aloud button: with Talk off (the default) nothing shows and nothing starts.
test("Talk off (the default): no button, no mic, no request, no worker, no audio; the page policy is unchanged", async () => {
  expect(SETTING_DEFAULTS.talkOn).toBe(false)
  expect(VOICE_SERVER_OFF.talkOn).toBe(false)
  expect(talkShown(VOICE_SERVER_OFF)).toBe(false)
  // Voice input on is not enough; Talk on without voice input is not enough either.
  expect(talkShown(voiceServerFrom(view({ voiceOn: true, speakEngine: "browser", talkOn: false })))).toBe(false)
  expect(talkShown(voiceServerFrom(view({ voiceOn: false, speakEngine: "browser", talkOn: true })))).toBe(false)
  expect(talkShown(voiceServerFrom(view({ voiceOn: true, speakEngine: "browser", talkOn: true })))).toBe(true)
  // Talk adds nothing to the page policy: only voice input or Kokoro loosen it.
  expect(speechRuntimeOn((id) => (id === "talkOn" ? true : SETTING_DEFAULTS[id]))).toBe(false)

  const fetches = vi.fn()
  const getUserMedia = vi.fn()
  const workers = vi.fn()
  const audio = vi.fn()
  const speech = { speak: vi.fn(), cancel: vi.fn(), getVoices: vi.fn(() => []), addEventListener: vi.fn(), removeEventListener: vi.fn() }
  vi.stubGlobal("fetch", fetches)
  vi.stubGlobal("navigator", { language: "en-US", mediaDevices: { getUserMedia } })
  vi.stubGlobal("Worker", workers)
  vi.stubGlobal("AudioContext", audio)
  vi.stubGlobal("speechSynthesis", speech)
  vi.stubGlobal("window", new EventTarget())
  const { TalkButton } = (await import(TALK_BUTTON)) as { TalkButton: FunctionComponent<{ talk: Talk }> }
  const { useTalk } = await import("../../web/src/useTalk.js")
  const onKeep = vi.fn()
  const onStart = vi.fn()
  // As the app has it: one Talk session for the Lead page, its button in the chat's box and on the empty page.
  const Page = () => createElement(TalkButton, { talk: useTalk({ paneId: null, leadName: "Got6", onKeep, onStart }) })
  expect(renderToStaticMarkup(createElement(Page))).toBe("")
  for (const touched of [fetches, getUserMedia, workers, audio, speech.speak, speech.cancel, onKeep, onStart]) expect(touched).not.toHaveBeenCalled()
})

// On the empty Lead page with no lead yet: pressing Talk starts the lead (the app passes onStart only then), and
// Talk starts at once; its first send goes to the lead once it runs.
test("no lead yet: pressing Talk starts the lead", async () => {
  const getUserMedia = vi.fn(() => new Promise(() => undefined))
  vi.stubGlobal("navigator", { language: "en-US", mediaDevices: { getUserMedia } })
  vi.stubGlobal("window", new EventTarget())
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => undefined)))
  const { useTalk } = await import("../../web/src/useTalk.js")
  const onStart = vi.fn()
  let talk: Talk | null = null
  const Page = () => {
    talk = useTalk({ paneId: null, leadName: "Got6", onKeep: () => undefined, onStart })
    return null
  }
  renderToStaticMarkup(createElement(Page))
  ;(talk as Talk | null)?.toggle()
  expect(onStart).toHaveBeenCalledTimes(1)
})

const talkOf = (over: Partial<Talk> = {}): Talk => ({ shown: true, phase: "off", problem: null, heard: null, reply: null, partial: null, level: { current: 0 }, toggle: () => undefined, elsewhere: null, takeHere: () => undefined, ...over })

test("Talk on: a round Talk button that says what it does, Stop while it runs, and the last problem", async () => {
  const { TalkButton } = (await import(TALK_BUTTON)) as { TalkButton: FunctionComponent<{ talk: Talk }> }
  const off = renderToStaticMarkup(createElement(TalkButton, { talk: talkOf() }))
  expect(off).toContain('aria-label="Talk"')
  expect(off).toContain('aria-pressed="false"')
  const on = renderToStaticMarkup(createElement(TalkButton, { talk: talkOf({ phase: "listening" }) }))
  expect(on).toContain('aria-label="Stop talking"')
  expect(on).toContain('aria-pressed="true"')
  expect(renderToStaticMarkup(createElement(TalkButton, { talk: talkOf({ problem: "No mic." }) }))).toContain("No mic.")
  expect(renderToStaticMarkup(createElement(TalkButton, { talk: talkOf({ shown: false }) }))).toBe("")
  // On another device: where, and a way to take it here.
  const away = renderToStaticMarkup(createElement(TalkButton, { talk: talkOf({ elsewhere: "Laptop" }) }))
  expect(away).toContain("Talk is on, on Laptop")
  expect(away).toContain("Take it here")
})

// Before any message, the Lead page is the big "What should we get done?" box: Talk is there too, so a first
// conversation can start by talking.
test("the empty Lead page: the Talk button is there when Talk is on, and nothing is when it is off", async () => {
  vi.stubGlobal("window", new EventTarget())
  vi.stubGlobal("navigator", { language: "en-US" })
  const { TalkButton } = (await import(TALK_BUTTON)) as { TalkButton: FunctionComponent<{ talk: Talk }> }
  const { FirstRun } = (await import(LEAD_HOME)) as { FirstRun: FunctionComponent<{ props: unknown; onSent: () => void }> }
  const props = (talk: Talk) => ({ text: "", onText: () => undefined, onAsk: async () => ({ ok: true, note: null }), engineUp: true, talkButton: createElement(TalkButton, { talk }) })
  const on = renderToStaticMarkup(createElement(FirstRun, { props: props(talkOf()), onSent: () => undefined }))
  expect(on).toContain("What should we get done?")
  expect(on).toMatch(/<button type="button" class="talk-round"[^>]*>.*<\/button><button type="submit"/)
  const off = renderToStaticMarkup(createElement(FirstRun, { props: props(talkOf({ shown: false })), onSent: () => undefined }))
  expect(off).not.toContain("talk-round")
})

// A fake clock: scheduled polls run when the test says.
function fakeTimers() {
  let now = 0
  const due: { at: number; run: () => void }[] = []
  return {
    deps: (poll: (after: string) => Promise<TalkPoll | null>) => ({
      poll,
      schedule: (run: () => void, ms: number) => {
        const entry = { at: now + ms, run }
        due.push(entry)
        return () => void due.splice(due.indexOf(entry), 1)
      },
    }),
    async tick(ms = TALK_POLL_MS) {
      now += ms
      for (const entry of due.filter((item) => item.at <= now)) {
        due.splice(due.indexOf(entry), 1)
        entry.run()
      }
      await new Promise((resolve) => setTimeout(resolve, 0))
    },
    pending: () => due.length,
  }
}

test("following the answer: finished draft sentences go to the voice early, once each, then the rest of the reply", async () => {
  const polls: TalkPoll[] = [
    { draft: null, reply: null, done: false },
    { draft: "Sure. Two bugs", reply: null, done: false },
    { draft: "Sure. Two bugs are open. One", reply: null, done: false },
    { draft: "Sure. Two bugs are open. One", reply: null, done: false },
    { draft: null, reply: "Sure. Two bugs are open. One needs you.", done: true },
  ]
  const asked: string[] = []
  const timers = fakeTimers()
  const feed = sentenceFeed()
  const said: [string[], boolean][] = []
  const replied = vi.fn()
  followAnswer("m1", feed, timers.deps(async (after) => (asked.push(after), polls.shift() ?? null)), { said: (sentences, early) => said.push([[...sentences], early]), replied })
  await timers.tick(0)
  for (let index = 0; index < 4; index++) await timers.tick()
  expect(asked).toEqual(["m1", "m1", "m1", "m1", "m1"])
  expect(said).toEqual([
    [["Sure."], true],
    [["Two bugs are open."], true],
    [["One needs you."], false],
  ])
  expect(replied).toHaveBeenCalledTimes(1)
  const out: string[] = []
  for (let sentence = await feed.next(); sentence !== null; sentence = await feed.next()) out.push(sentence)
  expect(out).toEqual(["Sure.", "Two bugs are open.", "One needs you."])
  expect(timers.pending()).toBe(0)
})

test("following the answer: a turn that ends without a reply ends it; stop ends it at once; a held send has nothing to follow", async () => {
  const timers = fakeTimers()
  const idle = sentenceFeed()
  followAnswer("m1", idle, timers.deps(async () => ({ draft: null, reply: null, done: true })))
  await timers.tick(0)
  for (let index = 0; index < 20 && !idle.done(); index++) await timers.tick()
  expect(idle.done()).toBe(true)

  const stopped = sentenceFeed()
  const stop = followAnswer("m2", stopped, timers.deps(async () => ({ draft: "Sure. Two", reply: null, done: false })))
  await timers.tick(0)
  stop()
  expect(timers.pending()).toBe(0)
  expect(await stopped.next()).toBe("Sure.")
  expect(await stopped.next()).toBeNull()

  const held = sentenceFeed()
  const poll = vi.fn()
  followAnswer(null, held, timers.deps(poll))
  await timers.tick(0)
  expect(held.done()).toBe(true)
  expect(poll).not.toHaveBeenCalled()
})

// The voice reads a feed as it fills: the first sentence plays before the rest exist.
test("speaking a feed: the browser voice says the first sentence while the lead still writes, and reports the first sound once", async () => {
  const settings = { settings: [{ id: "voiceOn", value: true, source: "got6", locked: false, lockedWhy: null }, { id: "speakEngine", value: "browser", source: "got6", locked: false, lockedWhy: null }], tokensToday: null }
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(settings), { status: 200, headers: { "content-type": "application/json" } })))
  const spoken: { text: string; onstart: (() => void) | null; onend: (() => void) | null }[] = []
  vi.stubGlobal("speechSynthesis", { speak: vi.fn((utterance: (typeof spoken)[number]) => void spoken.push(utterance)), cancel: vi.fn(), getVoices: () => [{ name: "Local", lang: "en-US", voiceURI: "local", localService: true, default: true }], addEventListener: vi.fn(), removeEventListener: vi.fn() })
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      voice: unknown = null
      lang = ""
      onstart: (() => void) | null = null
      onend: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(public text: string) {}
    },
  )
  vi.stubGlobal("window", new EventTarget())
  vi.stubGlobal("navigator", { language: "en-US" })
  vi.stubGlobal("Worker", vi.fn())
  const { speakFeed } = await import("../../web/src/speech.js")
  const feed = sentenceFeed()
  const onAudio = vi.fn()
  const done = speakFeed("talk", feed, { language: null, onAudio })
  feed.push(["Sure."])
  await vi.waitFor(() => expect(spoken.map((utterance) => utterance.text)).toEqual(["Sure."]))
  spoken[0].onstart?.()
  spoken[0].onend?.()
  feed.push(["Two bugs are open."])
  await vi.waitFor(() => expect(spoken).toHaveLength(2))
  spoken[1].onstart?.()
  spoken[1].onend?.()
  feed.end()
  await done
  expect(onAudio).toHaveBeenCalledTimes(1)
})
