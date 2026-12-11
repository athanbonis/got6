import { KOKORO_VOICES, type KokoroVoice } from "../../src/shared/voiceManifest.js"

// Messages between the page and the Kokoro worker (ttsWorker.ts). Checked on arrival; anything else is dropped.
export type TtsRequest =
  | { type: "load"; id: number; dtype: "fp16" | "fp32"; voice: KokoroVoice }
  | { type: "voice"; id: number; voice: KokoroVoice }
  | { type: "speak"; id: number; text: string }

export type TtsReply =
  | { type: "done"; id: number }
  // One sentence of 24 kHz mono audio, and how long it took to make.
  | { type: "audio"; id: number; samples: Float32Array; ms: number }
  | { type: "failed"; id: number; error: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

const voiceOf = (value: unknown): KokoroVoice | undefined => KOKORO_VOICES.find((voice) => voice === value)

export function parseTtsRequest(data: unknown): TtsRequest | null {
  if (!isRecord(data) || typeof data.id !== "number") return null
  const voice = voiceOf(data.voice)
  if (data.type === "load" && (data.dtype === "fp16" || data.dtype === "fp32") && voice !== undefined) return { type: "load", id: data.id, dtype: data.dtype, voice }
  if (data.type === "voice" && voice !== undefined) return { type: "voice", id: data.id, voice }
  if (data.type === "speak" && typeof data.text === "string") return { type: "speak", id: data.id, text: data.text }
  return null
}

export function parseTtsReply(data: unknown): TtsReply | null {
  if (!isRecord(data) || typeof data.id !== "number") return null
  if (data.type === "done") return { type: "done", id: data.id }
  if (data.type === "audio" && data.samples instanceof Float32Array && typeof data.ms === "number") return { type: "audio", id: data.id, samples: data.samples, ms: data.ms }
  if (data.type === "failed") return { type: "failed", id: data.id, error: typeof data.error === "string" ? data.error : "failed" }
  return null
}
