// The speech models Got6 downloads for voice input, pinned to one Hugging Face commit with a checksum per file.
// Nothing outside this list is ever downloaded or served. Sizes and sha256 come from the HF tree API at that commit.
export interface VoiceFile {
  path: string
  sha256: string
  size: number
}

export interface VoiceModelEntry {
  id: string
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
    repo: "onnx-community/whisper-tiny",
    revision: TINY_REVISION,
    files: [
      ...TINY_COMMON,
      { path: "onnx/encoder_model_quantized.onnx", sha256: "2af4a414ca47aa30f61246017e5fe82b0a8d229281d1255ba666a2a7f6b84d19", size: 10124990 },
      { path: "onnx/decoder_model_merged_quantized.onnx", sha256: "25e807a962b6349356d0ea5d0dfe530b7e5bf0e2a484aeca0359d03143faddd3", size: 30719241 },
    ],
  },
]

export function voiceModelById(id: string): VoiceModelEntry | null {
  return VOICE_MODELS.find((model) => model.id === id) ?? null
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
