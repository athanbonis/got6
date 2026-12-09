const QUOTES = ["\"", "'"]

// Explorer's "Copy as path" wraps the path in double quotes.
export function cleanPastedPath(raw: string): string {
  const trimmed = raw.trim()
  const quote = trimmed.charAt(0)
  if (trimmed.length < 2 || !QUOTES.includes(quote) || !trimmed.endsWith(quote)) return trimmed
  return trimmed.slice(1, -1).trim()
}
