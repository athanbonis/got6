import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { VoicePrefs } from "../../web/src/voicePrefs.js"
import { shownVoiceProblem, voiceLoadingText, voiceProblemText } from "../../web/src/voiceText.js"

// The phone bug: the mic sat on "Getting the voice model: 100%" while the worker was still fetching the model over a
// slow link, or had hung. Here the worker never answers, as on the phone.
vi.mock("../../web/src/voiceDownload.js", () => ({
  fetchDownloadStatus: async () => ({ id: "tiny-wasm", phase: "ready", done: 1, total: 1 }),
  deleteDownload: async () => true,
}))

class SilentWorker {
  static made: SilentWorker[] = []
  posted: unknown[] = []
  terminated = false
  private listeners = new Map<string, ((event: { data: unknown }) => void)[]>()
  constructor() {
    SilentWorker.made.push(this)
  }
  addEventListener(type: string, listener: (event: { data: unknown }) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
  }
  postMessage(message: unknown): void {
    this.posted.push(message)
  }
  terminate(): void {
    this.terminated = true
  }
  say(data: unknown): void {
    for (const listener of this.listeners.get("message") ?? []) listener({ data })
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  SilentWorker.made = []
  vi.stubGlobal("Worker", SilentWorker)
  // A phone: touch as the main pointer, no WebGPU.
  vi.stubGlobal("window", { matchMedia: () => ({ matches: true }) })
  vi.stubGlobal("navigator", {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.resetModules()
})

const prefs: VoicePrefs = { on: true, model: "auto", language: "auto" }

test("a phone load that never answers ends in a plain message with Try again, not 100%", async () => {
  const engine = await import("../../web/src/voiceEngine.js")
  const loaded = engine.ensureVoiceModel(prefs)
  await vi.advanceTimersByTimeAsync(0)
  const seen = (): { phase: string; percent: number } => engine.voiceStatusNow()
  expect(seen()).toMatchObject({ phase: "loading", percent: 0 })
  expect(voiceLoadingText(seen().percent)).toBe("Getting the voice model: 0%")

  await vi.advanceTimersByTimeAsync(engine.LOAD_TIMEOUT_MS)
  expect(await loaded).toBe(false)
  expect(seen().phase).toBe("failed")
  expect(SilentWorker.made[0]?.terminated).toBe(true)
  expect(engine.voiceModelProblem()).toBe("load")
  // Shown even when no press started the load, and the mic stays usable for Try again.
  const problem = shownVoiceProblem(null, "idle", true)
  expect(problem).toBe("load")
  expect(voiceProblemText("load")).toMatch(/try again/i)
})

test("progress from the worker shows the real percent and keeps a slow phone download alive", async () => {
  const engine = await import("../../web/src/voiceEngine.js")
  const loaded = engine.ensureVoiceModel(prefs)
  await vi.advanceTimersByTimeAsync(0)
  const worker = SilentWorker.made[0]
  const request = worker?.posted[0] as { id: number; keep: string | null }
  // The phone asks the worker to keep the pinned files, so a restart does not fetch them again.
  expect(request.keep).toBe("tiny-wasm")
  for (const percent of [10, 40, 80]) {
    await vi.advanceTimersByTimeAsync(engine.LOAD_TIMEOUT_MS - 1000)
    worker?.say({ type: "progress", id: request.id, percent })
  }
  expect(engine.voiceStatusNow()).toMatchObject({ phase: "loading", percent: 80 })
  worker?.say({ type: "done", id: request.id, text: "" })
  expect(await loaded).toBe(true)
  expect(engine.voiceStatusNow().phase).toBe("ready")
})
