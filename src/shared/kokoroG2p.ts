import { normalizeText, numberWords, ordinalWords } from "./kokoroText.js"

// English words to Kokoro phonemes from misaki's US dictionaries (us_gold.json, us_silver.json), Apache-2.0, see
// third-party/README.md. A port of the lexicon part of misaki/en.py (Lexicon, apply_stress, the -s/-ed/-ing
// stems and the special cases) without spaCy's part-of-speech tags and without a fallback network: a word that
// is not in the dictionaries is spelled out letter by letter, or dropped if it has other characters.

export type LexiconValue = string | { readonly [tag: string]: string | null }
export type LexiconData = Readonly<Record<string, LexiconValue>>

export interface Lexicon {
  golds: ReadonlyMap<string, LexiconValue>
  silvers: ReadonlyMap<string, LexiconValue>
}

const PRIMARY = "ˈ"
const SECONDARY = "ˌ"
const STRESSES = PRIMARY + SECONDARY
const VOWELS = new Set("AIOQWYaiuæɑɒɔəɛɜɪʊʌᵻ")
const CONSONANTS = new Set("bdfhjklmnpstvwzðŋɡɹɾʃʒʤʧθ")
const US_TAUS = new Set("AIOWYiuæɑəɛɪɹʊʌ")
const PUNCTS = new Set(';:,.!?—…"“”()')
const NON_QUOTE_PUNCTS = new Set(";:,.!?—…")
const SYMBOLS: Readonly<Record<string, string>> = { "%": "percent", "&": "and", "+": "plus", "@": "at" }
const LETTERS = /^[A-Za-z]+$/
const LEXICON_CHARS = /^[A-Za-z'-]+$/

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
}

// misaki's grow_dictionary: "word" also answers "Word", and "Word" also answers "word".
function grow(data: LexiconData): Map<string, LexiconValue> {
  const grown = new Map<string, LexiconValue>()
  for (const [key, value] of Object.entries(data)) {
    if (key.length < 2) continue
    if (key === key.toLowerCase()) {
      if (key !== capitalize(key)) grown.set(capitalize(key), value)
    } else if (key === capitalize(key)) grown.set(key.toLowerCase(), value)
  }
  for (const [key, value] of Object.entries(data)) grown.set(key, value)
  return grown
}

export function createLexicon(gold: LexiconData, silver: LexiconData): Lexicon {
  return { golds: grow(gold), silvers: grow(silver) }
}

function restress(phonemes: string): string {
  const placed: [number, string][] = [...phonemes].map((char, index) => [index, char])
  for (let index = 0; index < placed.length; index++) {
    if (!STRESSES.includes(placed[index][1])) continue
    const vowel = placed.findIndex(([, char], at) => at >= index && VOWELS.has(char))
    if (vowel >= 0) placed[index][0] = vowel - 0.5
  }
  return placed
    .sort((a, b) => a[0] - b[0])
    .map(([, char]) => char)
    .join("")
}

const hasVowel = (phonemes: string): boolean => [...phonemes].some((char) => VOWELS.has(char))
const hasStress = (phonemes: string): boolean => phonemes.includes(PRIMARY) || phonemes.includes(SECONDARY)

export function applyStress(phonemes: string, stress: number | null): string {
  if (stress === null) return phonemes
  if (stress < -1) return phonemes.replaceAll(PRIMARY, "").replaceAll(SECONDARY, "")
  if (stress === -1 || ((stress === 0 || stress === -0.5) && phonemes.includes(PRIMARY))) return phonemes.replaceAll(SECONDARY, "").replaceAll(PRIMARY, SECONDARY)
  if ((stress === 0 || stress === 0.5 || stress === 1) && !hasStress(phonemes)) return hasVowel(phonemes) ? restress(SECONDARY + phonemes) : phonemes
  if (stress >= 1 && !phonemes.includes(PRIMARY) && phonemes.includes(SECONDARY)) return phonemes.replaceAll(SECONDARY, PRIMARY)
  if (stress > 1 && !hasStress(phonemes)) return hasVowel(phonemes) ? restress(PRIMARY + phonemes) : phonemes
  return phonemes
}

