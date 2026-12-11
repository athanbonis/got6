import { createHash } from "node:crypto"
import { createReadStream, createWriteStream, statSync } from "node:fs"
import { mkdir, rename, rm } from "node:fs/promises"
import path from "node:path"
import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import { ALL_VOICE_MODELS, voiceModelBytes, type VoiceFile, type VoiceModelEntry } from "../../shared/voiceManifest.js"

// Downloads the pinned speech model files into <data>/voice-models/<repo>/<revision>/, checks each one, and says
// which verified files may be served. Everything comes from the manifest: no id, URL or path is taken from a request.

export type VoiceFetch = (url: string, init: { signal: AbortSignal }) => Promise<Response>

export interface VoiceStatus {
  id: string
  phase: "none" | "downloading" | "ready" | "failed"
  done: number
  total: number
  error?: string
}

export type StartResult = { ok: true } | { ok: false; error: "unknown" | "voice_off" }

export interface VoiceModels {
  start(id: string): Promise<StartResult>
  status(id: string): VoiceStatus
  // One model's files (not those another ready model also uses), or all when null. False for an unknown id.
  remove(id: string | null): Promise<boolean>
  // The disk path of a verified manifest file, or null. Only exact manifest entries match.
  fileFor(repo: string, filePath: string): string | null
  // Resolves when no download is running.
  idle(): Promise<void>
}

export interface VoiceModelsDeps {
  root: string
  fetch: VoiceFetch
  // Whisper downloads only while voice input is on; Kokoro only while replies are read aloud with the Kokoro voice.
  voiceOn: () => boolean
  speakOn?: () => boolean
  models?: readonly VoiceModelEntry[]
}

export function hfUrl(model: VoiceModelEntry, filePath: string): string {
  return `https://huggingface.co/${model.repo}/resolve/${model.revision}/${filePath}`
}

const SAFE_SEGMENT = /^[\w][\w.-]*$/

class CheckFailed extends Error {}

function segmentsOf(model: VoiceModelEntry, file: VoiceFile | null): string[] {
  const parts = [...model.repo.split("/"), model.revision, ...(file === null ? [] : file.path.split("/"))]
  // The manifest is fixed, but a bad entry must never reach the disk.
  if (!parts.every((part) => SAFE_SEGMENT.test(part) && part !== "..")) throw new Error("unsafe voice model path")
  return parts
}

async function hashOf(file: string): Promise<string> {
  const hash = createHash("sha256")
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest("hex")
}

function sizeOf(file: string): number | null {
  try {
    const found = statSync(file)
    return found.isFile() ? found.size : null
  } catch {
    return null
  }
}

async function* chunksOf(body: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = body.getReader()
  for (;;) {
    const next = await reader.read()
    if (next.done) return
    yield next.value
  }
}

interface Job {
  status: VoiceStatus
  controller: AbortController
  finished: Promise<void>
}

