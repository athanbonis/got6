import { redactKeyShapes } from "../keyShapes.js"

// Takes secrets, emails and home-folder paths out of a bug report: the owner's text and the log alike.
// Pure; safe to run twice.

export const EMAIL_MARK = "[email]"
const HIDDEN = "[hidden]"

const BEARER = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi
const BASIC = /\b(Basic\s+)[A-Za-z0-9+/=]{12,}/g
// "password": "x" in JSON-like text.
const JSON_SECRET = /("[A-Za-z0-9_]*(?:password|passwd|token|secret|api_?key)[A-Za-z0-9_]*"\s*:\s*)"[^"]*"/gi
// secret: value in YAML or log text (the = form is in redactKeyShapes). Skips an already hidden value.
const COLON_SECRET = /(\b[A-Za-z0-9_]*(?:password|passwd|token|secret|api_?key)\s*:[ \t]*)(?!\[hidden\])(?:(["'])[^"'\n]*\2|[^\s"',;&]+)/gi
const EMAIL =/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g
// C:\Users\name, C:/Users/name and the JSON-escaped C:\\Users\\name.
const WINDOWS_HOME = /\b[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"'<>:|?*]+/gi
const UNIX_HOME = /(?<![\w.~-])\/(?:Users|home)\/[^\\/\s"'<>:|?*]+/g
const LONG_HEX = /(?<![A-Za-z0-9])[0-9a-fA-F]{32,}(?![A-Za-z0-9])/g
const LONG_BASE64 = /(?<![A-Za-z0-9+/=_-])[A-Za-z0-9+/_-]{40,}={0,2}(?![A-Za-z0-9+/=_-])/g

// A long run counts as a secret only with a digit and both letter cases, so words and paths stay.
function looksRandom(run: string): boolean {
  return /\d/.test(run) && /[a-z]/.test(run) && /[A-Z]/.test(run)
}

export function redactReportText(text: string): string {
  let out = text.replace(BEARER, `$1${HIDDEN}`).replace(BASIC, `$1${HIDDEN}`).replace(JSON_SECRET, `$1"${HIDDEN}"`)
  out = redactKeyShapes(out).replace(COLON_SECRET, (_all, name: string, quote: string | undefined) => (quote === undefined ? `${name}${HIDDEN}` : `${name}${quote}${HIDDEN}${quote}`))
  out = out.replace(EMAIL, EMAIL_MARK)
  out = out.replace(WINDOWS_HOME, "~").replace(UNIX_HOME, "~")
  out = out.replace(LONG_HEX, HIDDEN)
  return out.replace(LONG_BASE64, (run) => (looksRandom(run) ? HIDDEN : run))
}
