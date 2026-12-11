// Text clean-up before English phonemes for the Kokoro voice. Ported from kokoro-js 1.2.1 (src/phonemize.js,
// normalize_text and its helpers), Apache-2.0, see third-party/README.md. Changes: no eSpeak hacks ("yeah",
// possessive 'S), parentheses stay (Kokoro's vocabulary has them), and number words are made here.

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"]
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]
const SCALES: readonly [number, string][] = [
  [1e12, "trillion"],
  [1e9, "billion"],
  [1e6, "million"],
  [1e3, "thousand"],
]

function belowThousand(n: number): string[] {
  const words: string[] = []
  if (n >= 100) {
    words.push(ONES[Math.floor(n / 100)], "hundred")
    n %= 100
  }
  if (n >= 20) {
    words.push(TENS[Math.floor(n / 10)])
    if (n % 10 > 0) words.push(ONES[n % 10])
  } else if (n > 0) words.push(ONES[n])
  return words
}

// Whole numbers as English words ("1205" -> "one thousand two hundred five"). Digits are read one by one past
// a trillion, and for numbers with a leading zero ("007").
export function numberWords(digits: string): string {
  if (!/^\d+$/.test(digits)) return digits
  if ((digits.length > 1 && digits.startsWith("0")) || digits.length > 15) return [...digits].map((digit) => ONES[Number(digit)]).join(" ")
  let n = Number(digits)
  if (n === 0) return "zero"
  const words: string[] = []
  for (const [size, name] of SCALES) {
    if (n >= size) {
      words.push(...belowThousand(Math.floor(n / size)), name)
      n %= size
    }
  }
  words.push(...belowThousand(n))
  return words.join(" ")
}

const ORDINAL_ENDS: Record<string, string> = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" }

export function ordinalWords(digits: string): string {
  const words = numberWords(digits).split(" ")
  const last = words.pop() ?? ""
  const ordinal = ORDINAL_ENDS[last] ?? (last.endsWith("y") ? `${last.slice(0, -1)}ieth` : `${last}th`)
  return [...words, ordinal].join(" ")
}

function splitNumber(match: string): string {
  if (match.includes(".")) return match
  if (match.includes(":")) {
    const [hours, minutes] = match.split(":").map(Number)
    if (minutes === 0) return `${hours} o'clock`
    if (minutes < 10) return `${hours} oh ${minutes}`
    return `${hours} ${minutes}`
  }
  const year = parseInt(match.slice(0, 4), 10)
  if (year < 1100 || year % 1000 < 10) return match
  const left = match.slice(0, 2)
  const right = parseInt(match.slice(2, 4), 10)
  const suffix = match.endsWith("s") ? "s" : ""
  if (year % 1000 >= 100 && year % 1000 <= 999) {
    if (right === 0) return `${left} hundred${suffix}`
    if (right < 10) return `${left} oh ${right}${suffix}`
  }
  return `${left} ${right}${suffix}`
}

function flipMoney(match: string): string {
  const bill = match[0] === "$" ? "dollar" : "pound"
  const amount = match.slice(1)
  if (Number.isNaN(Number(amount))) return `${amount} ${bill}s`
  if (!match.includes(".")) return `${amount} ${bill}${amount === "1" ? "" : "s"}`
  const [whole, part] = amount.split(".")
  const cents = parseInt(part.padEnd(2, "0"), 10)
  const coins = match[0] === "$" ? (cents === 1 ? "cent" : "cents") : cents === 1 ? "penny" : "pence"
  return `${whole} ${bill}${whole === "1" ? "" : "s"} and ${cents} ${coins}`
}

function pointNumber(match: string): string {
  const [whole, part] = match.split(".")
  return `${whole} point ${part.split("").join(" ")}`
}

export function normalizeText(text: string): string {
  return (
    text
      .replace(/[‘’]/g, "'")
      .replace(/[«»“”]/g, '"')
      .replace(/、/g, ", ")
      .replace(/。/g, ". ")
      .replace(/！/g, "! ")
      .replace(/，/g, ", ")
      .replace(/：/g, ": ")
      .replace(/；/g, "; ")
      .replace(/？/g, "? ")
      .replace(/[^\S \n]/g, " ")
      .replace(/ {2,}/g, " ")
      .replace(/(?<=\n) +(?=\n)/g, "")
      .replace(/\bD[Rr]\.(?= [A-Z])/g, "Doctor")
      .replace(/\b(?:Mr\.|MR\.(?= [A-Z]))/g, "Mister")
      .replace(/\b(?:Ms\.|MS\.(?= [A-Z]))/g, "Miss")
      .replace(/\b(?:Mrs\.|MRS\.(?= [A-Z]))/g, "Mrs")
      .replace(/\betc\.(?! [A-Z])/gi, "etc")
      .replace(/\d*\.\d+|\b\d{4}s?\b|(?<!:)\b(?:[1-9]|1[0-2]):[0-5]\d\b(?!:)/g, splitNumber)
      .replace(/(?<=\d),(?=\d)/g, "")
      .replace(/[$£]\d+(?:\.\d+)?(?: hundred| thousand| (?:[bm]|tr)illion)*\b|[$£]\d+\.\d\d?\b/gi, flipMoney)
      .replace(/\d*\.\d+/g, pointNumber)
      .replace(/(?<=\d)-(?=\d)/g, " to ")
      .replace(/(?:[A-Za-z]\.){2,} [a-z]/g, (match) => match.replace(/\./g, "-"))
      .replace(/(?<=[A-Z])\.(?=[A-Z])/gi, "-")
      .trim()
  )
}