// What comes next matters for "the" (ði/ðə), "to" (tʊ/tə) and words with a sentence-end form. null: a pause.
interface Context {
  futureVowel: boolean | null
  // The next word is "to": "used to" (jˈust) is not "used" (jˈuzd).
  futureTo: boolean
}

type Found = string | null

function spelled(lexicon: Lexicon, word: string): Found {
  const parts: string[] = []
  for (const char of word) {
    if (!/[A-Za-z]/.test(char)) continue
    const letter = lexicon.golds.get(char.toUpperCase())
    if (typeof letter !== "string") return null
    parts.push(letter)
  }
  if (parts.length === 0) return null
  const stressed = applyStress(parts.join(""), 0)
  const last = stressed.lastIndexOf(SECONDARY)
  return last < 0 ? stressed : stressed.slice(0, last) + PRIMARY + stressed.slice(last + 1)
}

function isKnown(lexicon: Lexicon, word: string): boolean {
  if (lexicon.golds.has(word) || word in SYMBOLS || lexicon.silvers.has(word)) return true
  if (!LETTERS.test(word)) return false
  if (word.length === 1) return true
  if (word === word.toUpperCase() && lexicon.golds.has(word.toLowerCase())) return true
  return word.slice(1) === word.slice(1).toUpperCase()
}

function lookup(lexicon: Lexicon, word: string, stress: number | null, ctx: Context | null): Found {
  if (word === word.toUpperCase() && !lexicon.golds.has(word)) word = word.toLowerCase()
  const value: LexiconValue | undefined = lexicon.golds.get(word) ?? lexicon.silvers.get(word)
  let phonemes: string | null = null
  if (typeof value === "string") phonemes = value
  else if (value !== undefined) {
    // No part-of-speech tags here: the sentence-end form when nothing follows, else the default.
    const atEnd = ctx !== null && ctx.futureVowel === null && "None" in value
    phonemes = (atEnd ? value.None : value.DEFAULT) ?? null
  }
  if (phonemes === null) return spelled(lexicon, word)
  return applyStress(phonemes, stress)
}

function withS(stem: Found): Found {
  if (!stem) return null
  const last = stem.at(-1) ?? ""
  if ("ptkfθ".includes(last)) return `${stem}s`
  if ("szʃʒʧʤ".includes(last)) return `${stem}ᵻz`
  return `${stem}z`
}

function stemS(lexicon: Lexicon, word: string, stress: number | null, ctx: Context): Found {
  if (word.length < 3 || !word.endsWith("s")) return null
  let stem: string
  if (!word.endsWith("ss") && isKnown(lexicon, word.slice(0, -1))) stem = word.slice(0, -1)
  else if ((word.endsWith("'s") || (word.length > 4 && word.endsWith("es") && !word.endsWith("ies"))) && isKnown(lexicon, word.slice(0, -2))) stem = word.slice(0, -2)
  else if (word.length > 4 && word.endsWith("ies") && isKnown(lexicon, `${word.slice(0, -3)}y`)) stem = `${word.slice(0, -3)}y`
  else return null
  return withS(lookup(lexicon, stem, stress, ctx))
}

function withEd(stem: Found): Found {
  if (!stem) return null
  const last = stem.at(-1) ?? ""
  if ("pkfθʃsʧ".includes(last)) return `${stem}t`
  if (last === "d") return `${stem}ᵻd`
  if (last !== "t") return `${stem}d`
  if (stem.length < 2) return `${stem}ɪd`
  if (US_TAUS.has(stem.at(-2) ?? "")) return `${stem.slice(0, -1)}ɾᵻd`
  return `${stem}ᵻd`
}

function stemEd(lexicon: Lexicon, word: string, stress: number | null, ctx: Context): Found {
  if (word.length < 4 || !word.endsWith("d")) return null
  let stem: string
  if (!word.endsWith("dd") && isKnown(lexicon, word.slice(0, -1))) stem = word.slice(0, -1)
  else if (word.length > 4 && word.endsWith("ed") && !word.endsWith("eed") && isKnown(lexicon, word.slice(0, -2))) stem = word.slice(0, -2)
  else return null
  return withEd(lookup(lexicon, stem, stress, ctx))
}

