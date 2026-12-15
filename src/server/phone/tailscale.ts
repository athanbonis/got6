import { execFile } from "node:child_process"
import { isRecord } from "../../shared/guards.js"
import { isServeHostName, type TailscaleInfo } from "../../shared/phoneServe.js"

// Read-only look at Tailscale on this PC, to prefill the setup screen. Runs only `tailscale status --json`;
// never `tailscale serve`, `tailscale cert` or anything that changes the network.

export const TAILSCALE_TIMEOUT_MS = 3000
const MAX_OUTPUT = 4 * 1024 * 1024

// Runs `tailscale status --json` and gives its output; throws on any failure.
export type TailscaleStatusRunner = () => Promise<string>

// Installed but not running, signed out, or its output was not understood.
export const NOT_FOUND: TailscaleInfo = { found: false, state: "stopped", https: false, phones: [], dnsName: null, machine: null, ips: [] }
export const MISSING: TailscaleInfo = { ...NOT_FOUND, state: "missing" }

const PHONE_OS = new Set(["ios", "android"])

// Phones and tablets on the account; names only, at most 8.
function phonesOf(peers: unknown): TailscaleInfo["phones"] {
  if (!isRecord(peers)) return []
  return Object.values(peers)
    .filter((peer): peer is Record<string, unknown> => isRecord(peer) && typeof peer.OS === "string" && PHONE_OS.has(peer.OS.toLowerCase()))
    .map((peer) => ({ name: typeof peer.HostName === "string" && peer.HostName !== "" ? peer.HostName.slice(0, 60) : "phone", online: peer.Online === true }))
    .slice(0, 8)
}

export const runTailscaleStatus: TailscaleStatusRunner = () =>
  new Promise((resolve, reject) => {
    execFile("tailscale", ["status", "--json"], { timeout: TAILSCALE_TIMEOUT_MS, maxBuffer: MAX_OUTPUT, windowsHide: true }, (error, stdout) => {
      if (error) reject(error)
      else resolve(String(stdout))
    })
  })

// Running, with Self.DNSName (trailing dot dropped) and Self.TailscaleIPs; anything else is not found.
export function parseTailscaleStatus(text: string): TailscaleInfo {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return NOT_FOUND
  }
  const self = isRecord(raw) && isRecord(raw.Self) ? raw.Self : null
  if (self === null) return NOT_FOUND
  // Installed but stopped or signed out.
  if (isRecord(raw) && typeof raw.BackendState === "string" && raw.BackendState !== "Running") return NOT_FOUND
  const name = typeof self.DNSName === "string" ? self.DNSName.replace(/\.$/, "").toLowerCase() : ""
  const dnsName = isServeHostName(name) ? name : null
  const ips = Array.isArray(self.TailscaleIPs) ? self.TailscaleIPs.filter((ip): ip is string => typeof ip === "string").slice(0, 4) : []
  if (dnsName === null && ips.length === 0) return NOT_FOUND
  const https = isRecord(raw) && Array.isArray(raw.CertDomains) && raw.CertDomains.some((domain) => typeof domain === "string" && domain !== "")
  return { found: true, state: "running", https, phones: phonesOf(isRecord(raw) ? raw.Peer : null), dnsName, machine: dnsName === null ? null : (dnsName.split(".")[0] ?? null), ips }
}

export async function detectTailscale(run: TailscaleStatusRunner): Promise<TailscaleInfo> {
  try {
    return parseTailscaleStatus(await run())
  } catch (error) {
    // No such command: not installed. Anything else (not running, timed out): installed but stopped.
    return isRecord(error) && error.code === "ENOENT" ? MISSING : NOT_FOUND
  }
}

export const PING_TIMEOUT_MS = 4000

// GET <url> through Tailscale Serve to the device listener's ping; true only for { ok: true }.
export type PingFetch = (url: string) => Promise<boolean>

export const pingServe: PingFetch = async (url) => {
  try {
    const response = await fetch(url, { headers: { "x-standup": "1" }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(PING_TIMEOUT_MS) })
    if (!response.ok) return false
    const body: unknown = await response.json()
    return isRecord(body) && body.ok === true
  } catch {
    return false
  }
}
