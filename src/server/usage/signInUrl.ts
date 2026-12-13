// Browser sign-in (multiple accounts, beta): the sign-in page link an agent's login command prints. Pure, so it is tested.
// Terminal codes are stripped; an OSC-8 hyperlink's target counts too. Only an https link on one of the kind's own
// hosts (or a subdomain) is taken: no user or password, no port, nothing else.

const MAX_TEXT = 64 * 1024
const MAX_URL = 4096

// OSC (ESC ] ... BEL or ESC \), CSI (ESC [ ...), other two-character escapes, then any control character left.
const OSC = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g
const CSI = /\u001b\[[0-?]*[ -/]*[@-~]/g
const ESC = /\u001b[@-_]?/g
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g
const OSC8_TARGET = /\u001b\]8;[^;\u0007\u001b]*;([^\u0007\u001b]*)(?:\u0007|\u001b\\)/g

export function stripTerminalCodes(text: string): string {
  return text.replace(OSC, "").replace(CSI, "").replace(ESC, "").replace(CONTROL, "")
}

// The link as the URL parser writes it, or null when it is not allowed.
export function allowedSignInUrl(raw: string, hosts: readonly string[]): string | null {
  if (raw.length === 0 || raw.length > MAX_URL || /[\s\u0000-\u001f\u007f\\]/.test(raw)) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.port !== "") return null
  const host = url.hostname.toLowerCase()
  if (!hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))) return null
  return url.href
}

// The first allowed link in the output, or null.
export function findSignInUrl(output: string, hosts: readonly string[]): string | null {
  const text = output.slice(0, MAX_TEXT)
  const candidates = [...[...text.matchAll(OSC8_TARGET)].map((m) => m[1] ?? ""), ...(stripTerminalCodes(text).match(/https?:\/\/[^\s"'<>`]+/g) ?? [])]
  for (const candidate of candidates) {
    const found = allowedSignInUrl(candidate.replace(/[).,;:!?]+$/, ""), hosts)
    if (found !== null) return found
  }
  return null
}
