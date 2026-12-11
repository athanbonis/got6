import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { expect, test } from "vitest"
import { createLexicon, sentencePhonemes, type LexiconData } from "../../src/shared/kokoroG2p.js"
import { MISAKI_FILES } from "../../src/shared/voiceManifest.js"
import { VOICE_WORDS, sayVoiceWords, withVoiceWords } from "../../src/shared/voiceWords.js"

const shipped = (url: string): Buffer => readFileSync(fileURLToPath(new URL(`../../web/public${url}`, import.meta.url)))
const [gold, silver] = MISAKI_FILES.map((file) => JSON.parse(shipped(file.url).toString("utf8")) as LexiconData)
const lexicon = withVoiceWords(createLexicon(gold, silver))

test("the shipped dictionaries are the pinned, compacted misaki files", () => {
  for (const file of MISAKI_FILES) {
    const body = shipped(file.url)
    expect(body.length).toBe(file.size)
    expect(createHash("sha256").update(body).digest("hex")).toBe(file.sha256)
    expect(body.includes(0x0a)).toBe(false)
  }
  expect(gold.hello).toBe("həlˈO")
})

test("the owner's tool words are read as words, not spelled out", () => {
  for (const word of ["git", "npm", "pnpm", "PR", "CI", "Claude Code", "Codex", "repo", "Kubernetes", "kubectl", "worktree", "config", "JSON"]) {
    expect(sentencePhonemes(lexicon, sayVoiceWords(word)).unknown, word).toEqual([])
  }
  expect(sentencePhonemes(lexicon, "Kubernetes").phonemes).toBe("kˌubəɹnˈɛtiz")
  expect(sentencePhonemes(lexicon, "kubernetes").phonemes).toBe("kˌubəɹnˈɛtiz")
  expect(sentencePhonemes(lexicon, "Open the repo").phonemes).toContain("ɹˈipO")
})

test("every phoneme in the word list is one misaki uses", () => {
  const known = new Set<string>([" "])
  for (const value of Object.values(gold)) for (const char of typeof value === "string" ? value : Object.values(value).join("")) known.add(char)
  for (const entry of VOICE_WORDS) {
    if (entry.phonemes === undefined) continue
    for (const char of entry.phonemes) expect(known.has(char), `${entry.word}: ${char}`).toBe(true)
  }
  for (const entry of VOICE_WORDS) expect(entry.say !== undefined || entry.phonemes !== undefined, entry.word).toBe(true)
})

test("sayVoiceWords respells whole words only, case as written", () => {
  expect(sayVoiceWords("Run pnpm test, then open a PR.")).toBe("Run P N P M test, then open a P R.")
  expect(sayVoiceWords("CI is green on Node.js 22.")).toBe("C I is green on Node J S 22.")
  expect(sayVoiceWords("Print the PRINT pr npmrc")).toBe("Print the PRINT pr npmrc")
  expect(sayVoiceWords("kubectl get pods")).toBe("cube control get pods")
})
