import { SAMPLE_RATE } from "../../../src/shared/kokoroTokens.js"
import { spokenText, splitSentences } from "../../../src/shared/spokenText.js"
import type { SpikeReply, SpikeRequest } from "./kokoroSpikeWorker.js"

// Dev only (#20 phase 0): measures Kokoro load time, time to first audio and real-time factor per device and dtype.
// Served by scripts/kokoroSpike/serve.ts at /dev/kokoro-spike.html; scripts/kokoroSpike/measure.ts drives it headless.

const BASE = "/kokoro-spike/"
const REPO = "onnx-community/Kokoro-82M-v1.0-ONNX"
const SAMPLE = `Sure. I started two agents on the login bug, and the first one already found the cause: the session cookie expires after 10 minutes instead of 10 hours. The fix is one line in auth.ts. Do you want me to open a pull request now, or wait for the tests?`

interface Sentence {
  text: string
  phonemes: string
  unknown: string[]
  ids: number
  ms: number
  seconds: number
}

export interface RunResult {
  run: string
  error?: string
  loadMs?: number
  modelMs?: number
  lexiconMs?: number
  threads?: number | null
  isolated?: boolean
  firstAudioColdMs?: number
  firstAudioWarmMs?: number
  rtfWarm?: number
  rtfAll?: number
  audioSeconds?: number
  sentences?: Sentence[]
}

const element = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T
const out = element<HTMLPreElement>("out")
const params = new URLSearchParams(location.search)
element<HTMLTextAreaElement>("text").value = params.get("text") ?? SAMPLE
if (params.has("runs")) element<HTMLInputElement>("runs").value = params.get("runs") ?? ""

function log(line: string): void {
  out.textContent += `${line}\n`
}

let audio: AudioContext | null = null
function play(samples: Float32Array): void {
  audio ??= new AudioContext({ sampleRate: SAMPLE_RATE })
  const buffer = audio.createBuffer(1, samples.length, SAMPLE_RATE)
  buffer.copyToChannel(new Float32Array(samples), 0)
  const source = audio.createBufferSource()
  source.buffer = buffer
  source.connect(audio.destination)
  source.start()
}

function ask(worker: Worker, request: SpikeRequest): Promise<SpikeReply> {
  return new Promise((resolve) => {
    worker.addEventListener("message", (event: MessageEvent<SpikeReply>) => resolve(event.data), { once: true })
    worker.addEventListener("error", (event) => resolve({ type: "failed", error: event.message || "worker error" }), { once: true })
    worker.postMessage(request)
  })
}

async function measure(run: string, sentences: string[], voice: string, playAudio: boolean): Promise<RunResult> {
  const [device, dtype] = run.split(":") as ["webgpu" | "wasm", "fp32" | "fp16" | "q8" | "q8f16"]
  const worker = new Worker(new URL("./kokoroSpikeWorker.ts", import.meta.url), { type: "module" })
  try {
    const loaded = await ask(worker, { type: "load", base: BASE, repo: REPO, device, dtype, voice })
    if (loaded.type !== "loaded") return { run, error: loaded.type === "failed" ? loaded.error : "unexpected reply" }
    const result: RunResult = { run, loadMs: loaded.ms, modelMs: loaded.modelMs, lexiconMs: loaded.lexiconMs, threads: loaded.threads, isolated: loaded.isolated, sentences: [] }
    log(`${run}: loaded in ${Math.round(loaded.ms)} ms (model ${Math.round(loaded.modelMs)} ms, dictionaries ${Math.round(loaded.lexiconMs)} ms), threads ${loaded.threads ?? "?"}`)
    for (const text of sentences) {
      const spoken = await ask(worker, { type: "speak", text })
      if (spoken.type !== "audio") return { ...result, error: spoken.type === "failed" ? spoken.error : "unexpected reply" }
      const { samples, type: _type, ...rest } = spoken
      result.sentences?.push(rest)
      log(`  ${Math.round(spoken.ms)} ms for ${spoken.seconds.toFixed(2)} s: ${text}`)
      if (playAudio) play(samples)
    }
    const again = await ask(worker, { type: "speak", text: sentences[0] })
    const all = result.sentences ?? []
    const warm = all.slice(1)
    const sum = (list: Sentence[], key: "ms" | "seconds"): number => list.reduce((total, sentence) => total + sentence[key], 0)
    result.firstAudioColdMs = all[0]?.ms
    result.firstAudioWarmMs = again.type === "audio" ? again.ms : undefined
    result.audioSeconds = sum(all, "seconds")
    result.rtfAll = sum(all, "ms") / 1000 / sum(all, "seconds")
    result.rtfWarm = warm.length > 0 ? sum(warm, "ms") / 1000 / sum(warm, "seconds") : undefined
    log(`  first audio: ${Math.round(result.firstAudioColdMs ?? 0)} ms cold, ${Math.round(result.firstAudioWarmMs ?? 0)} ms warm; RTF ${result.rtfWarm?.toFixed(2)} warm, ${result.rtfAll.toFixed(2)} all`)
    return result
  } finally {
    worker.terminate()
  }
}

async function gpuInfo(): Promise<Record<string, unknown>> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string>; info?: Record<string, string> } | null> } }).gpu
  if (gpu === undefined) return { webgpu: false }
  const adapter = await gpu.requestAdapter()
  if (adapter === null) return { webgpu: false, reason: "no adapter" }
  return { webgpu: true, shaderF16: adapter.features.has("shader-f16"), vendor: adapter.info?.vendor, architecture: adapter.info?.architecture, description: adapter.info?.description }
}

async function start(): Promise<void> {
  out.textContent = ""
  const sentences = splitSentences(spokenText(element<HTMLTextAreaElement>("text").value))
  const voice = element<HTMLInputElement>("voice").value.trim()
  const runs = element<HTMLInputElement>("runs").value.split(",").map((run) => run.trim()).filter((run) => run.length > 0)
  const gpu = await gpuInfo()
  log(`${navigator.userAgent}\ncores ${navigator.hardwareConcurrency}, isolated ${self.crossOriginIsolated}, gpu ${JSON.stringify(gpu)}`)
  const results: RunResult[] = []
  for (const run of runs) {
    const result = await measure(run, sentences, voice, element<HTMLInputElement>("play").checked).catch((error: unknown) => ({ run, error: String(error) }))
    if (result.error !== undefined) log(`${run}: failed: ${result.error}`)
    results.push(result)
  }
  const report = { userAgent: navigator.userAgent, cores: navigator.hardwareConcurrency, isolated: self.crossOriginIsolated, gpu, results }
  ;(window as unknown as { spikeReport: unknown }).spikeReport = report
  document.title = "done"
}

element<HTMLButtonElement>("start").addEventListener("click", () => void start())
if (params.get("auto") === "1") void start()
