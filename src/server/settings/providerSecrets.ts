import { createHash } from "node:crypto"
import { chmodSync, readFileSync, writeFileSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { writeAtomically } from "../core/folders.js"
import { checkKeyValue } from "../engine/claude/claudeProviders.js"

// The keys the owner pasted in Settings: provider-secrets.json in the data folder, mode 0600 from the first byte (the temporary
// file too) and on every rewrite. Keyed by the entry's id; each key also holds what it was saved for (type and address), so it
// never goes to another address. Never in providers.json, never in a reply, never in a log. A file, not the OS keyring: a keyring
// may be locked when Got6 runs in the background, and the macOS command line takes the key as a process argument.

const FILE = "provider-secrets.json"
const MAX_BYTES = 1024 * 1024
const MODE = 0o600

export interface SecretKey {
  key: string
  // What the key was saved for (keyBinding in claudeProviders.ts).
  bound: string
}

export interface ProviderSecrets {
  get(id: string): SecretKey | null
  set(id: string, key: string, bound: string): Promise<void>
  remove(id: string): Promise<void>
  // Drops every key whose id is not in the list (an entry that is gone). The keys stay in values().
  prune(keep: ReadonlySet<string>): Promise<void>
  // Every key now held, and every one held since Got6 started: a replaced or removed key may still be in a running agent's environment.
  values(): string[]
  settled(): Promise<void>
}

// The file as it is, copied next to it (mode 0600) before anything can write over it. One copy per distinct content: the
// same file seen again at the next start adds nothing.
export function keepCopy(file: string, suffix: string): void {
  try {
    const text = readFileSync(file)
    const copy = `${file}.${suffix}-${createHash("sha256").update(text).digest("hex").slice(0, 12)}`
    writeFileSync(copy, text, { mode: MODE, flag: "wx" })
  } catch {
    // Already kept, nothing to keep, or no way to keep it; the file itself is untouched.
  }
}

export function openProviderSecrets(dir: string): ProviderSecrets {
  const file = path.join(dir, FILE)
  const keys = new Map<string, SecretKey>()
  const past = new Set<string>()
  let queue: Promise<unknown> = Promise.resolve()
  try {
    const raw = readFileSync(file, "utf8")
    let parsed: unknown = null
    try {
      parsed = raw.length > MAX_BYTES ? null : JSON.parse(raw)
    } catch {
      parsed = null
    }
    if (isRecord(parsed) && isRecord(parsed.keys)) {
      for (const [id, saved] of Object.entries(parsed.keys)) {
        const key = isRecord(saved) ? checkKeyValue(saved.key) : null
        if (key !== null && isRecord(saved) && typeof saved.bound === "string") keys.set(id, { key, bound: saved.bound })
      }
    } else {
      keepCopy(file, "broken")
    }
    chmodSync(file, MODE)
  } catch {
    // No file yet.
  }
  // The change is in memory only once the file has it: a failed write changes nothing.
  const change = (mutate: (next: Map<string, SecretKey>) => void): Promise<void> => {
    const done = queue.then(async () => {
      const next = new Map(keys)
      mutate(next)
      await mkdir(dir, { recursive: true })
      await writeAtomically(file, JSON.stringify({ keys: Object.fromEntries(next) }), { mode: MODE })
      for (const [id, old] of keys) if (next.get(id)?.key !== old.key) past.add(old.key)
      keys.clear()
      for (const [id, one] of next) keys.set(id, one)
    })
    queue = done.catch(() => undefined)
    return done
  }
  return {
    get: (id) => keys.get(id) ?? null,
    set: (id, key, bound) => change((next) => void next.set(id, { key, bound })),
    remove: (id) => change((next) => void next.delete(id)),
    prune: (keep) => ([...keys.keys()].every((id) => keep.has(id)) ? Promise.resolve() : change((next) => { for (const id of [...next.keys()]) if (!keep.has(id)) next.delete(id) })),
    values: () => [...new Set([...[...keys.values()].map((one) => one.key), ...past])],
    settled: () => queue.then(() => undefined),
  }
}
