import { useSyncExternalStore } from "react"
import { SAMPLE_RATE } from "../../src/shared/kokoroTokens.js"
import { kokoroModelIdFor, type KokoroVoice } from "../../src/shared/voiceManifest.js"
import { engineFor, kokoroDtype, kokoroFastEnough, pickBrowserVoice, type GpuInfo, type KokoroState } from "./speechChoice.js"
import { kokoroPieces, replySentences, scriptLanguage } from "./speechText.js"
import { readSpeakPrefs } from "./speakPrefs.js"
import { sentenceFeed, type SentenceFeed } from "./sentenceFeed.js"
import { parseTtsReply, type TtsRequest } from "./ttsProtocol.js"
import { fetchDownloadStatus } from "./voiceDownload.js"
import { readVoiceServer, runtimeAllowed, voiceServerNow } from "./voiceServer.js"
import { speakWatched, unlockInTap } from "./speechUnlock.js"

// Reads the lead's replies aloud: the browser's voice (speechSynthesis), or Kokoro in a worker (ttsWorker.ts) played
// through Web Audio. Nothing here runs until a Read aloud button (or the Settings sample) is clicked; the worker
// starts only for Kokoro. Text and audio stay in this page unless the owner allowed an online browser voice.
export interface SpeechStatus {
  // The message being read, or null.
  speakingId: string | null
  kokoro: KokoroState
  // Set when a reply could not be read: no voice on this computer for its language.
  problem: string | null
}

const IDLE: SpeechStatus = { speakingId: null, kokoro: { phase: "idle" }, problem: null }
let status: SpeechStatus = IDLE
const listeners = new Set<() => void>()

function setStatus(next: Partial<SpeechStatus>): void {
  status = { ...status, ...next }
  for (const listener of listeners) listener()
  watchEscape(status.speakingId !== null)
}

export function speakingNow(): string | null {
  return status.speakingId
}

export function useSpeechStatus(): SpeechStatus {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => status,
    () => IDLE,
  )
}

// Esc stops speech only; it never stops the lead's turn and is passed on to whatever else uses it.
let escapeOn = false
function onEscape(event: KeyboardEvent): void {
  if (event.key === "Escape") stopSpeech()
}
function watchEscape(on: boolean): void {
  if (on === escapeOn || typeof window === "undefined") return
  escapeOn = on
  if (on) window.addEventListener("keydown", onEscape)
  else window.removeEventListener("keydown", onEscape)
}

// ---- Kokoro worker

let worker: Worker | null = null
let nextId = 1
const waiting = new Map<number, { audio: (samples: Float32Array, ms: number) => void; done: () => void; fail: (error: string) => void }>()
let loading: Promise<void> | null = null
let loadedVoice: KokoroVoice | null = null
// Bumped by stopKokoro, so a load that was running then does not touch the status.
let epoch = 0

function startWorker(): Worker {
  if (worker !== null) return worker
  const created = new Worker(new URL("./ttsWorker.ts", import.meta.url), { type: "module" })
  created.addEventListener("message", (event: MessageEvent<unknown>) => {
    const reply = parseTtsReply(event.data)
    const entry = reply === null ? undefined : waiting.get(reply.id)
    if (reply === null || entry === undefined) return
    waiting.delete(reply.id)
    if (reply.type === "audio") entry.audio(reply.samples, reply.ms)
    else if (reply.type === "done") entry.done()
    else entry.fail(reply.error)
  })
  created.addEventListener("error", () => {
    worker = null
    for (const entry of waiting.values()) entry.fail("worker error")
    waiting.clear()
  })
  worker = created
  return created
}

function ask(build: (id: number) => TtsRequest): Promise<void> {
  return new Promise((resolve, reject) => {
    const id = nextId++
    waiting.set(id, { audio: () => resolve(), done: resolve, fail: (error) => reject(new Error(error)) })
    startWorker().postMessage(build(id))
  })
}

function make(text: string): Promise<{ samples: Float32Array; ms: number }> {
  return new Promise((resolve, reject) => {
    const id = nextId++
    waiting.set(id, { audio: (samples, ms) => resolve({ samples, ms }), done: () => reject(new Error("no audio")), fail: (error) => reject(new Error(error)) })
    startWorker().postMessage({ type: "speak", id, text } satisfies TtsRequest)
  })
}

export async function gpuInfo(): Promise<GpuInfo> {
  try {
    const adapter = navigator.gpu === undefined ? null : await navigator.gpu.requestAdapter()
    return adapter === null ? { webgpu: false, shaderF16: false } : { webgpu: true, shaderF16: adapter.features.has("shader-f16") }
  } catch {
    return { webgpu: false, shaderF16: false }
  }
}

// Said after loading and never played: the first run compiles the GPU shaders (once took 11 s in phase 0).
const WARM_UP = "Hello there."
// Timed, to decide whether Kokoro keeps up with speech on this computer: sentences as long as a typical reply's, since
// very short ones cost more per second of speech.
const SPEED_CHECK = [
  "I started two agents on the login bug, and the first one already found the cause in the session code.",
  "The fix is one line, the tests pass on this computer, and I can open a pull request whenever you want.",
]

