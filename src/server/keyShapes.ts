// Common key shapes taken out of a text: GitHub, OpenAI / Anthropic, Slack and AWS keys, PEM blocks and password= / token= values.
// Safe on JSON lines: a match never takes a quote or a backslash, so the line still parses.

export const HIDDEN = "[hidden]"

// A key starts a word, or follows an escaped \n, \r or \t in a JSON line.
const START = String.raw`(?:(?<=\\[nrt])|(?<![A-Za-z0-9_-]))`
const KEYS: readonly RegExp[] = [String.raw`gh[pousr]_[A-Za-z0-9]{20,}`, String.raw`github_pat_[A-Za-z0-9_]{20,}`, String.raw`sk-[A-Za-z0-9_-]{20,}`, String.raw`xox[abprs]-[A-Za-z0-9-]{10,}`, String.raw`(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])`].map(
  (shape) => new RegExp(`${START}${shape}`, "g"),
)
const PEM = /-----BEGIN ([A-Z0-9 ]+)-----[^"]*?-----END \1-----/g
// The name may carry a prefix (GITHUB_TOKEN=, db_password=). A quoted value runs to its closing quote;
// a bare one stops at a quote, backslash, space or separator.
const ASSIGNED = /(\b[A-Za-z0-9_]*(?:password|passwd|token|secret|api_?key)\s*=\s*)(?:(\\?["'])[^"'\\\n]*\2|[^\s"'\\&;,]+)/gi

export function redactKeyShapes(text: string): string {
  let out = text.replace(PEM, `-----BEGIN $1-----${HIDDEN}-----END $1-----`)
  for (const key of KEYS) out = out.replace(key, HIDDEN)
  return out.replace(ASSIGNED, (_all, name: string, quote: string | undefined) => (quote === undefined ? `${name}${HIDDEN}` : `${name}${quote}${HIDDEN}${quote}`))
}
