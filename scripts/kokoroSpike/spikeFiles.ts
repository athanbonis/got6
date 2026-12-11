// Voice mode phase 0 (#20): the files the Kokoro spike uses, pinned with size and sha256 like voiceManifest.ts.
// Dev only. They are downloaded into a folder outside the repo and never committed or shipped.

export interface SpikeFile {
  // Where it goes in the spike folder, and the path the spike page asks for.
  path: string
  url: string
  sha256: string
  size: number
}

export const KOKORO_REPO = "onnx-community/Kokoro-82M-v1.0-ONNX"
export const KOKORO_REVISION = "1939ad2a8e416c0acfeecc08a694d14ef25f2231"
export const MISAKI_COMMIT = "fba1236595f2d2bf21d414ba6e57d25256afada3"

const hf = (path: string): string => `https://huggingface.co/${KOKORO_REPO}/resolve/${KOKORO_REVISION}/${path}`
const misaki = (name: string): string => `https://raw.githubusercontent.com/hexgrad/misaki/${MISAKI_COMMIT}/misaki/data/${name}`

const model = (path: string, sha256: string, size: number): SpikeFile => ({ path: `${KOKORO_REPO}/${path}`, url: hf(path), sha256, size })

export const SPIKE_FILES: readonly SpikeFile[] = [
  model("config.json", "df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f", 44),
  model("tokenizer.json", "77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34", 3497),
  model("tokenizer_config.json", "be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20", 113),
  // fp32 and fp16 for WebGPU, q8 ("quantized") and q8f16 for WASM.
  model("onnx/model.onnx", "8fbea51ea711f2af382e88c833d9e288c6dc82ce5e98421ea61c058ce21a34cb", 325532232),
  model("onnx/model_fp16.onnx", "ba4527a874b42b21e35f468c10d326fdff3c7fc8cac1f85e9eb6c0dfc35c334a", 163234740),
  model("onnx/model_quantized.onnx", "fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478", 92361116),
  model("onnx/model_q8f16.onnx", "04c658aec1b6008857c2ad10f8c589d4180d0ec427e7e6118ceb487e215c3cd0", 86033585),
  model("voices/af_heart.bin", "d583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b", 522240),
  model("voices/am_michael.bin", "1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1", 522240),
  { path: "misaki/us_gold.json", url: misaki("us_gold.json"), sha256: "dc414872a49a28ae6c141463d502fd945f3b2fde040484fdc47d00cc4612686f", size: 3000469 },
  { path: "misaki/us_silver.json", url: misaki("us_silver.json"), sha256: "de8f67be911bb6c659187b4a65fd966b6a30e56350e0f790d763210b053ac475", size: 3099517 },
]

// Only these paths are served by the spike server: an exact match, never a path from the request.
export function spikeFileFor(requestPath: string): SpikeFile | null {
  return SPIKE_FILES.find((file) => file.path === requestPath) ?? null
}
