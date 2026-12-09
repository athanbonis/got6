export const TEST_HOST = "127.0.0.1:4517"

// What the app's own page sends besides the cookie: a same-origin Origin and Fetch Metadata, and the app header.
export function pageHeaders(host = TEST_HOST): Record<string, string> {
  return { host, origin: `http://${host}`, "sec-fetch-site": "same-origin", "x-standup": "1" }
}

export function sessionHeaders(key: string, host = TEST_HOST): Record<string, string> {
  return { ...pageHeaders(host), cookie: `hc_key=${key}` }
}
