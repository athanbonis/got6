// Messages between the page and the voice worker. Checked on arrival; anything else is dropped.
export interface LoadRequest {
  type: "load"
  id: number
  model: string
  device: "webgpu" | "wasm"
  // The manifest id whose files this device keeps (see voiceFileCache.ts), or null to keep nothing.
  keep: string | null
}
export interface TranscribeRequest {
  type: "transcribe"
  id: number
  audio: Float32Array
  language: string | null
}
export type WorkerRequest = LoadRequest | TranscribeRequest

export type WorkerReply =
  | { type: "progress"; id: number; percent: number }
  | { type: "done"; id: number; text: string }
  | { type: "failed"; id: number }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

export function parseReply(data: unknown): WorkerReply | null {
  if (!isRecord(data) || typeof data.id !== "number") return null
  if (data.type === "progress" && typeof data.percent === "number") return { type: "progress", id: data.id, percent: data.percent }
  if (data.type === "done" && typeof data.text === "string") return { type: "done", id: data.id, text: data.text }
  if (data.type === "failed") return { type: "failed", id: data.id }
  return null
}

export function parseRequest(data: unknown): WorkerRequest | null {
  if (!isRecord(data) || typeof data.id !== "number") return null
  if (data.type === "load" && typeof data.model === "string" && (data.device === "webgpu" || data.device === "wasm") && (data.keep === null || typeof data.keep === "string")) return { type: "load", id: data.id, model: data.model, device: data.device, keep: data.keep }
  if (data.type === "transcribe" && data.audio instanceof Float32Array && (data.language === null || typeof data.language === "string")) return { type: "transcribe", id: data.id, audio: data.audio, language: data.language }
  return null
}

export interface FileProgress {
  loaded: number
  total: number
}

// One percent over all files being downloaded, 0 to 100.
export function downloadPercent(files: ReadonlyMap<string, FileProgress>): number {
  let loaded = 0
  let total = 0
  for (const file of files.values()) {
    loaded += file.loaded
    total += file.total
  }
  return total <= 0 ? 0 : Math.min(100, Math.round((loaded / total) * 100))
}
