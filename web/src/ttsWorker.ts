import { createLexicon, sentencePhonemes, type Lexicon, type LexiconData } from "../../src/shared/kokoroG2p.js"
import { STYLE_SIZE, phonemeIds, styleFor, vocabFromTokenizer, type Vocab } from "../../src/shared/kokoroTokens.js"
import { KOKORO_REPO, MISAKI_FILES, type KokoroVoice } from "../../src/shared/voiceManifest.js"
import { withVoiceWords } from "../../src/shared/voiceWords.js"
import { parseTtsRequest, type TtsReply } from "./ttsProtocol.js"

// Reads text aloud with Kokoro off the page's thread, on WebGPU, through the same transformers.js and /ort/ runtime
// files as voice input. Everything comes from Got6: the model from /voice-models/ (downloaded and checked by the
// server), the dictionaries from /voice/ (shipped in the package). Nothing is fetched from the network.
type Run = (inputs: Record<string, unknown>) => Promise<{ waveform: { data: Float32Array } }>
interface Loaded {
  run: Run
  Tensor: typeof import("@huggingface/transformers").Tensor
  lexicon: Lexicon
  vocab: Vocab
  voice: Float32Array
}
let loaded: Loaded | null = null

function reply(message: TtsReply, transfer: Transferable[] = []): void {
  postMessage(message, { transfer })
}

async function fetchOk(url: string): Promise<Response> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  return response
}

const voiceUrl = (voice: KokoroVoice): string => `/voice-models/${KOKORO_REPO}/voices/${voice}.bin`

async function load(dtype: "fp16" | "fp32", voice: KokoroVoice): Promise<void> {
  const { env, StyleTextToSpeech2Model, Tensor } = await import("@huggingface/transformers")
  env.useWasmCache = false
  env.allowRemoteModels = false
  env.allowLocalModels = true
  env.localModelPath = "/voice-models/"
  env.useBrowserCache = false
  const runtime = env.backends.onnx.wasm
  if (runtime !== undefined) runtime.wasmPaths = { mjs: "/ort/ort-wasm-simd-threaded.asyncify.mjs", wasm: "/ort/ort-wasm-simd-threaded.asyncify.wasm" }
  const [gold, silver, tokenizer, voiceBytes] = await Promise.all([
    fetchOk(MISAKI_FILES[0].url).then((response) => response.json()),
    fetchOk(MISAKI_FILES[1].url).then((response) => response.json()),
    fetchOk(`/voice-models/${KOKORO_REPO}/tokenizer.json`).then((response) => response.json()),
    fetchOk(voiceUrl(voice)).then((response) => response.arrayBuffer()),
  ])
  const model = await StyleTextToSpeech2Model.from_pretrained(KOKORO_REPO, { device: "webgpu", dtype })
  const run: Run = (inputs) => (model as unknown as Run)(inputs)
  loaded = { run, Tensor, lexicon: withVoiceWords(createLexicon(gold as LexiconData, silver as LexiconData)), vocab: vocabFromTokenizer(tokenizer), voice: new Float32Array(voiceBytes) }
}

async function speak(id: number, text: string): Promise<void> {
  if (loaded === null) throw new Error("not loaded")
  const started = performance.now()
  const ids = phonemeIds(sentencePhonemes(loaded.lexicon, text).phonemes, loaded.vocab)
  const { Tensor } = loaded
  const output = await loaded.run({
    input_ids: new Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]),
    style: new Tensor("float32", styleFor(loaded.voice, ids.length), [1, STYLE_SIZE]),
    speed: new Tensor("float32", [1], [1]),
  })
  const samples = new Float32Array(output.waveform.data)
  reply({ type: "audio", id, samples, ms: performance.now() - started }, [samples.buffer])
}

// One job at a time, in order: a sentence is made while the page plays the one before.
let queue: Promise<void> = Promise.resolve()

addEventListener("message", (event: MessageEvent<unknown>) => {
  const request = parseTtsRequest(event.data)
  if (request === null) return
  queue = queue.then(async () => {
    try {
      if (request.type === "load") {
        loaded = null
        await load(request.dtype, request.voice)
        reply({ type: "done", id: request.id })
      } else if (request.type === "voice") {
        if (loaded === null) throw new Error("not loaded")
        loaded.voice = new Float32Array(await (await fetchOk(voiceUrl(request.voice))).arrayBuffer())
        reply({ type: "done", id: request.id })
      } else await speak(request.id, request.text)
    } catch (error) {
      reply({ type: "failed", id: request.id, error: error instanceof Error ? error.message : String(error) })
    }
  })
})
