import { chmodSync, readFileSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../../shared/guards.js"
import { writeAtomically } from "../../core/folders.js"
import { normalizeSite, type JiraCreds } from "./jiraClient.js"

// The Jira sign-in the owner pasted in Settings: connector-secrets.json in the data folder, mode 0600 from the first byte and on
// every rewrite. It never leaves this file except in the Authorization header of a call to the owner's own site: not in a reply,
// a log or an agent's environment. No file, or no token, means the connector is off and its tools are not listed.

const FILE = "connector-secrets.json"
const MODE = 0o600
const MAX_BYTES = 64 * 1024
const EMAIL = /^[^\s@]{1,100}@[^\s@]{1,200}$/

// What a reply may show: never the token.
export interface JiraStatus {
  connected: boolean
  site: string | null
  email: string | null
  tokenEnding: string | null
}

export interface JiraStore {
  // The sign-in, or null while the connector is off.
  creds(): JiraCreds | null
  status(): JiraStatus
  // False when the site, email or token is not usable; nothing is saved then.
  set(input: unknown): Promise<boolean>
  clear(): Promise<void>
  // Every token held now or since Got6 started, for logs and replies to redact.
  secretValues(): string[]
}

function checkToken(value: unknown): string | null {
  return typeof value === "string" && /^[\x21-\x7e]{8,4096}$/.test(value.trim()) ? value.trim() : null
}

export function checkJiraInput(input: unknown): JiraCreds | null {
  if (!isRecord(input)) return null
  const site = normalizeSite(input.site)
  const token = checkToken(input.token)
  const email = typeof input.email === "string" ? input.email.trim() : ""
  return site === null || token === null || !EMAIL.test(email) ? null : { site, email, token }
}

export function openJiraStore(dir: string): JiraStore {
  const file = path.join(dir, FILE)
  let creds: JiraCreds | null = null
  const past = new Set<string>()
  let queue: Promise<unknown> = Promise.resolve()
  try {
    const raw = readFileSync(file, "utf8")
    const parsed: unknown = raw.length > MAX_BYTES ? null : JSON.parse(raw)
    creds = isRecord(parsed) ? checkJiraInput(parsed.jira) : null
    chmodSync(file, MODE)
  } catch {
    // No file yet, or not readable: the connector is off.
  }
  const write = (next: JiraCreds | null): Promise<void> => {
    const done = queue.then(async () => {
      await mkdir(dir, { recursive: true })
      await writeAtomically(file, JSON.stringify(next === null ? {} : { jira: next }), { mode: MODE })
      if (creds !== null && creds.token !== next?.token) past.add(creds.token)
      creds = next
    })
    queue = done.catch(() => undefined)
    return done
  }
  return {
    creds: () => creds,
    status: () => ({ connected: creds !== null, site: creds?.site ?? null, email: creds?.email ?? null, tokenEnding: creds === null || creds.token.length < 12 ? null : creds.token.slice(-4) }),
    set: async (input) => {
      const next = checkJiraInput(input)
      if (next === null) return false
      await write(next)
      return true
    },
    clear: () => write(null),
    secretValues: () => [...new Set([...(creds === null ? [] : [creds.token]), ...past])],
  }
}