export function createVoiceModels(deps: VoiceModelsDeps): VoiceModels {
  const models = deps.models ?? ALL_VOICE_MODELS
  const allowed = (model: VoiceModelEntry): boolean => (model.use === "speak" ? deps.speakOn?.() === true : deps.voiceOn())
  const jobs = new Map<string, Job>()
  const failed = new Map<string, VoiceStatus>()
  const served = new Map<string, { file: VoiceFile; model: VoiceModelEntry }>()
  for (const model of models) for (const file of model.files) served.set(`${model.repo}/${file.path}`, { file, model })

  const pathOf = (model: VoiceModelEntry, file: VoiceFile): string => path.join(deps.root, ...segmentsOf(model, file))
  const isThere = (model: VoiceModelEntry, file: VoiceFile): boolean => sizeOf(pathOf(model, file)) === file.size

  const status = (id: string): VoiceStatus => {
    const known = models.find((candidate) => candidate.id === id)
    const total = known === undefined ? 0 : voiceModelBytes(known)
    const running = jobs.get(id)
    if (running) return { ...running.status }
    const bad = failed.get(id)
    if (bad) return { ...bad }
    if (known !== undefined && known.files.every((file) => isThere(known, file))) return { id, phase: "ready", done: total, total }
    return { id, phase: "none", done: 0, total }
  }

  async function fetchFile(model: VoiceModelEntry, file: VoiceFile, signal: AbortSignal, onBytes: (count: number) => void): Promise<void> {
    const target = pathOf(model, file)
    const partial = `${target}.part`
    await mkdir(path.dirname(target), { recursive: true })
    await rm(partial, { force: true })
    const response = await deps.fetch(hfUrl(model, file.path), { signal })
    if (!response.ok || response.body === null) throw new Error(`HTTP ${response.status}`)
    const hash = createHash("sha256")
    let bytes = 0
    const counting = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        bytes += chunk.length
        if (bytes > file.size) return done(new CheckFailed("too large"))
        hash.update(chunk)
        onBytes(chunk.length)
        done(null, chunk)
      },
    })
    try {
      await pipeline(Readable.from(chunksOf(response.body)), counting, createWriteStream(partial), { signal })
      if (bytes !== file.size || hash.digest("hex") !== file.sha256) throw new CheckFailed("checksum")
      await rename(partial, target)
    } catch (error) {
      await rm(partial, { force: true })
      throw error
    }
  }

  async function run(model: VoiceModelEntry, job: Job): Promise<void> {
    try {
      for (const file of model.files) {
        const target = pathOf(model, file)
        // A file already there counts only if it still matches; otherwise it is fetched again.
        if (sizeOf(target) === file.size && (await hashOf(target)) === file.sha256) {
          job.status.done += file.size
          continue
        }
        await rm(target, { force: true })
        await fetchFile(model, file, job.controller.signal, (count) => {
          job.status.done += count
        })
      }
    } catch (error) {
      if (!job.controller.signal.aborted) {
        const error_ = error instanceof CheckFailed ? "A downloaded file failed its check and was deleted. Try again." : "Could not download the voice model. Check your connection."
        failed.set(model.id, { ...job.status, phase: "failed", error: error_ })
      }
    } finally {
      jobs.delete(model.id)
    }
  }

  return {
    async start(id) {
      const model = models.find((candidate) => candidate.id === id)
      if (model === undefined) return { ok: false, error: "unknown" }
      if (!allowed(model)) return { ok: false, error: "voice_off" }
      if (jobs.has(id)) return { ok: true }
      failed.delete(id)
      const job: Job = { status: { id, phase: "downloading", done: 0, total: voiceModelBytes(model) }, controller: new AbortController(), finished: Promise.resolve() }
      jobs.set(id, job)
      job.finished = run(model, job)
      return { ok: true }
    },
    status,
    async remove(id) {
      const picked = id === null ? null : models.find((candidate) => candidate.id === id)
      if (picked === undefined) return false
      const running = [...jobs.entries()].filter(([key]) => id === null || key === id)
      for (const [, job] of running) job.controller.abort()
      await Promise.all(running.map(([, job]) => job.finished))
      if (picked === null) {
        failed.clear()
        await rm(deps.root, { recursive: true, force: true })
        return true
      }
      failed.delete(picked.id)
      const kept = models.filter((other) => other.id !== picked.id && status(other.id).phase === "ready")
      for (const file of picked.files) {
        const shared = kept.some((other) => other.repo === picked.repo && other.revision === picked.revision && other.files.some((candidate) => candidate.path === file.path))
        if (shared) continue
        const target = pathOf(picked, file)
        await rm(target, { force: true })
        await rm(`${target}.part`, { force: true })
      }
      return true
    },
    fileFor(repo, filePath) {
      const found = served.get(`${repo}/${filePath}`)
      if (found === undefined) return null
      const target = pathOf(found.model, found.file)
      return sizeOf(target) === found.file.size ? target : null
    },
    async idle() {
      while (jobs.size > 0) await Promise.all([...jobs.values()].map((job) => job.finished))
    },
  }
}