function withIng(stem: Found): Found {
  if (!stem) return null
  if (stem.length > 1 && stem.at(-1) === "t" && US_TAUS.has(stem.at(-2) ?? "")) return `${stem.slice(0, -1)}ɾɪŋ`
  return `${stem}ɪŋ`
}

function stemIng(lexicon: Lexicon, word: string, stress: number | null, ctx: Context): Found {
  if (word.length < 5 || !word.endsWith("ing")) return null
  let stem: string
  if (word.length > 5 && isKnown(lexicon, word.slice(0, -3))) stem = word.slice(0, -3)
  else if (isKnown(lexicon, `${word.slice(0, -3)}e`)) stem = `${word.slice(0, -3)}e`
  else if (word.length > 5 && /([bcdgklmnprstvxz])\1ing$|cking$/.test(word) && isKnown(lexicon, word.slice(0, -4))) stem = word.slice(0, -4)
  else return null
  return withIng(lookup(lexicon, stem, stress, ctx))
}

function specialCase(lexicon: Lexicon, word: string, stress: number | null, ctx: Context): Found {
  if (word in SYMBOLS) return lookup(lexicon, SYMBOLS[word], null, ctx)
  if (word === "a" || word === "A") return "ɐ"
  if (word === "am" || word === "Am" || word === "AM") {
    const am = lexicon.golds.get("am")
    if (typeof am !== "string") return null
    return ctx.futureVowel === null || word !== "am" || (stress !== null && stress > 0) ? am : "ɐm"
  }
  if (word === "an" || word === "An" || word === "AN") return "ɐn"
  if (word === "I") return `${SECONDARY}I`
  if (word === "to" || word === "To") {
    if (ctx.futureVowel === null) {
      const to = lexicon.golds.get("to")
      return typeof to === "string" ? to : "tə"
    }
    return ctx.futureVowel ? "tʊ" : "tə"
  }
  if (word === "in" || word === "In") return `${PRIMARY}ɪn`
  if (word === "the" || word === "The") return ctx.futureVowel === true ? "ði" : "ðə"
  if (word === "used" || word === "Used" || word === "USED") {
    const used = lexicon.golds.get("used")
    if (typeof used === "object") return (ctx.futureTo ? used.VBD : used.DEFAULT) ?? null
  }
  return null
}

function getWord(lexicon: Lexicon, word: string, stress: number | null, ctx: Context): Found {
  const special = specialCase(lexicon, word, stress, ctx)
  if (special !== null) return special
  const lower = word.toLowerCase()
  if (
    word.length > 1 &&
    LETTERS.test(word.replaceAll("'", "")) &&
    word !== lower &&
    !lexicon.golds.has(word) &&
    !lexicon.silvers.has(word) &&
    (word === word.toUpperCase() || word.slice(1) === word.slice(1).toLowerCase()) &&
    (lexicon.golds.has(lower) || lexicon.silvers.has(lower) || [stemS, stemEd, stemIng].some((stem) => stem(lexicon, lower, stress, ctx) !== null))
  )
    word = lower
  if (isKnown(lexicon, word)) return lookup(lexicon, word, stress, ctx)
  if (word.endsWith("s'") && isKnown(lexicon, `${word.slice(0, -2)}'s`)) return lookup(lexicon, `${word.slice(0, -2)}'s`, stress, ctx)
  if (word.endsWith("'") && isKnown(lexicon, word.slice(0, -1))) return lookup(lexicon, word.slice(0, -1), stress, ctx)
  return stemS(lexicon, word, stress, ctx) ?? stemEd(lexicon, word, stress, ctx) ?? stemIng(lexicon, word, stress ?? 0.5, ctx)
}

function numberPhonemes(lexicon: Lexicon, words: string): Found {
  const parts = words.split(" ").map((word) => lookup(lexicon, word, null, null))
  return parts.every((part) => part !== null) ? parts.join(" ") : null
}

// Accents are dropped ("café" is looked up as "cafe").
const folded = (token: string): string => token.normalize("NFKD").replace(/\p{M}/gu, "").normalize("NFKC").replaceAll("’", "'")

