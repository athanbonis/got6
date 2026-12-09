import { useSyncExternalStore } from "react"

// Autocomplete: on unless this browser turned it off, saved per browser like Theme. Kept apart from Settings;
// the Settings page only needs useAutocomplete() for its switch.
const KEY = "got6.autocomplete"
const listeners = new Set<() => void>()

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Not saved; the choice still applies for this visit.
  }
}

// Storage can be blocked, so the visit's own value is kept too.
let session: { on?: boolean } = {}

export function readAutocomplete(): boolean {
  return session.on ?? read(KEY) !== "off"
}

export function saveAutocomplete(on: boolean): void {
  session = { ...session, on }
  write(KEY, on ? "on" : "off")
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent): void => {
    if (event.key === KEY) {
      session = {}
      listener()
    }
  }
  window.addEventListener("storage", onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", onStorage)
  }
}

// [on, set]: for the Settings page and the Composer.
export function useAutocomplete(): readonly [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(subscribe, readAutocomplete, () => true)
  return [on, saveAutocomplete]
}

export function resetAutocompleteForTests(): void {
  session = {}
  listeners.clear()
}
