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

async function load(id: number, model: string, device: "webgpu" | "wasm"): Promise<void> {
  const { env, pipeline } = await import("@huggingface/transformers")
  // The runtime files and the model come from this app, never the network (see ortAssets in vite.config.ts; the
  // server downloads and checks the model, see voiceModels.ts).
  env.useWasmCache = false
  env.allowRemoteModels = false
  env.allowLocalModels = true
  env.localModelPath = "/voice-models/"
  env.useBrowserCache = false
  const runtime = env.backends.onnx.wasm
  if (runtime !== undefined) runtime.wasmPaths = { mjs: "/ort/ort-wasm-simd-threaded.asyncify.mjs", wasm: "/ort/ort-wasm-simd-threaded.asyncify.wasm" }
  const files = new Map<string, FileProgress>()
  const loaded = await pipeline("automatic-speech-recognition", model, {
    device,
    dtype: device === "webgpu" ? { encoder_model: "fp32", decoder_model_merged: "q4" } : "q8",
    progress_callback: (info: { status?: string; file?: string; loaded?: number; total?: number }) => {
      if (info.status === "progress" && info.file !== undefined && info.loaded !== undefined && info.total !== undefined) {
        files.set(info.file, { loaded: info.loaded, total: info.total })
        reply({ type: "progress", id, percent: downloadPercent(files) })
      }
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
      await load(id, request.model, request.device)
      reply({ type: "done", id, text: "" })
      return
    }
    if (transcriber === null) throw new Error("no model")
    const output = await transcriber(request.audio, request.language === null ? { task: "transcribe" } : { language: request.language, task: "transcribe" })
    reply({ type: "done", id, text: textOf(output) })
  }
  run().catch(() => reply({ type: "failed", id }))
})
