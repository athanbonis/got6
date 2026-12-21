import { useSyncExternalStore } from "react"
import { chooseModel, deleteVoiceCache, type VoiceModel } from "./voiceModel.js"
import { VOICE_MODELS } from "../../src/shared/voiceManifest.js"
import { deleteDownload, fetchDownloadStatus } from "./voiceDownload.js"
import { deleteKeptVoiceFiles } from "./voiceFileCache.js"
import { parseReply, type WorkerRequest } from "./voiceProtocol.js"
import { TOUCH_QUERY } from "./phoneScreen.js"
import type { VoicePrefs } from "./voicePrefs.js"

// The page side of the voice worker: one worker, one model at a time, and a status the UI can show.
// Nothing here loads until voice is turned on, and the model library only loads inside the worker.
export interface VoiceStatus {
  phase: "idle" | "loading" | "ready" | "failed"
  percent: number
  model: VoiceModel | null
}
const IDLE: VoiceStatus = { phase: "idle", percent: 0, model: null }

let status: VoiceStatus = IDLE
const listeners = new Set<() => void>()
let worker: Worker | null = null
let nextId = 1
const waiting = new Map<number, { done: (text: string) => void; fail: () => void; progress?: (percent: number) => void }>()
let loading: Promise<boolean> | null = null
// Bumped by stopVoice so a load that was running then does not touch the status.
let epoch = 0

function setStatus(next: VoiceStatus): void {
  status = next
  for (const listener of listeners) listener()
}

export function useVoiceStatus(): VoiceStatus {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => status,
    () => IDLE,
  )
}

// The status outside React (Talk and tests).
export function voiceStatusNow(): VoiceStatus {
  return status
}

export async function hasWebGpu(): Promise<boolean> {
  try {
    return navigator.gpu !== undefined && (await navigator.gpu.requestAdapter()) !== null
  } catch {
    return false
  }
}

// A touch screen as the main pointer: a phone or tablet, where the larger model can use up the page's memory.
export function onPhone(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(TOUCH_QUERY).matches
}

function startWorker(): Worker {
  if (worker !== null) return worker
  const created = new Worker(new URL("./voiceWorker.ts", import.meta.url), { type: "module" })
  created.addEventListener("message", (event: MessageEvent<unknown>) => {
    const reply = parseReply(event.data)
    const entry = reply === null ? undefined : waiting.get(reply.id)
    if (reply === null || entry === undefined) return
    if (reply.type === "progress") entry.progress?.(reply.percent)
    else {
      waiting.delete(reply.id)
      if (reply.type === "done") entry.done(reply.text)
      else entry.fail()
    }
  })
  // A worker that dies fails everything waiting and is made again next time.
  created.addEventListener("error", () => {
    worker = null
    for (const entry of waiting.values()) entry.fail()
    waiting.clear()
  })
  worker = created
  return created
}

function request(build: (id: number) => WorkerRequest, transfer: Transferable[], progress?: (percent: number) => void): Promise<string> {
  return new Promise((done, reject) => {
    const id = nextId++
    waiting.set(id, { done, fail: () => reject(new Error("voice failed")), progress })
    try {
      startWorker().postMessage(build(id), transfer)
    } catch {
      waiting.delete(id)
      reject(new Error("voice failed"))
    }
  })
}

// A load with no news for this long failed: the runtime can hang instead of failing (a refused file, a browser that
// cannot start it), and the page must not stay on "Getting the voice model". Each progress report restarts the wait,
// so a slow but moving download (a phone over a relayed link) is not cut off.
export const LOAD_TIMEOUT_MS = 60_000

export interface IdleTimed<T> {
  done: Promise<T>
  // Something happened: the wait starts again.
  touch: () => void
}

export function withIdleTimeout<T>(work: Promise<T>, ms: number, onTimeout: () => void): IdleTimed<T> {
  let timer: ReturnType<typeof setTimeout> | null = null
  let settled = false
  let fail: (error: Error) => void = () => undefined
  const arm = (): void => {
    if (settled) return
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => {
      settled = true
      onTimeout()
      fail(new Error("timed out"))
    }, ms)
  }
  const done = new Promise<T>((resolve, reject) => {
    fail = reject
    arm()
    work.then(
      (value) => {
        if (settled) return
        settled = true
        if (timer !== null) clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        if (settled) return
        settled = true
        if (timer !== null) clearTimeout(timer)
        reject(error instanceof Error ? error : new Error("failed"))
      },
    )
  })
  return { done, touch: arm }
}

// Why ensureVoiceModel said no: the files are not downloaded, or they are and the model would not start here.
export function voiceModelProblem(): "download" | "load" {
  return status.phase === "failed" ? "load" : "download"
}

// Drops a worker that hung, failing what waits on it; the next use makes a new one.
function dropWorker(): void {
  worker?.terminate()
  worker = null
  for (const entry of waiting.values()) entry.fail()
  waiting.clear()
}

// A model is loaded and can write down speech now (Talk's live words skip their pass until then).
export function voiceReady(): boolean {
  return status.phase === "ready"
}

// Loads the model for these settings from Got6. False when it is not downloaded yet (the Download button does that) or could not load.
export function ensureVoiceModel(prefs: VoicePrefs): Promise<boolean> {
  if (loading !== null) return loading
  const mine = epoch
  const attempt = (async (): Promise<boolean> => {
    const model = chooseModel(prefs.model, await hasWebGpu(), onPhone())
    if (status.phase === "ready" && status.model?.id === model.id && status.model.device === model.device) return true
    if ((await fetchDownloadStatus(model.manifestId))?.phase !== "ready") return false
    if (mine !== epoch) return false
    setStatus({ phase: "loading", percent: 0, model })
    // A phone keeps the files, so the next load (after a Got6 restart or update too) does not fetch them again.
    const keep = onPhone() ? model.manifestId : null
    let touch = (): void => undefined
    const onProgress = (percent: number): void => {
      touch()
      if (mine === epoch && status.phase === "loading" && status.percent !== percent) setStatus({ phase: "loading", percent, model })
    }
    try {
      const timed = withIdleTimeout(request((id) => ({ type: "load", id, model: model.id, device: model.device, keep }), [], onProgress), LOAD_TIMEOUT_MS, dropWorker)
      touch = timed.touch
      await timed.done
      if (mine !== epoch) return false
      setStatus({ phase: "ready", percent: 100, model })
      return true
    } catch {
      if (mine === epoch) setStatus({ phase: "failed", percent: 0, model })
      return false
    }
  })()
  loading = attempt
  void attempt.finally(() => {
    loading = null
  })
  return attempt
}

// The words in 16 kHz mono audio; the audio goes to the worker in this page only.
export function transcribe(audio: Float32Array, language: string | null): Promise<string> {
  return request((id) => ({ type: "transcribe", id, audio, language }), [audio.buffer])
}

// Stops the worker and forgets the loaded model, so a turned-off voice costs nothing.
export function stopVoice(): void {
  dropWorker()
  epoch++
  loading = null
  setStatus(IDLE)
}

// Voice off and the user said yes: delete the speech model files Got6 downloaded (not the Kokoro voice for reading
// replies), the copy this browser keeps, and any older copy.
export async function removeVoiceModel(): Promise<boolean> {
  stopVoice()
  void deleteVoiceCache(typeof caches === "undefined" ? undefined : caches)
  void deleteKeptVoiceFiles(typeof caches === "undefined" ? undefined : caches)
  return (await Promise.all(VOICE_MODELS.map((model) => deleteDownload(model.id)))).every(Boolean)
}
