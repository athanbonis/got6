import { useSyncExternalStore } from "react"
import { apiFetch } from "./apiFetch.js"
import { readResources, type ResourceReport } from "./resourceView.js"

const REFRESH_MS = 4000

// One shared poll for every reader. It runs only while someone listens and the page is visible.
let report: ResourceReport | null = null
const listeners = new Set<() => void>()
let timer: number | undefined

async function load(): Promise<void> {
  try {
    const response = await apiFetch("/api/resources", { cache: "no-store" })
    const next = response.ok ? readResources(await response.json()) : null
    if (next === null) return
    report = next
    for (const listener of listeners) listener()
  } catch {
    // Keep the last reading.
  }
}

function stop(): void {
  window.clearInterval(timer)
  timer = undefined
}

function start(): void {
  if (timer !== undefined || listeners.size === 0 || document.visibilityState !== "visible") return
  void load()
  timer = window.setInterval(() => void load(), REFRESH_MS)
}

function onVisible(): void {
  if (document.visibilityState === "visible") start()
  else stop()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1) document.addEventListener("visibilitychange", onVisible)
  start()
  return () => {
    listeners.delete(listener)
    if (listeners.size > 0) return
    stop()
    document.removeEventListener("visibilitychange", onVisible)
  }
}

export function useResources(): ResourceReport | null {
  return useSyncExternalStore(subscribe, () => report)
}
