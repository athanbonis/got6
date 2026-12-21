import type { DeviceScope, PhoneAccessView, PhoneDeviceRow, PhoneMe } from "../../src/shared/phone.js"
import type { PhoneResult } from "./phoneApi.js"
import { ACTIVE_WITHIN_MS, cleanCode, pairCodeFromHash, pairErrorText } from "./phoneView.js"

// Text and small decisions for Settings > Devices and a device's own page. No fetches here.

// Full: the whole app. Lead only: the Lead's chat and its cards.
export type { DeviceScope }
export type DeviceRow = PhoneDeviceRow
export type DeviceMe = PhoneMe

// Anything else, or nothing (an older server), is the narrower one.
export function scopeOf(value: unknown): DeviceScope {
  return value === "full" ? "full" : "lead"
}

export const SCOPES: readonly DeviceScope[] = ["full", "lead"]

export const SCOPE_LABEL: Record<DeviceScope, string> = { full: "Full access", lead: "Lead only" }

// One line under the scope switch in Add device.
export function scopeText(scope: DeviceScope): string {
  if (scope === "full") return "Full access: every project, agent and the Lead, including Allow and Deny. Stays signed in 7 days idle, 30 days at most."
  return 'Lead only: the Lead\'s chat, its Decision cards and "Where we stand". Stays signed in 4 hours idle, 7 days at most.'
}

// Shown before a Full access code exists, and before a device is raised to Full access.
export const FULL_ACCESS_WARNING = "A Full access device can run commands on this PC, as you. Anyone holding it can too. Only give it to a device you own and keep locked."

// Only a raise to Full access asks first; taking access away never does.
export function asksBeforeScope(from: DeviceScope, to: DeviceScope): boolean {
  return from !== "full" && to === "full"
}

// The device's own words once it paired.
export function pairedText(name: string, scope: DeviceScope): string {
  return scope === "full" ? `${name} has full access to Got6.` : `${name} can reach the Lead on Got6.`
}

// The line on a device once it paired.
export function signedInText(scope: DeviceScope): string {
  return scope === "full" ? "Signed in for up to 30 days." : "Signed in for up to 7 days."
}

// What a device page shows after GET /api/phone/me.
export type DeviceScreen = { kind: "full" } | { kind: "lead" } | { kind: "pair"; note: string | null }

export function deviceScreen(me: PhoneResult<DeviceMe>, now: number): DeviceScreen {
  if (me.ok) return { kind: scopeOf(me.value.scope) }
  return { kind: "pair", note: me.error === "signed_out" ? null : pairErrorText(me.error, me, now) }
}

export const SIGNED_OUT_NOTE = "You're signed out. Pair again from the computer."

// A 401 while in use signs the page out; while pairing, the pair screen handles its own errors.
export function afterUnauthorized(screen: DeviceScreen | { kind: string }): DeviceScreen | null {
  return screen.kind === "full" || screen.kind === "lead" ? { kind: "pair", note: SIGNED_OUT_NOTE } : null
}

// A refused call in the whole app: if the computer took this device down to Lead only, show the Lead's page.
// Anything else (still full, or the check failed) keeps the app; a 401 signs out on its own.
export function afterScopeCheck(screen: DeviceScreen | { kind: string }, me: PhoneResult<DeviceMe>): DeviceScreen | null {
  return screen.kind === "full" && me.ok && scopeOf(me.value.scope) === "lead" ? { kind: "lead" } : null
}

// A QR link opens /pair#CODE; older links used #pair=CODE on any path. A broken link gives no code.
export function pairCodeFromLocation(pathname: string, hash: string): string | null {
  try {
    const old = pairCodeFromHash(hash)
    if (old !== null) return old
    if (!/\/pair\/?$/.test(pathname)) return null
    const code = cleanCode(decodeURIComponent(hash.replace(/^#/, "")))
    return code === "" ? null : code
  } catch {
    return null
  }
}

// "http://192.168.1.5:4517/pair#AB3D7KQX" -> "192.168.1.5:4517/pair": what the person types on the device.
export function pairAddress(pairUrl: string): string {
  return (pairUrl.split("#")[0] ?? pairUrl).replace(/^https?:\/\//, "")
}

// "Works once · ends in 1:42"; once it ran out, it says so.
export function codeLeftText(expiresAt: number, now: number): string {
  const ms = expiresAt - now
  if (ms <= 0) return "This code ran out. Make a new one."
  const seconds = Math.ceil(ms / 1000)
  return `Works once · ends in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

// "Dec 14"
export function shortDate(at: number, locale?: string): string {
  return new Date(at).toLocaleDateString(locale, { month: "short", day: "numeric" })
}

// "Active now", "Last seen 5 min ago", "Last seen 2 h ago", "Last seen 3 d ago".
export function lastSeenText(lastSeen: number, now: number): string {
  const ms = now - lastSeen
  if (ms <= ACTIVE_WITHIN_MS) return "Active now"
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 60) return `Last seen ${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `Last seen ${hours} h ago`
  return `Last seen ${Math.floor(hours / 24)} d ago`
}

// The line under a device's name in Settings.
export function deviceLine(device: Pick<DeviceRow, "lastSeen" | "pairedAt" | "endsAt" | "lastIp">, now: number, locale?: string): string {
  const parts = [lastSeenText(device.lastSeen, now), `from ${device.lastIp}`, `paired ${shortDate(device.pairedAt, locale)}`]
  parts.push(device.endsAt > now ? `signed in until ${shortDate(device.endsAt, locale)}` : "signed out")
  return parts.join(" · ")
}

// While Add device shows a code: a new device means it worked; the server dropping the code or the clock means it ended.
export function pairingOutcome(pairing: { expiresAt: number; before: readonly string[] }, view: Pick<PhoneAccessView, "devices" | "pairing">, now: number): "paired" | "ended" | "open" {
  if (view.devices.some((device) => !pairing.before.includes(device.id))) return "paired"
  if (view.pairing?.expiresAt !== pairing.expiresAt || now >= pairing.expiresAt) return "ended"
  return "open"
}
