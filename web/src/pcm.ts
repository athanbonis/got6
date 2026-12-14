// Raw mic samples for Talk's live transcript: joined and brought down to the 16 kHz Whisper reads. Pure.

export const WHISPER_RATE = 16_000

export function joinChunks(chunks: readonly Float32Array[]): Float32Array {
  let length = 0
  for (const chunk of chunks) length += chunk.length
  const out = new Float32Array(length)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}

// Averages each output sample's span of input samples (a simple low-pass, enough for speech).
export function downsample(input: Float32Array, fromRate: number, toRate: number = WHISPER_RATE): Float32Array {
  if (fromRate <= toRate) return input.slice()
  const ratio = fromRate / toRate
  const out = new Float32Array(Math.floor(input.length / ratio))
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio)
    const end = Math.min(input.length, Math.floor((i + 1) * ratio))
    let sum = 0
    for (let j = start; j < end; j++) sum += input[j]
    out[i] = end > start ? sum / (end - start) : 0
  }
  return out
}