async function measure(): Promise<number> {
  await make(WARM_UP)
  let ms = 0
  let seconds = 0
  for (const sentence of SPEED_CHECK) {
    const made = await make(sentence)
    ms += made.ms
    seconds += made.samples.length / SAMPLE_RATE
  }
  return seconds > 0 ? ms / 1000 / seconds : Number.POSITIVE_INFINITY
}

// Loads Kokoro when it is the chosen voice, downloaded, and this browser has WebGPU; then warms it up and checks its
// speed. Safe to call often: it loads once. Called on the first Read aloud click, never on page load.
export function ensureKokoro(): Promise<void> {
  const server = readVoiceServer()
  if (server.speakEngine !== "kokoro" || !runtimeAllowed(server)) return Promise.resolve()
  if (loading !== null) return loading
  // Loaded, too slow, broken or impossible here: Settings' "Check again" calls stopKokoro first.
  if (["ready", "slow", "failed", "no-webgpu"].includes(status.kokoro.phase)) return Promise.resolve()
  const mine = epoch
  const still = (): boolean => mine === epoch
  loading = (async () => {
    const dtype = kokoroDtype(await gpuInfo())
    if (!still()) return
    if (dtype === null) return setStatus({ kokoro: { phase: "no-webgpu" } })
    if ((await fetchDownloadStatus(kokoroModelIdFor(dtype)))?.phase !== "ready") {
      if (still()) setStatus({ kokoro: { phase: "not-downloaded" } })
      return
    }
    if (!still()) return
    setStatus({ kokoro: { phase: "loading" } })
    try {
      const voice = readSpeakPrefs().kokoroVoice
      await ask((id) => ({ type: "load", id, dtype, voice }))
      loadedVoice = voice
      const rtf = await measure()
      if (still()) setStatus({ kokoro: kokoroFastEnough(rtf) ? { phase: "ready", rtf } : { phase: "slow", rtf } })
    } catch {
      if (still()) setStatus({ kokoro: { phase: "failed" } })
    }
  })().finally(() => {
    if (still()) loading = null
  })
  return loading
}

// Stops the worker and frees the model (and its GPU memory). The next ensureKokoro loads it again.
export function stopKokoro(): void {
  epoch++
  worker?.terminate()
  worker = null
  for (const entry of waiting.values()) entry.fail("stopped")
  waiting.clear()
  loading = null
  loadedVoice = null
  setStatus({ kokoro: { phase: "idle" } })
}

// ---- Playback

let audio: AudioContext | null = null
let source: AudioBufferSourceNode | null = null

function audioContext(): AudioContext {
  audio ??= new AudioContext({ sampleRate: SAMPLE_RATE })
  return audio
}
// Bumped by every new reply and by stop: a reading that is no longer current ends quietly.
let reading = 0

function playSamples(samples: Float32Array, mine: number): Promise<void> {
  return new Promise((resolve) => {
    if (mine !== reading) return resolve()
    const context = audioContext()
    void context.resume().catch(() => undefined)
    const buffer = context.createBuffer(1, samples.length, SAMPLE_RATE)
    buffer.copyToChannel(new Float32Array(samples), 0)
    const node = context.createBufferSource()
    node.buffer = buffer
    node.connect(context.destination)
    node.onended = () => {
      if (source === node) source = null
      resolve()
    }
    source = node
    node.start()
  })
}

// Pieces play in order while the next two are made, so the worker never waits for playback; on a slow GPU that
// shortens the pauses. Long sentences are cut into pieces as they are taken from the feed. If Kokoro breaks, the
// pieces not played yet go back to the front of the feed and the error is thrown.
async function readWithKokoro(feed: SentenceFeed, mine: number, started: () => void): Promise<void> {
  const voice = readSpeakPrefs().kokoroVoice
  if (voice !== loadedVoice) {
    await ask((id) => ({ type: "voice", id, voice }))
    loadedVoice = voice
  }
  const ahead: { text: string; job: Promise<{ samples: Float32Array; ms: number }> }[] = []
  const pieces: string[] = []
  const request = (text: string): void => {
    const job = make(text)
    // A failed piece is noticed when it is awaited, not while another one plays.
    job.catch(() => undefined)
    ahead.push({ text, job })
  }
  // Asks for what is there now, without waiting for more.
  const topUp = (): void => {
    while (ahead.length < 2) {
      if (pieces.length === 0) {
        const sentence = feed.take()
        if (typeof sentence !== "string") return
        pieces.push(...kokoroPieces([sentence]))
      }
      const piece = pieces.shift()
      if (piece !== undefined) request(piece)
    }
  }
  try {
    for (;;) {
      topUp()
      const first = ahead[0]
      if (first === undefined) {
        const sentence = await feed.next()
        if (sentence === null || mine !== reading) return
        pieces.push(...kokoroPieces([sentence]))
        continue
      }
      const made = await first.job
      ahead.shift()
      if (mine !== reading) return
      topUp()
      started()
      await playSamples(made.samples, mine)
      if (mine !== reading) return
    }
  } catch (error) {
    feed.unshift([...ahead.map((item) => item.text), ...pieces])
    throw error
  }
}