// One token (no spaces): a word, a number, or a word stuck to digits ("v2", "1st", "GPT4").
function phonemesOf(lexicon: Lexicon, token: string, ctx: Context): Found {
  const word = folded(token)
  const stress = word === word.toLowerCase() ? null : word === word.toUpperCase() ? 2 : 0.5
  if (LEXICON_CHARS.test(word)) {
    const found = getWord(lexicon, word, stress, ctx)
    if (found !== null) return found
  }
  const ordinal = /^(\d+)(st|nd|rd|th)$/i.exec(word)
  if (ordinal) return numberPhonemes(lexicon, ordinalWords(ordinal[1]))
  const plural = /^(\d+)'?s$/.exec(word)
  if (plural) return withS(numberPhonemes(lexicon, numberWords(plural[1])))
  if (/^\d+$/.test(word)) return numberPhonemes(lexicon, numberWords(word))
  // Split letters from digits, and camelCase words that are not in the dictionaries ("JavaScript" is, "myFile" is not).
  const parts = word.match(/\d+|[A-Z]?[a-z']+|[A-Z]+(?![a-z])/g) ?? []
  if (parts.length > 1) {
    const found = parts.map((part) => phonemesOf(lexicon, part, ctx))
    return found.every((part) => part !== null) ? found.join(" ") : null
  }
  if (LETTERS.test(word)) return spelled(lexicon, word)
  return null
}

function contextAfter(ctx: Context, phonemes: string, token: string): Context {
  const futureTo = token === "to" || token === "To" || token === "TO"
  for (const char of phonemes) {
    if (NON_QUOTE_PUNCTS.has(char)) return { futureVowel: null, futureTo }
    if (VOWELS.has(char)) return { futureVowel: true, futureTo }
    if (CONSONANTS.has(char)) return { futureVowel: false, futureTo }
  }
  return { futureVowel: ctx.futureVowel, futureTo }
}

export interface G2pResult {
  phonemes: string
  // Words that were spelled out or dropped: not in the dictionaries.
  unknown: string[]
}

const TOKEN = /[\p{L}\p{M}\p{N}'’]+|[^\s\p{L}\p{M}\p{N}'’]/gu

// Phonemes for one normalized sentence (see normalizeText). Words are read right to left, as misaki does, so each
// one knows what follows it.
export function toPhonemes(lexicon: Lexicon, text: string): G2pResult {
  const spaced = text.replace(/(?<=[A-Za-z0-9])[-_/](?=[A-Za-z0-9])/g, " ")
  const tokens = [...spaced.matchAll(TOKEN)].map((match) => ({ text: match[0], spaceBefore: /\s/.test(spaced.charAt((match.index ?? 0) - 1)) }))
  const out: string[] = new Array<string>(tokens.length).fill("")
  const unknown: string[] = []
  let ctx: Context = { futureVowel: null, futureTo: false }
  for (let index = tokens.length - 1; index >= 0; index--) {
    const token = tokens[index].text.replace(/^'+|'+$/g, "")
    let phonemes: string
    if (token.length === 0) continue
    if (PUNCTS.has(token)) phonemes = token
    else if (token in SYMBOLS) phonemes = lookup(lexicon, SYMBOLS[token], null, ctx) ?? ""
    else if (/[\p{L}\p{N}]/u.test(token)) {
      const found = phonemesOf(lexicon, token, ctx)
      const spelledOut = token.length > 1 && token !== token.toUpperCase() && found !== null && found === spelled(lexicon, folded(token))
      if (found === null || spelledOut) unknown.unshift(token)
      phonemes = found ?? ""
    } else phonemes = ""
    out[index] = phonemes
    if (phonemes !== "") ctx = contextAfter(ctx, phonemes, token)
  }
  let joined = ""
  for (let index = 0; index < tokens.length; index++) {
    if (out[index] === "") continue
    joined += (joined !== "" && tokens[index].spaceBefore ? " " : "") + out[index]
  }
  // Kokoro v1.0 was trained on misaki's version-1 phonemes: the flap and glottal stop written as T and t.
  return { phonemes: joined.replace(/ {2,}/g, " ").replaceAll("ɾ", "T").replaceAll("ʔ", "t").trim(), unknown }
}

// One sentence of plain text to phonemes: clean-up (numbers, money, times), then the dictionaries.
export function sentencePhonemes(lexicon: Lexicon, sentence: string): G2pResult {
  return toPhonemes(lexicon, normalizeText(sentence))
}
