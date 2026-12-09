import { apiFetch } from "./apiFetch.js"

// The speech model is downloaded by the Got6 server (checked against a pinned list) and served back to this page.
export interface DownloadStatus {
  phase: "none" | "downloading" | "ready" | "failed"
  done: number
  total: number
  error: string | null
}

export const NO_DOWNLOAD: DownloadStatus = { phase: "none", done: 0, total: 0, error: null }

export function downloadNote(megabytes: number): string {
  return `Downloads a speech model (about ${megabytes} MB) from Hugging Face to your computer. Your audio never leaves your machine.`
}

export function deleteQuestion(megabytes: number): string {
  return `Also delete the voice model (${megabytes} MB)? It downloads again if you turn voice on later.`
}

export function parseStatus(value: unknown): DownloadStatus | null {
  if (typeof value !== "object" || value === null) return null
  const phase = "phase" in value ? value.phase : null
  const done = "done" in value ? value.done : null
  const total = "total" in value ? value.total : null
  if ((phase !== "none" && phase !== "downloading" && phase !== "ready" && phase !== "failed") || typeof done !== "number" || typeof total !== "number") return null
  return { phase, done, total, error: "error" in value && typeof value.error === "string" ? value.error : null }
}

export function percentOf(status: DownloadStatus): number {
  if (status.phase === "ready") return 100
  return status.total <= 0 ? 0 : Math.min(100, Math.floor((status.done / status.total) * 100))
}

export interface DownloadApi {
  start(id: string): Promise<DownloadStatus | null>
  status(id: string): Promise<DownloadStatus | null>
  wait(ms: number): Promise<void>
}

async function readStatus(response: Response): Promise<DownloadStatus | null> {
  if (!response.ok) return null
  try {
    return parseStatus(await response.json())
  } catch {
    return null
  }
}

export const serverApi: DownloadApi = {
  async start(id) {
    try {
      const response = await apiFetch(`/api/voice-model/${encodeURIComponent(id)}/download`, { method: "POST" })
      return await readStatus(response)
    } catch {
      return null
    }
  },
  async status(id) {
    try {
      return await readStatus(await apiFetch(`/api/voice-model/${encodeURIComponent(id)}`, { cache: "no-store" }))
    } catch {
      return null
    }
  },
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

export function fetchDownloadStatus(id: string, api: DownloadApi = serverApi): Promise<DownloadStatus | null> {
  return api.status(id)
}

// Starts the server download and follows it until it ends. A start the server refuses (voice off) is a failure.
export async function runDownload(id: string, onStatus: (status: DownloadStatus) => void, api: DownloadApi = serverApi, stillWanted: () => boolean = () => true): Promise<DownloadStatus> {
  let current = await api.start(id)
  while (current !== null && current.phase === "downloading" && stillWanted()) {
    onStatus(current)
    await api.wait(700)
    current = await api.status(id)
  }
  const last: DownloadStatus = current ?? { ...NO_DOWNLOAD, phase: "failed", error: "Could not reach Got6. Try again." }
  onStatus(last)
  return last
}

// Deletes one model's files, or all of them with null.
export async function deleteDownload(id: string | null): Promise<boolean> {
  try {
    const response = await apiFetch(id === null ? "/api/voice-model" : `/api/voice-model/${encodeURIComponent(id)}`, { method: "DELETE" })
    return response.ok
  } catch {
    return false
  }
}
