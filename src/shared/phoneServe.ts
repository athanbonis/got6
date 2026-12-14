// Tailscale HTTPS for devices: Tailscale Serve ends TLS on the PC's tailnet name and passes requests to a
// local port. Got6 never runs the command; it shows it. Pure; used by the server and the page.

export type PhoneMode = "address" | "tailscale-serve"

// Ports the serve-mode listener tries, in order, the first time; the one it gets is saved.
export const SERVE_PORTS: readonly number[] = [4590, 4591, 4592, 4593, 4594, 4595, 4596, 4597, 4598, 4599]

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/

// "studio-pc.tail4c2e.ts.net": machine.tailnet.ts.net, lowercase, no scheme, port, path or trailing dot.
export function isServeHostName(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 253 || !value.endsWith(".ts.net")) return false
  const labels = value.split(".")
  return labels.length >= 4 && labels.every((label) => LABEL.test(label))
}

// What the owner types: trims, lowercases and drops a pasted scheme, path or trailing dot. Checked after.
export function cleanServeHostName(text: string): string {
  return text.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/\.$/, "")
}

export function serveCommand(port: number): string {
  return `tailscale serve --bg http://127.0.0.1:${port}`
}

export function serveOrigin(hostName: string): string {
  return `https://${hostName}`
}

// What the setup screen learns from `tailscale status --json`.
export interface TailscaleInfo {
  found: boolean
  // "studio-pc.tail4c2e.ts.net"; null when not found or not a .ts.net name.
  dnsName: string | null
  // "studio-pc": the first label.
  machine: string | null
  ips: string[]
}
