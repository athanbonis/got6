// The speech models Got6 downloads (Whisper for voice input, Kokoro for reading replies aloud), pinned to one Hugging Face commit with a checksum per file.
// Nothing outside this list is ever downloaded or served. Sizes and sha256 come from the HF tree API at that commit.
export interface VoiceFile {
  path: string
  sha256: string
  size: number
}

export interface VoiceModelEntry {
  id: string
  // listen: Whisper, needs voice input on. speak: Kokoro, needs "Speak the lead's replies" with the Kokoro voice.
  use: "listen" | "speak"
  repo: string
  revision: string
  files: readonly VoiceFile[]
}

const BASE_REVISION = "27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c"
const TINY_REVISION = "ff4177021cc41f7db950912b73ea4fdf7d01d8e7"

const BASE_COMMON: readonly VoiceFile[] = [
  { path: "config.json", sha256: "f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b", size: 2243 },
  { path: "generation_config.json", sha256: "61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0", size: 3832 },
  { path: "preprocessor_config.json", sha256: "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d", size: 339 },
  { path: "tokenizer.json", sha256: "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566", size: 2480466 },
  { path: "tokenizer_config.json", sha256: "2e036e4dbacfdeb7242c7d4ec4149f4a16e86026048f94d1637e3a8ee9c6a573", size: 282682 },
]

const TINY_COMMON: readonly VoiceFile[] = [
  { path: "config.json", sha256: "46aeea0a406afbeb563fc8e59ca10609203df4299af6a83f73752fef369efd2d", size: 2243 },
  { path: "generation_config.json", sha256: "f5c67e5a4f7102f8cb4d058bc95da276bbc19eeec997267c3bb0f25ef68facd1", size: 3772 },
  { path: "preprocessor_config.json", sha256: "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d", size: 339 },
  { path: "tokenizer.json", sha256: "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566", size: 2480466 },
  { path: "tokenizer_config.json", sha256: "2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce", size: 282683 },
]

// WebGPU runs an fp32 encoder and a q4 decoder; the CPU runs q8 for both (see voiceWorker.ts).
export const VOICE_MODELS: readonly VoiceModelEntry[] = [
  {
    id: "base-webgpu",
    use: "listen",
    repo: "onnx-community/whisper-base",
    revision: BASE_REVISION,
    files: [
      ...BASE_COMMON,
      { path: "onnx/encoder_model.onnx", sha256: "a9f3b752833b49e880dec91ee5b6d936112be7c3ea07c221024ba493439f46fe", size: 82468078 },
      { path: "onnx/decoder_model_merged_q4.onnx", sha256: "09f83b71ceedc97dab1d90b914715dc532a646a147abda11d83c64867b7c319c", size: 123602419 },
    ],
  },
  {
    id: "base-wasm",
    use: "listen",
    repo: "onnx-community/whisper-base",
    revision: BASE_REVISION,
    files: [
      ...BASE_COMMON,
      { path: "onnx/encoder_model_quantized.onnx", sha256: "5862993336bf33acd23736071aae2b32261d3b1b2f37780194460d4ef974dd46", size: 23201314 },
      { path: "onnx/decoder_model_merged_quantized.onnx", sha256: "fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b", size: 53693315 },
    ],
  },
  {
    id: "tiny-webgpu",
    use: "listen",
    repo: "onnx-community/whisper-tiny",
    revision: TINY_REVISION,
    files: [
      ...TINY_COMMON,
      { path: "onnx/encoder_model.onnx", sha256: "6642befb640f950d4a8cbbd17834d59e7e75f575b81ccf213e06b050623ab1dd", size: 32904992 },
      { path: "onnx/decoder_model_merged_q4.onnx", sha256: "a7573efde84f7d018d59e50e7f860c03e26623d68e23eb6037b76135367e72eb", size: 86713702 },
    ],
  },
  {
    id: "tiny-wasm",
    use: "listen",
    repo: "onnx-community/whisper-tiny",
    revision: TINY_REVISION,
    files: [
      ...TINY_COMMON,
      { path: "onnx/encoder_model_quantized.onnx", sha256: "2af4a414ca47aa30f61246017e5fe82b0a8d229281d1255ba666a2a7f6b84d19", size: 10124990 },
      { path: "onnx/decoder_model_merged_quantized.onnx", sha256: "25e807a962b6349356d0ea5d0dfe530b7e5bf0e2a484aeca0359d03143faddd3", size: 30719241 },
    ],
  },
]

