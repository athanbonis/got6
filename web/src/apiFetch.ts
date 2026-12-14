let onUnauthorized: (() => void) | null = null

// A device page listens for 401s: the device was removed or its sign-in ran out.
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler
}

// The server refuses any /api/* request without this header; a cross-origin page cannot send it without a preflight.
export async function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  headers.set("x-standup", "1")
  const response = await fetch(url, { ...init, headers })
  if (response.status === 401) onUnauthorized?.()
  return response
}
