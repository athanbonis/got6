import type { OpenLinks } from "../core/openLinks.js"

// The start's console line: the URL holds a kept one-time key, never the session key or the hook token.
export function runningLine(host: string, port: number, links: OpenLinks): { url: string; line: string } {
  const url = `http://${host}:${port}/?key=${links.issue(true)}`
  return { url, line: `Got6 is running at ${url} (works once, within a minute; got6 open makes another)` }
}