async function browserVoices(): Promise<SpeechSynthesisVoice[]> {
  const now = speechSynthesis.getVoices()
  if (now.length > 0) return now
  // Chrome fills the list a moment after the first call.
  await new Promise<void>((resolve) => {
    const done = (): void => {
      speechSynthesis.removeEventListener("voiceschanged", done)
      resolve()
    }
    speechSynthesis.addEventListener("voiceschanged", done)
    setTimeout(done, 1500)
  })
  return speechSynthesis.getVoices()
}

export async function chooseBrowserVoice(language: string): Promise<SpeechSynthesisVoice | null> {
  if (typeof speechSynthesis === "undefined") return null
  const voices = await browserVoices()
  const prefs = readSpeakPrefs()
  const picked = pickBrowserVoice(voices, { allowOnline: prefs.allowOnline, preferred: prefs.browserVoice, language, region: navigator.language })
  return voices.find((voice) => voice.voiceURI === picked?.voiceURI) ?? null
}

async function readWithBrowser(feed: SentenceFeed, language: string, mine: number, started: () => void): Promise<boolean> {
  const voice = await chooseBrowserVoice(language)
  if (voice === null) return false
  for (;;) {
    const sentence = await feed.next()
    if (sentence === null || mine !== reading) return true
    const utterance = new SpeechSynthesisUtterance(sentence)
    utterance.voice = voice
    utterance.lang = voice.lang
    if ((await speakWatched(speechSynthesis, utterance, started)) === "dropped") {
      if (mine === reading) setStatus({ problem: DROPPED })
      return true
    }
  }
}

const NO_VOICE = "No voice on this computer reads this language. Allow online voices in Settings > Voice, or install one."
const DROPPED = "The browser did not start reading. Tap Read aloud again."

// The feed being read now; stopping speech ends it, so a reader waiting for more lets go.
let activeFeed: SentenceFeed | null = null

export interface SpeakOptions {
  // The language of the text, or null for English (see scriptLanguage).
  language?: string | null
  // Called once, when the first sound plays.
  onAudio?: () => void
  // Called from a tap (Read aloud): start speech and audio in it, as iOS refuses them after an await.
  inTap?: boolean
}

// Reads sentences aloud as the feed gives them, stopping whatever was being read. Resolves when the feed is done and
// said, or when it is stopped.
export async function speakFeed(messageId: string, feed: SentenceFeed, options: SpeakOptions = {}): Promise<void> {
  stopSpeech()
  const mine = reading
  activeFeed = feed
  const language = options.language ?? null
  let heard = false
  const started = (): void => {
    if (heard || mine !== reading) return
    heard = true
    options.onAudio?.()
  }
  setStatus({ speakingId: messageId, problem: null })
  // Before any await: iOS allows speech and Web Audio only inside the tap.
  if (options.inTap === true)
    unlockInTap({
      synth: typeof speechSynthesis === "undefined" ? null : speechSynthesis,
      makeUtterance: typeof SpeechSynthesisUtterance === "undefined" ? null : (text: string) => new SpeechSynthesisUtterance(text),
      audio: readVoiceServer().speakEngine === "kokoro" && typeof AudioContext !== "undefined" ? audioContext : null,
    })
  try {
    // The page usually knows the chosen voice already; if not, it asks now, on the click.
    await voiceServerNow()
    if (mine !== reading) return
    let engine = engineFor(readVoiceServer().speakEngine, status.kokoro, language, readSpeakPrefs().kokoroAnyway)
    if (engine === "wait") {
      await ensureKokoro()
      engine = engineFor(readVoiceServer().speakEngine, status.kokoro, language, readSpeakPrefs().kokoroAnyway)
    }
    if (engine === "kokoro") {
      try {
        await readWithKokoro(feed, mine, started)
      } catch {
        // Kokoro broke mid-reply: the browser voice reads the rest, and Settings says so.
        stopKokoro()
        setStatus({ kokoro: { phase: "failed" } })
      }
    }
    if (mine === reading && !feed.done() && !(await readWithBrowser(feed, language ?? "en", mine, started)) && mine === reading) setStatus({ problem: NO_VOICE })
  } finally {
    if (mine === reading) setStatus({ speakingId: null })
    if (activeFeed === feed) activeFeed = null
  }
}

// Reads one reply aloud, stopping whatever was being read. Resolves when it is done or stopped. Call it from the tap.
export async function speakReply(messageId: string, text: string): Promise<void> {
  const sentences = replySentences(text)
  if (sentences.length === 0) {
    stopSpeech()
    return
  }
  await speakFeed(messageId, sentenceFeed(sentences, true), { language: scriptLanguage(text), inTap: true })
}

// Stops speech only: never the lead's turn.
export function stopSpeech(): void {
  reading++
  activeFeed?.end()
  activeFeed = null
  if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel()
  try {
    source?.stop()
  } catch {
    // Already ended.
  }
  source = null
  if (status.speakingId !== null) setStatus({ speakingId: null })
}
