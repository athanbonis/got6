import { voiceModelById, voiceModelIdFor, voiceModelMegabytes } from "../../src/shared/voiceManifest.js"
import type { ModelPref } from "./voicePrefs.js"

// Whisper, multilingual, run in the browser. WebGPU gets base; without a GPU, tiny keeps it quick on the CPU. Phones get
// tiny either way: base can run a phone page out of memory. Larger in Settings › Voice still picks base.
export interface VoiceModel {
  id: string
  size: "large" | "small"
  device: "webgpu" | "wasm"
  // The pinned download Got6 serves for this model and device, and its size from the manifest.
  manifestId: string
  megabytes: number
}

const BASE = { id: "onnx-community/whisper-base", size: "large" } as const
const TINY = { id: "onnx-community/whisper-tiny", size: "small" } as const

export function chooseModel(pref: ModelPref, hasWebGpu: boolean, phone: boolean): VoiceModel {
  const device = hasWebGpu ? "webgpu" : "wasm"
  const base = pref === "large" || (pref === "auto" && hasWebGpu && !phone) ? BASE : TINY
  const manifestId = voiceModelIdFor(base.size, device)
  const entry = voiceModelById(manifestId)
  return { ...base, device, manifestId, megabytes: entry === null ? 0 : voiceModelMegabytes(entry) }
}

// Older versions let transformers.js keep the model in this browser cache; it is only cleaned up now.
export const VOICE_CACHE_NAME = "transformers-cache"

export async function deleteVoiceCache(storage: { delete: (name: string) => Promise<boolean> } | undefined): Promise<boolean> {
  if (storage === undefined) return false
  try {
    return await storage.delete(VOICE_CACHE_NAME)
  } catch {
    return false
  }
}
