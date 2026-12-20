// Do two questions ask the same thing? Used to refuse a card that repeats a question in an open set.

// Words that carry no meaning of their own. "before", "after", "not" and numbers are kept: they change the question.
const STOP = new Set(["a", "an", "the", "and", "or", "of", "to", "in", "on", "for", "is", "are", "be", "we", "i", "you", "it", "its", "this", "that", "should", "must", "will", "would", "can", "could", "do", "does", "did", "how", "what", "which", "who", "when", "where", "there", "our", "your", "my", "with", "at", "by", "as", "if", "so", "than", "then", "any"])

// The share of content words two questions need in common.
export const SAME_QUESTION_OVERLAP = 0.7

// Lowercase, without a leading counter like "1/11" or "3 of 11"; punctuation becomes a space.
export function normalizeQuestion(text: string): string {
  return text
    .toLowerCase()
    .replace(/^\s*(?:q(?:uestion)?\s*)?\d+\s*(?:\/|of)\s*\d+\s*[:.)\-–—]*\s*/, "")
    .replace(/[^a-z0-9.\s]/g, " ")
    .replace(/\.(?!\d)/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

// Words and numbers ("1.0" stays one number), without the stop words.
function contentWords(text: string): string[] {
  return (normalizeQuestion(text).match(/\d+(?:\.\d+)*|[a-z]+/g) ?? []).filter((word) => !STOP.has(word))
}

const isNumber = (word: string): boolean => /^\d/.test(word)

export function sameQuestion(a: string, b: string): boolean {
  if (normalizeQuestion(a) === normalizeQuestion(b)) return normalizeQuestion(a) !== ""
  const one = new Set(contentWords(a))
  const two = new Set(contentWords(b))
  // Too little to compare: only an exact match counts.
  if (one.size < 3 || two.size < 3) return false
  // Different numbers ask about different things.
  const numbers = (words: Set<string>): string => [...words].filter(isNumber).sort().join(",")
  if (numbers(one) !== numbers(two)) return false
  const shared = [...one].filter((word) => two.has(word)).length
  return shared / (one.size + two.size - shared) >= SAME_QUESTION_OVERLAP
}
