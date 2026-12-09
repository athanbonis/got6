const PREFIX = "got6:lastSeen:"

// The server keeps read state; this copy carries what an older version stored and covers a failed save.
export function readLastSeen(key: string): string | null {
  try {
    return window.localStorage.getItem(PREFIX + key)
  } catch {
    return null
  }
}

export function writeLastSeen(key: string, at: string): void {
  try {
    window.localStorage.setItem(PREFIX + key, at)
  } catch {
    // Not persisted; the in-memory value still clears the badge for this visit.
  }
}