// Kokoro-82M v1.0 (Apache-2.0), English. WebGPU only: fp16 when the GPU has shader-f16, else fp32 (see
// docs/voice-mode-plan.md, Phase 0 results). WASM was too slow, and q8f16 is broken on WebGPU, so neither is here.
export const KOKORO_REPO = "onnx-community/Kokoro-82M-v1.0-ONNX"
const KOKORO_REVISION = "1939ad2a8e416c0acfeecc08a694d14ef25f2231"
export const KOKORO_VOICES = ["af_heart", "am_michael"] as const
export type KokoroVoice = (typeof KOKORO_VOICES)[number]

const KOKORO_COMMON: readonly VoiceFile[] = [
  { path: "config.json", sha256: "df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f", size: 44 },
  { path: "tokenizer.json", sha256: "77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34", size: 3497 },
  { path: "tokenizer_config.json", sha256: "be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20", size: 113 },
  { path: "voices/af_heart.bin", sha256: "d583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b", size: 522240 },
  { path: "voices/am_michael.bin", sha256: "1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1", size: 522240 },
]

export const KOKORO_MODELS: readonly VoiceModelEntry[] = [
  {
    id: "kokoro-fp16",
    use: "speak",
    repo: KOKORO_REPO,
    revision: KOKORO_REVISION,
    files: [...KOKORO_COMMON, { path: "onnx/model_fp16.onnx", sha256: "ba4527a874b42b21e35f468c10d326fdff3c7fc8cac1f85e9eb6c0dfc35c334a", size: 163234740 }],
  },
  {
    id: "kokoro-fp32",
    use: "speak",
    repo: KOKORO_REPO,
    revision: KOKORO_REVISION,
    files: [...KOKORO_COMMON, { path: "onnx/model.onnx", sha256: "8fbea51ea711f2af382e88c833d9e288c6dc82ce5e98421ea61c058ce21a34cb", size: 325532232 }],
  },
]

export const ALL_VOICE_MODELS: readonly VoiceModelEntry[] = [...VOICE_MODELS, ...KOKORO_MODELS]

// misaki's US dictionaries for Kokoro's English phonemes: shipped in the package (web/public/voice/, compacted by
// scripts/misakiData.ts, Apache-2.0), never downloaded. The page fetches them from Got6 only when Kokoro loads.
export const MISAKI_FILES = [
  { url: "/voice/us_gold.json", sha256: "acce8d48062d5d9ddbb95abf1e9a5fe3a61716c70f9cbcb514cd48d406a5388d", size: 2627718 },
  { url: "/voice/us_silver.json", sha256: "7f90a125388084b9081108f0ca0dc64c8f448b849a8397b31ed752753663bbf8", size: 2726072 },
] as const

export function kokoroModelIdFor(dtype: "fp16" | "fp32"): string {
  return `kokoro-${dtype}`
}

export function voiceModelById(id: string): VoiceModelEntry | null {
  return ALL_VOICE_MODELS.find((model) => model.id === id) ?? null
}

export function voiceModelBytes(model: VoiceModelEntry): number {
  return model.files.reduce((sum, file) => sum + file.size, 0)
}

export function voiceModelMegabytes(model: VoiceModelEntry): number {
  return Math.round(voiceModelBytes(model) / 1_000_000)
}

// The id the page asks for: model size and device, as chooseModel picks them.
export function voiceModelIdFor(size: "large" | "small", device: "webgpu" | "wasm"): string {
  return `${size === "large" ? "base" : "tiny"}-${device}`
}
