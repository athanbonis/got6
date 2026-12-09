// Code-like words only: CamelCase, dotted, snake, kebab, slashed, or with digits. Plain prose never counts.
const TOKEN = /[A-Za-z_][A-Za-z0-9_]*(?:[.\-/][A-Za-z0-9_]+)*/g
const KEBAB = /^[a-z]+-[a-z]+$/
const MAX_TOKEN = 80

export function isCodeLike(word: string): boolean {
  if (word.length < 3) return false
  return /[a-z0-9][A-Z]/.test(word) || /[A-Za-z0-9][._\-/][A-Za-z0-9]/.test(word) || (/\d/.test(word) && /[A-Za-z]{2}/.test(word))
}

export interface FoundToken {
  text: string
  // Seen in backticks, or not a shape plain prose can make ("well-known").
  strong: boolean
}

function backticked(text: string): Set<string> {
  const found = new Set<string>()
  for (const match of text.matchAll(/`([^`\n]{1,80})`/g)) found.add(match[1])
  return found
}

// Code-like words of a message; dotted names also give their parts.
export function findTokens(text: string): FoundToken[] {
  const ticks = backticked(text)
  const clean = text.replace(/https?:\/\/\S+/g, " ")
  const out: FoundToken[] = []
  for (const match of clean.matchAll(TOKEN)) {
    const word = match[0]
    if (word.length > MAX_TOKEN || !isCodeLike(word)) continue
    out.push({ text: word, strong: ticks.has(word) || !KEBAB.test(word) })
    if (word.includes(".")) {
      for (const part of word.split(".")) if (isCodeLike(part)) out.push({ text: part, strong: true })
    }
  }
  return out
}

// A ticket key such as PAY-1432.
export function findTicketKeys(text: string): string[] {
  return [...text.matchAll(/\b[A-Z][A-Z0-9]{1,9}-\d{1,6}\b/g)].map((match) => match[0])
}
