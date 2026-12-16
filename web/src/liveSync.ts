// Live updates: the server's event stream says when /api/state changed; the poll stays as a fallback.

export const FAST_POLL_MS = 2000
// While the stream is open and healthy it brings changes, so the poll only backs it up.
export const SLOW_POLL_MS = 10_000
// A stream the browser gave up on (it was refused or the server went away) is opened again after this.
export const STREAM_RETRY_MS = 15_000
export const EVENTS_URL = "/api/events"

export function pollDelay(streamHealthy: boolean): number {
  return streamHealthy ? SLOW_POLL_MS : FAST_POLL_MS
}

// Runs fetch at most once at a time. A request made while one runs is answered by one more run after it,
// so every caller sees a fetch that started after its request, and a burst costs at most two fetches.
export function createRefetcher(fetch: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null
  let again: Promise<void> | null = null
  const run = (): Promise<void> => {
    const current = fetch().finally(() => {
      running = null
    })
    running = current
    return current
  }
  return () => {
    if (running === null) return run()
    if (again === null) {
      again = running.catch(() => undefined).then(() => {
        again = null
        return run()
      })
    }
    return again
  }
}
