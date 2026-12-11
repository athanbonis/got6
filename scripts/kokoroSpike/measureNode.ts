// Dev only (#20 phase 0): the same measurement in Node with onnxruntime-node (native CPU), for comparison with the
// browser. Got6's server has no ML dependency; this only says what a native runtime would give.
//   npx tsx scripts/kokoroSpike/measureNode.ts <folder> [q8|fp32|fp16]
import { readFileSync } from "node:fs"
import path from "node:path"
import { StyleTextToSpeech2Model, Tensor, env } from "@huggingface/transformers"
import { createLexicon, sentencePhonemes, type LexiconData } from "../../src/shared/kokoroG2p.js"
import { SAMPLE_RATE, STYLE_SIZE, phonemeIds, styleFor, vocabFromTokenizer } from "../../src/shared/kokoroTokens.js"
import { spokenText, splitSentences } from "../../src/shared/spokenText.js"
import { KOKORO_REPO } from "./spikeFiles.js"

const folder = path.resolve(process.argv[2] ?? ".")
const dtype = (process.argv[3] ?? "q8") as "q8" | "fp32" | "fp16"
const SAMPLE = `Sure. I started two agents on the login bug, and the first one already found the cause: the session cookie expires after 10 minutes instead of 10 hours. The fix is one line in auth.ts. Do you want me to open a pull request now, or wait for the tests?`

const read = (file: string): string => readFileSync(path.join(folder, ...file.split("/")), "utf8")
env.allowRemoteModels = false
env.localModelPath = `${folder}/`
const started = performance.now()
const lexicon = createLexicon(JSON.parse(read("misaki/us_gold.json")) as LexiconData, JSON.parse(read("misaki/us_silver.json")) as LexiconData)
const vocab = vocabFromTokenizer(JSON.parse(read(`${KOKORO_REPO}/tokenizer.json`)))
const voiceBytes = readFileSync(path.join(folder, ...KOKORO_REPO.split("/"), "voices", "af_heart.bin"))
const voice = new Float32Array(voiceBytes.buffer, voiceBytes.byteOffset, voiceBytes.byteLength / 4)
const model = (await StyleTextToSpeech2Model.from_pretrained(KOKORO_REPO, { device: "cpu", dtype })) as unknown as (inputs: Record<string, unknown>) => Promise<{ waveform: { data: Float32Array } }>
console.log(`load ${Math.round(performance.now() - started)} ms (${dtype})`)
let ms = 0
let seconds = 0
for (const [index, text] of [...splitSentences(spokenText(SAMPLE)), splitSentences(SAMPLE)[0]].entries()) {
  const at = performance.now()
  const ids = phonemeIds(sentencePhonemes(lexicon, text).phonemes, vocab)
  const { waveform } = await model({
    input_ids: new Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]),
    style: new Tensor("float32", styleFor(voice, ids.length), [1, STYLE_SIZE]),
    speed: new Tensor("float32", [1], [1]),
  })
  const took = performance.now() - at
  const length = waveform.data.length / SAMPLE_RATE
  if (index > 0) {
    ms += took
    seconds += length
  }
  console.log(`${Math.round(took)} ms for ${length.toFixed(2)} s: ${text}`)
}
console.log(`RTF ${(ms / 1000 / seconds).toFixed(2)} (warm, without the first sentence)`)
