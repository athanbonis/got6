let onUnauthorized: (() => void) | null = null
let onRefused: (() => void) | null = null

// A device page listens for 401s: the device was removed or its sign-in ran out.
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler
}

// A device page listens for 403s too: a Full access device may have been taken down to Lead only.
export function setRefusedHandler(handler: (() => void) | null): void {
  onRefused = handler
}

// The server refuses any /api/* request without this header; a cross-origin page cannot send it without a preflight.
export async function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  headers.set("x-standup", "1")
  const response = await fetch(url, { ...init, headers })
  if (response.status === 401) onUnauthorized?.()
  if (response.status === 403) onRefused?.()
  return response
}
