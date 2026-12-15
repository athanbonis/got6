import { TAB_HEADER } from "../../src/shared/presence.js"

let onUnauthorized: (() => void) | null = null
let onRefused: (() => void) | null = null

// A device page listens for 401s: the device was removed or its sign-in ran out.
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler
}

// This page's own id until it is reloaded: the server tells pages apart by it (who types where, where Talk is on).
// getRandomValues, not randomUUID: a device page is plain http, where randomUUID is missing.
function newTabId(): string {
  const bytes = new Uint8Array(8)
  globalThis.crypto.getRandomValues(bytes)
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}
export const TAB_ID = newTabId()

// A device page listens for 403s too: a Full access device may have been taken down to Lead only.
export function setRefusedHandler(handler: (() => void) | null): void {
  onRefused = handler
}

// The server refuses any /api/* request without this header; a cross-origin page cannot send it without a preflight.
export async function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  headers.set("x-standup", "1")
  headers.set(TAB_HEADER, TAB_ID)
  const response = await fetch(url, { ...init, headers })
  if (response.status === 401) onUnauthorized?.()
  if (response.status === 403) onRefused?.()
  return response
}
