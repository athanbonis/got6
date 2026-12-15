import { isServeHostName, serveOrigin } from "../../shared/phoneServe.js"
import { hostFor } from "./privateAddress.js"

// Where the device listener binds, and what Host and Origin its requests must carry. Pure.

export type ListenTarget = { mode: "address"; address: string; port: number } | { mode: "tailscale-serve"; hostName: string; port: number }

export interface DeviceOrigin {
  // The exact Host values a device request may carry.
  hosts: readonly string[]
  // The page's origin: what Origin must be, and the base of pairing links.
  origin: string
  // The cookie gets Secure: the device reaches Got6 over HTTPS.
  secure: boolean
  // For the log: "192.168.1.5:4517" or "studio-pc.tail4c2e.ts.net".
  name: string
}

// The address the socket binds: the private address, or loopback behind Tailscale Serve.
export function bindAddress(target: ListenTarget): string {
  return target.mode === "tailscale-serve" ? "127.0.0.1" : target.address
}

// port: the one actually bound (address mode shows it in Host; serve mode never does).
// Serve mode takes the name alone or with :443, since Tailscale Serve may forward either; nothing else.
export function deviceOrigin(target: ListenTarget, port: number): DeviceOrigin | null {
  if (target.mode === "tailscale-serve") {
    if (!isServeHostName(target.hostName)) return null
    return { hosts: [target.hostName, `${target.hostName}:443`], origin: serveOrigin(target.hostName), secure: true, name: target.hostName }
  }
  const host = hostFor(target.address, port)
  return { hosts: [host], origin: `http://${host}`, secure: false, name: host }
}

// The first free port of the list; null when none is.
export async function pickServePort(ports: readonly number[], free: (port: number) => Promise<boolean>): Promise<number | null> {
  for (const port of ports) if (await free(port)) return port
  return null
}
