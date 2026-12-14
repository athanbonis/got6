import type { PhoneAccessView } from "../../src/shared/phone.js"
import { cleanServeHostName, isServeHostName, serveCommand, serveOrigin, type TailscaleInfo } from "../../src/shared/phoneServe.js"

// Settings > Devices > Setup for Tailscale HTTPS: text and states only. No fetches here.

export const SERVE_CHECK_MS = 4000

export const MODE_LABEL = { address: "Local network address", "tailscale-serve": "Tailscale HTTPS" } as const

// Step 1, from `tailscale status --json`. null: still looking.
export function tailscaleStep(info: TailscaleInfo | null): { done: boolean; title: string; line: string } {
  if (info === null) return { done: false, title: "Looking for Tailscale…", line: "" }
  if (!info.found) return { done: false, title: "Tailscale not found on this PC", line: "Install Tailscale, sign in, then check again." }
  const parts = [info.machine, info.ips.find((ip) => ip.includes(".")) ?? info.ips[0]].filter((part): part is string => typeof part === "string" && part !== "")
  return { done: true, title: "Tailscale is on this PC", line: parts.join(" · ") }
}

// Step 2: the name typed or found. Prefilled from the saved one, then from Tailscale.
export function nameStep(typed: string, info: TailscaleInfo | null): { done: boolean; name: string | null; line: string } {
  const name = cleanServeHostName(typed)
  const missing = "(turn on HTTPS certificates in the Tailscale admin if this is missing)"
  if (name === "") return { done: false, name: null, line: info?.found === true ? `No name found ${missing}` : "This PC's name ending in .ts.net." }
  if (!isServeHostName(name)) return { done: false, name: null, line: "Use this PC's full name, like studio-pc.tail4c2e.ts.net." }
  return { done: true, name, line: `${info?.dnsName === name ? "Found" : "Using"}: ${name} ${missing}` }
}

export function prefillName(view: Pick<PhoneAccessView, "hostName">, info: TailscaleInfo | null): string {
  return view.hostName ?? info?.dnsName ?? ""
}

// Step 3: the command, once the name is saved and the port is known.
export function commandStep(view: Pick<PhoneAccessView, "on" | "mode" | "hostName" | "port">): string | null {
  return view.on && view.mode === "tailscale-serve" && view.hostName !== null && view.port !== null ? serveCommand(view.port) : null
}

// The live line under the command. null health: not checked yet.
export type ReachState = { tone: "waiting" | "ok"; text: string }

export function reachLine(hostName: string, health: { reachable: boolean } | null): ReachState {
  const origin = serveOrigin(hostName)
  return health?.reachable === true ? { tone: "ok", text: `${origin} answers.` } : { tone: "waiting", text: `Waiting for ${origin} to answer…` }
}

// The name is saved and differs from what is typed: "Use this name" is offered.
export function nameChanged(view: Pick<PhoneAccessView, "on" | "mode" | "hostName">, name: string | null): boolean {
  return name !== null && !(view.on && view.mode === "tailscale-serve" && view.hostName === name)
}
