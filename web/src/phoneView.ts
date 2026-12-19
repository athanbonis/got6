import type { PhoneAccessView, PhoneAddressRow, PhoneDeviceRow, PhoneLeadView } from "../../src/shared/phone.js"
import type { PhoneMode } from "../../src/shared/phoneServe.js"
import { aboutCardPrefix } from "../../src/shared/leadDesk.js"

// Text and small decisions for the phone page and Settings > Phone. No fetches here.

export const PLAIN_HTTP_WARNING = "Plain HTTP: anyone on this network could read or change what you send. Use it only on a network you trust."
export const PHONE_HTTP_SHORT = "Not secure: plain HTTP on this network"

// Behind Tailscale HTTPS the page is secure; the warning is for plain HTTP only.
export function showsHttpWarning(protocol: string): boolean {
  return protocol !== "https:"
}
export const NO_VOICE_HINT = "Voice is off on phones. Your keyboard's dictation still works."

const CODE_CHARS = /[^ABCDEFGHJKMNPQRSTUVWXYZ23456789]/g

// The code from a QR link ("#pair=AB3D-7KQX"); null when the link has none.
export function pairCodeFromHash(hash: string): string | null {
  const match = /(?:^#|&)pair=([^&]*)/.exec(hash)
  if (!match) return null
  const code = cleanCode(decodeURIComponent(match[1] ?? ""))
  return code === "" ? null : code
}

// What someone typed: upper case, no spaces or dashes, only characters a code can have.
export function cleanCode(text: string): string {
  return text.toUpperCase().replace(CODE_CHARS, "").slice(0, 8)
}

// Shown as two groups of four, easier to read across a room.
export function codeForDisplay(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)} ${code.slice(4)}` : code
}

export function pairErrorText(error: string, details: { until?: number }, now: number): string {
  if (error === "wrong_code") return "Wrong or expired code. Check it, or start pairing again on the computer."
  if (error === "paused") return `Too many wrong codes. Try again in ${minutesText((details.until ?? now) - now)}.`
  if (error === "too_many") return "Too many tries. Wait a minute."
  if (error === "forbidden") return "This address isn't the one Got6 listens on. Open the link from the QR code."
  return "Could not reach Got6. Check you're on the same network."
}

export function minutesText(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000))
  return minutes === 1 ? "a minute" : `${minutes} minutes`
}

// "1:42" for a pairing countdown; "0:00" once it ran out.
export function countdownText(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

// How long a phone stays signed in without use, for the phone and the devices list.
export function sessionLeftText(endsAt: number, now: number): string {
  const ms = endsAt - now
  if (ms <= 0) return "signed out"
  const hours = Math.floor(ms / 3_600_000)
  if (hours >= 24) return `${Math.floor(hours / 24)} d left`
  if (hours >= 1) return `${hours} h left`
  return `${Math.max(1, Math.round(ms / 60_000))} min left`
}

// A running lead gets a normal message; otherwise the job route saves it and starts the lead, like the desktop.
export function sendRoute(view: PhoneLeadView | null): { kind: "message"; paneId: string } | { kind: "job" } {
  return view?.lead?.running === true ? { kind: "message", paneId: view.lead.paneId } : { kind: "job" }
}

// The first address a person most likely wants: allowed ones only, in the server's order.
export function defaultAddress(rows: readonly PhoneAddressRow[], saved: string | null): string | null {
  if (saved !== null && rows.some((row) => row.address === saved && row.allowed)) return saved
  return rows.find((row) => row.allowed)?.address ?? null
}

// While device access is on, another pick waits for a button: moving closes the old address, and a device's
// sign-in belongs to the address it paired on. Null when off, or when the pick is what is in use.
export type MoveStep = { line: string; action: "switch" | "setup" | null }

export function moveStep(view: Pick<PhoneAccessView, "on" | "mode" | "address" | "hostName" | "devices">, mode: PhoneMode, address: string | null): MoveStep | null {
  if (!view.on || (mode === view.mode && (mode === "tailscale-serve" || address === view.address))) return null
  if (mode === "address" && address === null) return { line: "Not in use yet: no private address to switch to.", action: null }
  const action = mode === "tailscale-serve" && view.hostName === null ? "setup" : "switch"
  const old = view.mode === "tailscale-serve" ? view.hostName : view.address
  const again = view.devices.length === 0 ? "" : " Paired devices then open the new address and pair again."
  return { line: `Not in use yet. ${action === "setup" ? "Finishing Setup" : "Switching"} closes ${old ?? "the old address"}.${again}`, action }
}

export function turnOnErrorText(error: string): string {
  if (error === "bad_address") return "That address can't be used. Pick a private one."
  if (error === "not_here") return "That address is not on this computer now."
  if (error === "in_use") return "Something else already listens there."
  if (error === "bad_host_name") return "That name can't be used. Use this PC's name ending in .ts.net."
  return "Could not turn phone access on. Try again."
}

// A short name for this phone, which the owner sees in Settings; editable before pairing.
export function guessDeviceName(userAgent: string): string {
  if (/iPhone/.test(userAgent)) return "iPhone"
  if (/iPad/.test(userAgent)) return "iPad"
  const android = /Android[^;]*;\s*([^;)]+?)(?:\s+Build|\))/.exec(userAgent)
  if (android?.[1] && android[1].trim() !== "K") return android[1].trim().slice(0, 40)
  if (/Android/.test(userAgent)) return "Android phone"
  return "Phone"
}

// What the owner's message box holds after "Other…": the card's question in front, text already typed kept.
export function aboutPrefix(current: string, title: string): string {
  const head = aboutCardPrefix(title)
  return current.trim() === "" ? head : `${head}${current}`
}

export const ACTIVE_WITHIN_MS = 15 * 60_000

// Active: used in the last 15 minutes. Idle: signed in but quiet.
export function deviceState(device: Pick<PhoneDeviceRow, "lastSeen">, now: number): "Active" | "Idle" {
  return now - device.lastSeen <= ACTIVE_WITHIN_MS ? "Active" : "Idle"
}

export type AddressPill = { text: "Private" | "Odd" | "Not allowed"; tone: "available" | "needs_sign_in" | "not_available" }

// The pill on an address row: not allowed ones say so; allowed ones the server warned about are "Odd".
export function addressPill(row: Pick<PhoneAddressRow, "allowed" | "why">): AddressPill {
  if (!row.allowed) return { text: "Not allowed", tone: "not_available" }
  if (row.why !== null) return { text: "Odd", tone: "needs_sign_in" }
  return { text: "Private", tone: "available" }
}
