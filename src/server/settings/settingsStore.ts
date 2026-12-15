import { readFileSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { checkSettingValue, isSettingId, type SettingId, type SettingValue } from "../../shared/got6Settings.js"
import { readOptional, writeAtomically } from "../core/folders.js"

// The owner's Settings, as stored: only values that were changed, in settings.json in the data folder.

export type StoredSettings = Partial<Record<SettingId, SettingValue>>

export interface SettingsStore {
  // The stored value, or undefined when never changed.
  get(id: SettingId): SettingValue | undefined
  set(id: SettingId, value: SettingValue): Promise<void>
}

const SETTINGS_FILE = "settings.json"

// Read-only, for a check that runs without the server; null when there is no file.
export function readStoredSettingsText(dir: string): string | null {
  try {
    return readFileSync(path.join(dir, SETTINGS_FILE), "utf8")
  } catch {
    return null
  }
}

export function parseStoredSettings(raw: string | null): StoredSettings {
  try {
    const parsed: unknown = JSON.parse(raw ?? "")
    if (!isRecord(parsed)) return {}
    const out: StoredSettings = {}
    for (const [id, value] of Object.entries(parsed)) {
      if (!isSettingId(id)) continue
      const checked = checkSettingValue(id, value)
      if (checked !== null) out[id] = checked
    }
    return out
  } catch {
    return {}
  }
}

export function createMemorySettingsStore(persist: (text: string) => Promise<void> = async () => undefined, initial: StoredSettings = {}): SettingsStore {
  let values = initial
  let queue: Promise<unknown> = Promise.resolve()
  return {
    get: (id) => values[id],
    set(id, value) {
      const write = async (): Promise<void> => {
        const next = { ...values, [id]: value }
        await persist(JSON.stringify(next))
        values = next
      }
      const done = queue.then(write)
      queue = done.catch(() => undefined)
      return done
    },
  }
}

export async function openSettingsStore(dir: string): Promise<SettingsStore> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, SETTINGS_FILE)
  return createMemorySettingsStore((text) => writeAtomically(file, text), parseStoredSettings(await readOptional(file)))
}
