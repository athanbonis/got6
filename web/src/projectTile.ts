// The little tile for a space with no emoji: one or two letters and a tint picked from the name.

const LETTER = /\p{L}/u

function firstLetter(word: string): string | null {
  const found = [...word].find((char) => LETTER.test(char))
  return found === undefined ? null : found.toLocaleUpperCase()
}

function lettersOf(words: readonly string[]): string[] {
  return words.flatMap((word) => {
    const letter = firstLetter(word)
    return letter === null ? [] : [letter]
  })
}

// First real letter of the first two words, so "2.9" and "#" never make a tile. A first word shared with another
// space ("Orderify …") is left out. One word gives one letter. A name with no letters at all uses its first character.
export function monogram(name: string, allNames: readonly string[]): string {
  const words = name.split(/\s+/).filter(Boolean)
  if (words.length === 0) return "?"
  const first = words[0]!.toLowerCase()
  const shared = words.length > 1 && allNames.filter((other) => other.trim().split(/\s+/)[0]?.toLowerCase() === first).length > 1
  const own = lettersOf(shared ? words.slice(1) : words)
  const letters = own.length > 0 ? own : lettersOf(words)
  if (letters.length > 0) return letters.slice(0, 2).join("")
  return [...words[0]!][0]!.toLocaleUpperCase()
}

// A hue from 0 to 359, the same for the same name.
export function tileHue(name: string): number {
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) >>> 0
  return hash % 360
}
