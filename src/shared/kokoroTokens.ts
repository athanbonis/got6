// Phonemes to Kokoro's input ids, and the voice style for that length. Ported from kokoro-js 1.2.1
// (src/kokoro.js, generate_from_ids), Apache-2.0, see third-party/README.md. The vocabulary is read from the
// model's own tokenizer.json, so no tokenizer object is needed.

export const STYLE_SIZE = 256
export const SAMPLE_RATE = 24_000
// Kokoro takes at most 512 ids: 510 phonemes between the two pad ids.
export const MAX_PHONEMES = 510

export type Vocab = ReadonlyMap<string, number>

export function vocabFromTokenizer(tokenizer: unknown): Vocab {
  const vocab = (tokenizer as { model?: { vocab?: unknown } } | null)?.model?.vocab
  if (typeof vocab !== "object" || vocab === null) throw new Error("tokenizer.json has no vocab")
  const entries = Object.entries(vocab).filter((entry): entry is [string, number] => typeof entry[1] === "number")
  if (!entries.some(([symbol, id]) => symbol === "$" && id === 0)) throw new Error("tokenizer.json has no pad id")
  return new Map(entries)
}

// Characters outside the vocabulary are dropped, as the tokenizer's normalizer does. Too long input is cut.
export function phonemeIds(phonemes: string, vocab: Vocab): number[] {
  const ids: number[] = []
  for (const char of phonemes) {
    const id = vocab.get(char)
    if (id !== undefined && char !== "$") ids.push(id)
    if (ids.length === MAX_PHONEMES) break
  }
  return [0, ...ids, 0]
}

// A voice file is 510 styles of 256 floats, one per input length; kokoro-js picks the row for this many phonemes.
export function styleFor(voice: Float32Array, idCount: number): Float32Array {
  const row = Math.min(Math.max(idCount - 2, 0), MAX_PHONEMES - 1)
  const style = voice.slice(row * STYLE_SIZE, row * STYLE_SIZE + STYLE_SIZE)
  if (style.length !== STYLE_SIZE) throw new Error("voice file too short")
  return style
}
