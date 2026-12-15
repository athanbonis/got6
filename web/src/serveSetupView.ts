import type { PhoneAccessView } from "../../src/shared/phone.js"
import { cleanServeHostName, firewallCommand, type HostSetup, installCommand, isServeHostName, serveCommand, serveOrigin, type SetupInfo, startCommand, TAILSCALE_ADMIN_DNS, TAILSCALE_DOWNLOAD, type TailscaleInfo } from "../../src/shared/phoneServe.js"

// Settings > Devices > Setup for Tailscale HTTPS: text and states only. No fetches here.

export const SERVE_CHECK_MS = 4000

export const MODE_LABEL = { address: "At home (same Wi-Fi)", "tailscale-serve": "From anywhere (Tailscale)" } as const

// A step's way forward: a command to paste, or a page to open.
export type StepHelp = { command: string | null; link: { href: string; text: string } | null }
const NO_HELP: StepHelp = { command: null, link: null }

// Step 1, from `tailscale status --json`. null: still looking. Missing or stopped: the command for this PC, or the download page.
export function tailscaleStep(info: SetupInfo | null): { done: boolean; title: string; line: string } & StepHelp {
  if (info === null) return { done: false, title: "Looking for Tailscale…", line: "", ...NO_HELP }
  if (info.state === "missing") {
    const command = installCommand(info.host)
    if (command !== null) return { done: false, title: "Install Tailscale on this PC", line: "Paste this in a terminal, then sign in with the link it prints. Got6 notices by itself.", command, link: null }
    return { done: false, title: "Install Tailscale on this PC", line: "Download it, open it and sign in. Got6 notices by itself.", command: null, link: { href: TAILSCALE_DOWNLOAD, text: "Download Tailscale" } }
  }
  if (!info.found) {
    const command = startCommand(info.host)
    return { done: false, title: "Tailscale is installed but not on", line: command !== null ? "Start it and sign in:" : "Open the Tailscale app and sign in.", command, link: null }
  }
  const parts = [info.machine, info.ips.find((ip) => ip.includes(".")) ?? info.ips[0]].filter((part): part is string => typeof part === "string" && part !== "")
  return { done: true, title: "Tailscale is on this PC", line: parts.join(" · "), ...NO_HELP }
}

// Step 2: the name typed or found. Prefilled from the saved one, then from Tailscale. HTTPS certificates off: the admin page.
export function nameStep(typed: string, info: TailscaleInfo | null): { done: boolean; name: string | null; line: string; link: StepHelp["link"] } {
  const name = cleanServeHostName(typed)
  const certs = info?.found === true && !info.https ? { href: TAILSCALE_ADMIN_DNS, text: "Turn on HTTPS certificates" } : null
  const certsLine = "Turn on HTTPS certificates (one switch at the bottom of the DNS page), then come back."
  if (name === "") return { done: false, name: null, line: info?.found === true ? certsLine : "This PC's name ending in .ts.net.", link: certs }
  if (!isServeHostName(name)) return { done: false, name: null, line: "Use this PC's full name, like studio-pc.tail4c2e.ts.net.", link: null }
  if (certs !== null) return { done: false, name, line: certsLine, link: certs }
  return { done: true, name, line: `${info?.dnsName === name ? "Found" : "Using"}: ${name}`, link: null }
}

export function prefillName(view: Pick<PhoneAccessView, "hostName">, info: TailscaleInfo | null): string {
  return view.hostName ?? info?.dnsName ?? ""
}

// Step 3: the command, once the name is saved and the port is known.
export function commandStep(view: Pick<PhoneAccessView, "on" | "mode" | "hostName" | "port">, platform = ""): string | null {
  return view.on && view.mode === "tailscale-serve" && view.hostName !== null && view.port !== null ? serveCommand(view.port, platform) : null
}

// Step 4: the phone needs Tailscale too, signed in to the same account. Done once one is online.
export function phoneStep(info: TailscaleInfo | null): { done: boolean; line: string } {
  const online = info?.phones.find((phone) => phone.online) ?? null
  if (online !== null) return { done: true, line: `${online.name} is on your Tailscale.` }
  return { done: false, line: "Scan this with your phone's camera, install Tailscale and sign in with the same account." }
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

// At home: when ufw is on, the rule that lets devices on this network reach Got6. The device listener uses the
// desk's own port, so it is known before anything listens. null: not needed or not known.
export function firewallStep(address: string | null, port: number, host: HostSetup | null): string | null {
  if (address === null || host === null || !Number.isInteger(port) || port <= 0) return null
  return firewallCommand(host, address, port)
}
