import { createLexicon, sentencePhonemes, type Lexicon, type LexiconData } from "../../../src/shared/kokoroG2p.js"
import { SAMPLE_RATE, STYLE_SIZE, phonemeIds, styleFor, vocabFromTokenizer, type Vocab } from "../../../src/shared/kokoroTokens.js"

// Dev only (#20 phase 0): Kokoro on Got6's own transformers.js, for the measurement page (web/dev/kokoro-spike.html).
// Not imported by the app. All logic is in src/shared/kokoro*.ts; this file only loads and runs the model.

export type SpikeRequest =
  | { type: "load"; base: string; repo: string; device: "webgpu" | "wasm"; dtype: "fp32" | "fp16" | "q8" | "q8f16"; voice: string }
  | { type: "speak"; text: string }

export type SpikeReply =
  | { type: "loaded"; ms: number; lexiconMs: number; modelMs: number; threads: number | null; isolated: boolean }
  | { type: "audio"; text: string; phonemes: string; unknown: string[]; ids: number; ms: number; seconds: number; samples: Float32Array }
  | { type: "failed"; error: string }

type Run = (inputs: Record<string, unknown>) => Promise<{ waveform: { data: Float32Array } }>
let state: { run: Run; Tensor: typeof import("@huggingface/transformers").Tensor; lexicon: Lexicon; vocab: Vocab; voice: Float32Array } | null = null

async function getJson(url: string): Promise<unknown> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  return response.json()
}

async function load(request: Extract<SpikeRequest, { type: "load" }>): Promise<void> {
  const started = performance.now()
  const { env, StyleTextToSpeech2Model, Tensor } = await import("@huggingface/transformers")
  env.useWasmCache = false
  env.allowRemoteModels = false
  env.allowLocalModels = true
  env.localModelPath = request.base
  env.useBrowserCache = false
  const runtime = env.backends.onnx.wasm
  if (runtime !== undefined) runtime.wasmPaths = { mjs: "/ort/ort-wasm-simd-threaded.asyncify.mjs", wasm: "/ort/ort-wasm-simd-threaded.asyncify.wasm" }
  const lexiconStarted = performance.now()
  const [gold, silver, tokenizer, voiceBytes] = await Promise.all([
    getJson(`${request.base}misaki/us_gold.json`),
    getJson(`${request.base}misaki/us_silver.json`),
    getJson(`${request.base}${request.repo}/tokenizer.json`),
    fetch(`${request.base}${request.repo}/voices/${request.voice}.bin`).then((response) => response.arrayBuffer()),
  ])
  const lexicon = createLexicon(gold as LexiconData, silver as LexiconData)
  const lexiconMs = performance.now() - lexiconStarted
  const modelStarted = performance.now()
  const model = await StyleTextToSpeech2Model.from_pretrained(
    request.repo,
    // transformers.js 4.3 has no q8f16 dtype: name the file instead (onnx/model_q8f16.onnx, fp32 inputs).
    request.dtype === "q8f16" ? { device: request.device, dtype: "fp32", model_file_name: "model_q8f16" } : { device: request.device, dtype: request.dtype },
  )
  const modelMs = performance.now() - modelStarted
  const run = ((inputs) => (model as unknown as (inputs: Record<string, unknown>) => ReturnType<Run>)(inputs)) as Run
  state = { run, Tensor, lexicon, vocab: vocabFromTokenizer(tokenizer), voice: new Float32Array(voiceBytes) }
  const threads = runtime?.numThreads
  reply({ type: "loaded", ms: performance.now() - started, lexiconMs, modelMs, threads: typeof threads === "number" ? threads : null, isolated: self.crossOriginIsolated })
}

async function speak(text: string): Promise<void> {
  if (state === null) throw new Error("not loaded")
  const started = performance.now()
  const { phonemes, unknown } = sentencePhonemes(state.lexicon, text)
  const ids = phonemeIds(phonemes, state.vocab)
  const { Tensor } = state
  const output = await state.run({
    input_ids: new Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]),
    style: new Tensor("float32", styleFor(state.voice, ids.length), [1, STYLE_SIZE]),
    speed: new Tensor("float32", [1], [1]),
  })
  const samples = output.waveform.data
  reply({ type: "audio", text, phonemes, unknown, ids: ids.length, ms: performance.now() - started, seconds: samples.length / SAMPLE_RATE, samples })
}

function reply(message: SpikeReply): void {
  postMessage(message)
}

addEventListener("message", (event: MessageEvent<SpikeRequest>) => {
  const request = event.data
  const job = request.type === "load" ? load(request) : speak(request.text)
  job.catch((error: unknown) => reply({ type: "failed", error: error instanceof Error ? error.message : String(error) }))
})
