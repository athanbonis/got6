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

// On Linux `tailscale serve` needs root unless an operator was set, so the command carries sudo there.
export function serveCommand(port: number, platform: string = ""): string {
  return `${platform === "linux" ? "sudo " : ""}tailscale serve --bg http://127.0.0.1:${port}`
}

export function serveOrigin(hostName: string): string {
  return `https://${hostName}`
}

// What the setup screen learns from `tailscale status --json`.
export interface TailscaleInfo {
  // Running and signed in.
  found: boolean
  // missing: no `tailscale` command; stopped: installed but not running or signed out.
  state: "missing" | "stopped" | "running"
  // HTTPS certificates are on for this tailnet (status lists cert domains).
  https: boolean
  // Phones and tablets on the same Tailscale account, to show that one joined.
  phones: Array<{ name: string; online: boolean }>
  // "studio-pc.tail4c2e.ts.net"; null when not found or not a .ts.net name.
  dnsName: string | null
  // "studio-pc": the first label.
  machine: string | null
  ips: string[]
}

// What the setup screen needs to know about this PC to show the right commands. Read-only facts.
export interface HostSetup {
  platform: string
  // Linux family from /etc/os-release; null elsewhere or unknown.
  distro: "arch" | "debian" | "fedora" | null
  // ufw is turned on (/etc/ufw/ufw.conf says ENABLED=yes): other devices can't reach a plain port until allowed.
  ufwOn: boolean
}

export const TAILSCALE_DOWNLOAD = "https://tailscale.com/download"
export const TAILSCALE_ADMIN_DNS = "https://login.tailscale.com/admin/dns"

// The one command that installs, starts and signs in Tailscale; null where the app is downloaded instead.
export function installCommand(host: HostSetup): string | null {
  if (host.platform !== "linux") return null
  if (host.distro === "arch") return "sudo pacman -S --needed tailscale && sudo systemctl enable --now tailscaled && sudo tailscale up"
  return "curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up"
}

// Installed but not running or signed out.
export function startCommand(host: HostSetup): string | null {
  return host.platform === "linux" ? "sudo systemctl enable --now tailscaled && sudo tailscale up" : null
}

// The ufw rule that lets devices on the chosen address's network reach the port. null: none needed or not known.
export function firewallCommand(host: HostSetup, address: string, port: number): string | null {
  if (!host.ufwOn) return null
  const parts = address.split(".").map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null
  const [a, b] = parts as [number, number, number, number]
  if (a === 100 && b >= 64 && b <= 127) return `sudo ufw allow in on tailscale0 to any port ${port} proto tcp`
  return `sudo ufw allow from ${parts.slice(0, 3).join(".")}.0/24 to any port ${port} proto tcp`
}

// GET /api/phone/tailscale: Tailscale on this PC and the facts for its commands.
export type SetupInfo = TailscaleInfo & { host: HostSetup }
