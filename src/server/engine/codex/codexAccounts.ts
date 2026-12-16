import type { AccountStatus } from "../../../shared/accounts.js"

// Codex accounts (beta). An account is a Codex home folder: CODEX_HOME points a run at it. A folder Got6 makes starts
// empty and clean: it holds only that account's own login, chats and settings, never the owner's (no links, no copies).
// `codex login` opens the browser itself, prints the OpenAI sign-in link and exits 0 once the owner approved. It also
// prints a http://localhost link (its own listener); that is not https, so it is never taken as the link. The link host
// is auth.openai.com (DEFAULT_ISSUER in codex-rs/login/src/server.rs). Codex's listener uses one fixed port (1455), and a
// second login makes the first one stop, so only one runs at a time.
// A login in the environment (OPENAI_API_KEY, CODEX_API_KEY) can be used instead of an account's own: CODEX_API_KEY is
// read before any saved login by the runs' app server.

export const CODEX_LOGIN = { command: "codex", args: ["login"], hosts: ["auth.openai.com"] } as const
export const CODEX_LOGIN_GROUP = "codex"

export function codexAccountEnv(folder: string): Record<string, string> {
  return { CODEX_HOME: folder }
}

// `codex login status` answers on the error stream: "Logged in using ..." or "API key configured - ..." with exit 0,
// "Not logged in" with exit 1. Any other text, or a code that does not match, is unknown: never "signed in". Nothing the
// command prints is kept (a masked key is dropped here). The email and plan are not printed, so they stay empty.
const MAX_OUTPUT = 4096

export function parseCodexAuthStatus(output: string, code: number | null): AccountStatus | null {
  if (output.length > MAX_OUTPUT || code === null) return null
  const lines = output.split(/\r?\n/).map((line) => line.trim())
  if (code === 0 && lines.some((line) => /^Logged in using \S/.test(line) || /^API key configured\b/.test(line))) return { loggedIn: true, email: null, plan: null, expiresAt: null }
  if (code === 1 && lines.some((line) => line === "Not logged in")) return { loggedIn: false, email: null, plan: null, expiresAt: null }
  return null
}

export const CODEX_AUTH_STATUS = { command: "codex", args: ["login", "status"], stderr: true, parse: parseCodexAuthStatus } as const

// ".codex-work" gives "work": a login folder kept next to the default ~/.codex. Names only; nothing is opened.
export function codexAccountFolderLabel(name: string): string | null {
  const found = /^\.codex-([A-Za-z0-9][A-Za-z0-9._-]{0,39})$/.exec(name)
  return found ? found[1]! : null
}

const START_NOTE = "A new account starts without your Codex settings and MCP servers."
const KEY_NOTE = " A key in Got6's environment (CODEX_API_KEY or OPENAI_API_KEY) may be used instead of an account's login."

export function codexAccountNote(env: Readonly<Record<string, string | undefined>>): string {
  return ["CODEX_API_KEY", "OPENAI_API_KEY"].some((name) => (env[name] ?? "").trim() !== "") ? START_NOTE + KEY_NOTE : START_NOTE
}
