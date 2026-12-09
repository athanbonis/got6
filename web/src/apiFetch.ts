// The server refuses any /api/* request without this header; a cross-origin page cannot send it without a preflight.
export function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  headers.set("x-standup", "1")
  return fetch(url, { ...init, headers })
}
