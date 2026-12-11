import type { Lexicon, LexiconValue } from "./kokoroG2p.js"

// How Got6 says tool and code words. "say" respells a word for every voice (the browser's and Kokoro);
// "phonemes" (misaki's US phoneme set) is for Kokoro only, where its dictionaries miss or spell the word out.
export interface VoiceWord {
  word: string
  say?: string
  phonemes?: string
}

export const VOICE_WORDS: readonly VoiceWord[] = [
  { word: "npm", say: "N P M" },
  { word: "pnpm", say: "P N P M" },
  { word: "npx", say: "N P X" },
  { word: "PR", say: "P R" },
  { word: "PRs", say: "P Rs" },
  { word: "CI", say: "C I" },
  { word: "kubectl", say: "cube control" },
  { word: "nginx", say: "engine X" },
  { word: "stdout", say: "standard out" },
  { word: "stderr", say: "standard error" },
  { word: "README", say: "read me" },
  { word: "Node.js", say: "Node J S" },
  { word: "git", phonemes: "ɡˈɪt" },
  { word: "GitHub", phonemes: "ɡˈɪthˌʌb" },
  { word: "gh", phonemes: "ʤˌiˈAʧ" },
  { word: "repo", phonemes: "ɹˈipO" },
  { word: "repos", phonemes: "ɹˈipOz" },
  { word: "Claude", phonemes: "klˈɔd" },
  { word: "Codex", phonemes: "kˈOdˌɛks" },
  { word: "Kubernetes", phonemes: "kˌubəɹnˈɛtiz" },
  { word: "config", phonemes: "kˈɑnfɪɡ" },
  { word: "configs", phonemes: "kˈɑnfɪɡz" },
  { word: "sudo", phonemes: "sˈudO" },
  { word: "Postgres", phonemes: "pˈOstɡɹɛs" },
  { word: "worktree", phonemes: "wˈɜɹktɹˌi" },
  { word: "worktrees", phonemes: "wˈɜɹktɹˌiz" },
  { word: "lockfile", phonemes: "lˈɑkfˌIl" },
  { word: "changelog", phonemes: "ʧˈAnʤlˌɔɡ" },
  { word: "localhost", phonemes: "lˈOkəlhˌOst" },
  { word: "dev", phonemes: "dˈɛv" },
  { word: "JSON", phonemes: "ʤˈAsᵊn" },
  { word: "YAML", phonemes: "jˈæməl" },
  { word: "WASM", phonemes: "wˈɑzəm" },
  { word: "ONNX", phonemes: "ˈɑnɪks" },
  { word: "vite", phonemes: "vˈit" },
  { word: "vitest", phonemes: "vˈitˌɛst" },
  { word: "tsx", phonemes: "tˌiˌɛsˈɛks" },
  { word: "WebGPU", phonemes: "wˈɛb ʤˌipˌijˈu" },
  { word: "Kokoro", phonemes: "kəkˈɔɹO" },
]

const escaped = (word: string): string => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const SAYS = VOICE_WORDS.filter((entry) => entry.say !== undefined)
// Whole words only, case as written: "PR" but not "pr" or "PRINT".
const SAY_PATTERN = new RegExp(`(?<![\\w.])(?:${SAYS.map((entry) => escaped(entry.word)).join("|")})(?![\\w]|\\.\\w)`, "g")

// Respells the listed words, for any voice.
export function sayVoiceWords(text: string): string {
  return text.replace(SAY_PATTERN, (word) => SAYS.find((entry) => entry.word === word)?.say ?? word)
}

const capitalized = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()

// The Kokoro dictionaries with Got6's words on top. Like misaki's own entries, "word" also answers "Word" and back.
export function withVoiceWords(lexicon: Lexicon): Lexicon {
  const golds = new Map<string, LexiconValue>(lexicon.golds)
  for (const entry of VOICE_WORDS) {
    if (entry.phonemes === undefined) continue
    golds.set(entry.word, entry.phonemes)
    if (entry.word === entry.word.toLowerCase()) golds.set(capitalized(entry.word), entry.phonemes)
    else if (entry.word === capitalized(entry.word)) golds.set(entry.word.toLowerCase(), entry.phonemes)
  }
  return { golds, silvers: lexicon.silvers }
}
