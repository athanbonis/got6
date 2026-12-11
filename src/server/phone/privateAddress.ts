import { BlockList, isIP } from "node:net"
import type { NetworkInterfaceInfo } from "node:os"

// Which addresses the phone listener may use. Pure; no network calls.

export type AddressKind = "private" | "cgnat" | "ula" | "link-local" | "loopback" | "wildcard" | "public" | "invalid"

function list(ranges: [string, number, "ipv4" | "ipv6"][]): BlockList {
  const blocks = new BlockList()
  for (const [net, prefix, type] of ranges) blocks.addSubnet(net, prefix, type)
  return blocks
}

const PRIVATE = list([["10.0.0.0", 8, "ipv4"], ["172.16.0.0", 12, "ipv4"], ["192.168.0.0", 16, "ipv4"]])
const CGNAT = list([["100.64.0.0", 10, "ipv4"]])
const ULA = list([["fc00::", 7, "ipv6"]])
const LINK_LOCAL = list([["169.254.0.0", 16, "ipv4"], ["fe80::", 10, "ipv6"]])
const LOOPBACK = list([["127.0.0.0", 8, "ipv4"], ["::1", 128, "ipv6"]])

export function addressKind(address: string): AddressKind {
  const family = isIP(address)
  if (family === 0) return "invalid"
  const type = family === 4 ? "ipv4" : "ipv6"
  if (address === "0.0.0.0" || (type === "ipv6" && /^[0:]+$/.test(address))) return "wildcard"
  // IPv4 inside IPv6 (::ffff:a.b.c.d) is never offered; one plain form per address.
  if (type === "ipv6" && address.includes(".")) return "invalid"
  if (LOOPBACK.check(address, type)) return "loopback"
  if (LINK_LOCAL.check(address, type)) return "link-local"
  if (PRIVATE.check(address, type)) return "private"
  if (CGNAT.check(address, type)) return "cgnat"
  if (ULA.check(address, type)) return "ula"
  return "public"
}

// Only these may get the listener: RFC 1918, CGNAT (Tailscale), IPv6 ULA.
export function isAllowedAddress(address: string): boolean {
  const kind = addressKind(address)
  return kind === "private" || kind === "cgnat" || kind === "ula"
}

// Names of adapters phones usually can't reach.
const VIRTUAL = /vethernet|wsl|docker|virtualbox|vmware|hyper-v|vboxnet|br-|virbr|veth/i
// A CGNAT address is only private on Tailscale; on a carrier's network others may reach it.
const TAILSCALE = /tailscale/i
const CARRIER = "Carrier network address; others on your carrier may reach it. Use only for Tailscale."

export interface AddressChoice {
  address: string
  adapter: string
  kind: AddressKind
  allowed: boolean
  // Why it is odd or refused; null for a plain private address.
  why: string | null
}

const WHY: Partial<Record<AddressKind, string>> = {
  "link-local": "Link-local, no DHCP. Not allowed.",
  loopback: "This computer only. Not allowed.",
  wildcard: "Every address. Never allowed.",
  public: "Public address. Not allowed.",
  invalid: "Not an address Got6 uses.",
}

// The addresses on this machine, with a verdict each, in adapter order within each rank.
export function addressChoices(interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>): AddressChoice[] {
  const rows: AddressChoice[] = []
  for (const [adapter, infos] of Object.entries(interfaces)) {
    for (const info of infos ?? []) {
      if (info.internal) continue
      const address = info.address.split("%")[0] ?? info.address
      const kind = addressKind(address)
      const allowed = kind === "private" || kind === "cgnat" || kind === "ula"
      const carrier = kind === "cgnat" && !TAILSCALE.test(adapter)
      const why = WHY[kind] ?? (carrier ? CARRIER : VIRTUAL.test(adapter) ? "Virtual adapter; phones usually can't reach it." : null)
      rows.push({ address, adapter, kind, allowed, why })
    }
  }
  // Tailscale first, then plain addresses, then the ones with a warning.
  const rank = (row: AddressChoice): number => (row.kind === "cgnat" && row.why === null ? 0 : row.why === null ? 1 : 2)
  return rows.sort((a, b) => rank(a) - rank(b))
}

// The Host header a browser sends for this address and port.
export function hostFor(address: string, port: number): string {
  return isIP(address) === 6 ? `[${address}]:${port}` : `${address}:${port}`
}
