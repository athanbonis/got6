import { useSyncExternalStore } from "react"

// Whether this page runs on the PC itself, from the last state the server sent. True until told otherwise.
export const HOST_ONLY_TIP = "Only on the PC"

let onHost = true
const listeners = new Set<() => void>()

export function onHostFrom(state: { onHost?: boolean }): boolean {
  return state.onHost !== false
}

export function setOnHost(next: boolean): void {
  if (next === onHost) return
  onHost = next
  for (const listener of listeners) listener()
}

export function isOnHost(): boolean {
  return onHost
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useOnHost(): boolean {
  return useSyncExternalStore(subscribe, isOnHost)
}
