// Spots an owner's question about a fact or a decision ("didn't we...", "is X shipped", "how does Got6...") and gives
// the words to look for, without the filler. Null for anything else. Pure.

const ASKS: readonly RegExp[] = [
  /\b(?:didn'?t|did|haven'?t|have|hadn'?t|had) we\b/,
  /\b(?:do|don'?t|are|aren'?t|were|weren'?t|can) we\b/,
  /\bwhat about\b/,
  /\bis (?:it|this|that|there|\S+(?: \S+){0,3}) (?:already )?(?:shipped|done|in|merged|released|live|built|fixed|working|supported|there|missing)\b/,
  /\b(?:has|have) (?:it|this|that|\S+(?: \S+){0,3}) (?:been )?(?:shipped|merged|released|landed|added|fixed)\b/,
  /\bdoes (?:it|got6|the lead|the app)\b/,
  /\b(?:how|why) (?:does|do|did|is|are)\b/,
  /\bwas (?:it|that|this) (?:decided|agreed|chosen|shipped|merged|released)\b/,
  /\bwhat did we (?:decide|say|agree|pick|choose)\b/,
  /\bstill (?:need|needed|have to|missing)\b/,
  /\bwhat (?:was|were) (?:decided|agreed|chosen)\b/,
]

const STOP = new Set(
  (
    "a an the and or but if of to in on at by for with from as is are was were be been being am do does did done doing have has had having " +
    "i me my we us our you your it its this that these those there here they them their he she his her " +
    "not no yes so than then too very just still already also again ever yet " +
    "what which who whom whose when where why how whether about around into out up down over under " +
    "didn't don't doesn't haven't hasn't hadn't isn't aren't wasn't weren't won't can't couldn't wouldn't shouldn't " +
    "can could will would should shall may might must need needed decide decided decision agree agreed say said " +
    "go goes going went get gets got let lets please tell show check know think mean remember " +
    "shipped merged released live built fixed working supported missing one some any all more most much many"
  ).split(" "),
)

const MAX_WORDS = 5
const MAX_QUESTION = 600

export function recordQuestion(text: string): string | null {
  if (text.length === 0 || text.length > MAX_QUESTION) return null
  const lower = text.toLowerCase().replaceAll("’", "'")
  if (!ASKS.some((ask) => ask.test(lower))) return null
  const words = (lower.match(/[a-z0-9][a-z0-9._-]*(?:'[a-z]+)?/g) ?? []).map((word) => word.replace(/'s$/, "").replace(/[._-]+$/, "")).filter((word) => word.length > 1 && !STOP.has(word))
  const unique = [...new Set(words)].slice(0, MAX_WORDS)
  return unique.length === 0 ? null : unique.join(" ")
}
