import { voiceModelById } from "../../src/shared/voiceManifest.js"
import { keepFiles, keptVoiceFiles } from "./voiceFileCache.js"
import { downloadPercent, parseRequest, type FileProgress, type WorkerReply } from "./voiceProtocol.js"

// Runs Whisper off the page's thread. transformers.js is loaded here, only when voice is first used.
type Transcriber = (audio: Float32Array, options: { language?: string; task: string }) => Promise<unknown>
let transcriber: Transcriber | null = null

function reply(message: WorkerReply): void {
  postMessage(message)
}

function textOf(output: unknown): string {
  const first: unknown = Array.isArray(output) ? output[0] : output
  return typeof first === "object" && first !== null && "text" in first && typeof first.text === "string" ? first.text : ""
}

const RUNTIME_WASM = "/ort/ort-wasm-simd-threaded.asyncify.wasm"

// The runtime's wasm, read here so its download counts in the progress (and keeps the page's load timer going).
async function fetchRuntime(onProgress: (file: FileProgress) => void): Promise<ArrayBuffer> {
  const response = await fetch(RUNTIME_WASM)
  if (!response.ok || response.body === null) throw new Error("runtime")
  const total = Number(response.headers.get("content-length")) || 0
  const parts: Uint8Array[] = []
  let loaded = 0
  const reader = response.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    loaded += value.length
    onProgress({ loaded, total: Math.max(total, loaded) })
  }
  const bytes = new Uint8Array(loaded)
  let at = 0
  for (const part of parts) {
    bytes.set(part, at)
    at += part.length
  }
  return bytes.buffer
}

async function load(id: number, model: string, device: "webgpu" | "wasm", keep: string | null): Promise<void> {
  const { env, pipeline } = await import("@huggingface/transformers")
  // The runtime files and the model come from this app, never the network (see ortAssets in vite.config.ts; the
  // server downloads and checks the model, see voiceModels.ts).
  env.useWasmCache = false
  env.allowRemoteModels = false
  env.allowLocalModels = true
  env.localModelPath = "/voice-models/"
  env.useBrowserCache = false
  const files = new Map<string, FileProgress>()
  // One message per whole percent, and one at least every few seconds so the page's wait keeps going.
  let last = { percent: -1, at: 0 }
  const progress = (file: string, at: FileProgress): void => {
    files.set(file, at)
    const percent = downloadPercent(files)
    const now = Date.now()
    if (percent === last.percent && now - last.at < 5000) return
    last = { percent, at: now }
    reply({ type: "progress", id, percent })
  }
  // On a phone the files are kept in this browser under their pinned revision (see voiceFileCache.ts), fetched once.
  const entry = keep === null ? null : voiceModelById(keep)
  const kept = entry === null ? null : keptVoiceFiles(typeof caches === "undefined" ? undefined : caches, entry.revision, self.location.origin)
  env.useCustomCache = kept !== null
  env.customCache = kept
  if (entry !== null) for (const file of entry.files) files.set(file.path, { loaded: 0, total: file.size })
  const runtime = env.backends.onnx.wasm
  if (runtime !== undefined) {
    runtime.wasmPaths = { mjs: "/ort/ort-wasm-simd-threaded.asyncify.mjs", wasm: RUNTIME_WASM }
    if (device === "wasm") runtime.wasmBinary = await fetchRuntime((at) => progress("runtime", at))
  }
  if (entry !== null && kept !== null) await keepFiles(entry.files, (path) => `/voice-models/${entry.repo}/${path}`, kept, (url) => fetch(url), (path, loaded, total) => progress(path, { loaded, total }))
  const loaded = await pipeline("automatic-speech-recognition", model, {
    device,
    dtype: device === "webgpu" ? { encoder_model: "fp32", decoder_model_merged: "q4" } : "q8",
    progress_callback: (info: { status?: string; file?: string; loaded?: number; total?: number }) => {
      if (info.status === "progress" && info.file !== undefined && info.loaded !== undefined && info.total !== undefined) progress(info.file, { loaded: info.loaded, total: info.total })
    },
  })
  transcriber = (audio, options) => loaded(audio, options)
}

addEventListener("message", (event: MessageEvent<unknown>) => {
  const request = parseRequest(event.data)
  if (request === null) return
  const { id } = request
  const run = async (): Promise<void> => {
    if (request.type === "load") {
      transcriber = null
      await load(id, request.model, request.device, request.keep)
      reply({ type: "done", id, text: "" })
      return
    }
    if (transcriber === null) throw new Error("no model")
    const output = await transcriber(request.audio, request.language === null ? { task: "transcribe" } : { language: request.language, task: "transcribe" })
    reply({ type: "done", id, text: textOf(output) })
  }
  run().catch(() => reply({ type: "failed", id }))
})
