// Addresses where an API entry may use plain http: this computer and home or Tailscale networks, never public ones.

function ipv4(host: string): number[] | null {
  const parts = host.split(".")
  if (parts.length !== 4) return null
  const nums = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN))
  return nums.every((n) => n >= 0 && n <= 255) ? nums : null
}

// A URL hostname (lower case, as URL gives it): 127.x, 10.x, 172.16-31.x, 192.168.x, 100.64/10, localhost, ::1 or *.local.
export function isHomeNetworkHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  if (host === "localhost" || host === "[::1]" || host === "::1") return true
  if (host.length <= 253 && host.endsWith(".local") && /^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(host)) return true
  const ip = ipv4(host)
  if (ip === null) return false
  const [a, b] = ip as [number, number, number, number]
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
}

// True when a key sent to this address would cross a network unencrypted: plain http to anything but this computer.
export function keyCrossesPlainHttp(address: string): boolean {
  let url: URL
  try {
    url = new URL(address.trim())
  } catch {
    return false
  }
  if (url.protocol !== "http:") return false
  const host = url.hostname.toLowerCase()
  return !(host === "localhost" || host === "[::1]" || ipv4(host)?.[0] === 127)
}
