import { isRecord } from "../../src/shared/guards.js"
import type { PhoneAccessView, PhoneLeadView } from "../../src/shared/phone.js"
import type { SetupInfo } from "../../src/shared/phoneServe.js"
import { apiFetch } from "./apiFetch.js"
import { type DeviceMe, type DeviceScope, scopeOf } from "./deviceView.js"

// Settings > Phone on the desktop, and the phone page's own calls. Errors come back as the server's short code.
export type PhoneResult<T> = { ok: true; value: T } | { ok: false; error: string; status: number; until?: number; device?: string }

async function call<T>(url: string, method: string, body: unknown, read: (body: unknown) => T | null): Promise<PhoneResult<T>> {
  try {
    const response = await apiFetch(url, { method, cache: "no-store", ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
    const parsed: unknown = response.status === 204 ? null : await response.json().catch(() => null)
    if (!response.ok) {
      const record = isRecord(parsed) ? parsed : {}
      return {
        ok: false,
        status: response.status,
        error: typeof record.error === "string" ? record.error : "unknown",
        ...(typeof record.until === "number" ? { until: record.until } : {}),
        ...(typeof record.device === "string" ? { device: record.device } : {}),
      }
    }
    const value = read(parsed)
    return value === null ? { ok: false, error: "unknown", status: response.status } : { ok: true, value }
  } catch {
    return { ok: false, error: "network", status: 0 }
  }
}

// The server is ours; a light shape check is enough to not crash on an old server.
const accessView = (body: unknown): PhoneAccessView | null => (isRecord(body) && typeof body.on === "boolean" && Array.isArray(body.devices) && Array.isArray(body.addresses) ? (body as unknown as PhoneAccessView) : null)
const nothing = (): object => ({})

export interface PairingStart {
  code: string
  expiresAt: number
  scope: DeviceScope
  // Where the device opens the pairing page, code included; null when there is no address to give.
  pairUrl: string | null
}

// Fields at the top or under "device"; no scope (an older server) reads as Lead only.
export function readMe(body: unknown): DeviceMe | null {
  if (!isRecord(body)) return null
  const at = (key: string): unknown => body[key] ?? (isRecord(body.device) ? body.device[key] : undefined)
  const name = at("name")
  const endsAt = at("endsAt")
  const pairedAt = at("pairedAt")
  if (typeof name !== "string" || typeof endsAt !== "number" || typeof pairedAt !== "number") return null
  return { name, endsAt, pairedAt, scope: scopeOf(at("scope")) }
}

// An older server sends no state, https, phones or host: read as running-or-missing, no extras.
export function readTailscale(body: unknown): SetupInfo | null {
  if (!isRecord(body) || typeof body.found !== "boolean") return null
  const text = (value: unknown): string | null => (typeof value === "string" ? value : null)
  const ips = Array.isArray(body.ips) ? body.ips.filter((ip): ip is string => typeof ip === "string") : []
  const state = body.state === "missing" || body.state === "stopped" || body.state === "running" ? body.state : body.found ? "running" : "missing"
  const phones = Array.isArray(body.phones) ? body.phones.filter(isRecord).map((phone) => ({ name: typeof phone.name === "string" ? phone.name : "phone", online: phone.online === true })) : []
  const host = isRecord(body.host) ? body.host : {}
  const distro = host.distro === "arch" || host.distro === "debian" || host.distro === "fedora" ? host.distro : null
  return {
    found: body.found,
    state,
    https: body.https === true,
    phones,
    dnsName: text(body.dnsName),
    machine: text(body.machine),
    ips,
    host: { platform: typeof host.platform === "string" ? host.platform : "", distro, ufwOn: host.ufwOn === true },
  }
}

// An older server sent "url" instead of "pairUrl".
export function readPairing(body: unknown): PairingStart | null {
  if (!isRecord(body) || typeof body.code !== "string" || typeof body.expiresAt !== "number") return null
  const pairUrl = typeof body.pairUrl === "string" ? body.pairUrl : typeof body.url === "string" ? body.url : null
  return { code: body.code, expiresAt: body.expiresAt, scope: scopeOf(body.scope), pairUrl }
}

export const fetchPhoneAccess = () => call("/api/phone", "GET", undefined, accessView)
export const setPhoneAccess = (on: boolean, address: string | null) => call("/api/phone", "PUT", on ? { on, address } : { on }, accessView)
export const setServeAccess = (hostName: string) => call("/api/phone", "PUT", { on: true, mode: "tailscale-serve", hostName }, accessView)
export const fetchTailscale = () => call("/api/phone/tailscale", "GET", undefined, readTailscale)
export const fetchServeHealth = () => call("/api/phone/health", "GET", undefined, (body) => (isRecord(body) && typeof body.reachable === "boolean" ? { reachable: body.reachable } : null))
export const startPairing = (scope: DeviceScope) => call("/api/phone/pairing", "POST", { scope }, readPairing)
export const setDeviceScope = (id: string, scope: DeviceScope) => call(`/api/phone/devices/${encodeURIComponent(id)}`, "PATCH", { scope }, (body) => (isRecord(body) && isRecord(body.device) ? {} : null))
export const cancelPairing = () => call("/api/phone/pairing", "DELETE", undefined, nothing)
export const removeDevice = (id: string) => call(`/api/phone/devices/${encodeURIComponent(id)}`, "DELETE", undefined, accessView)
export const removeAllDevices = () => call("/api/phone/devices", "DELETE", undefined, accessView)

// The phone's side.
export const pairPhone = (code: string, name: string) => call("/api/phone/pair", "POST", { code, name }, (body) => (isRecord(body) && typeof body.name === "string" ? { name: body.name } : null))
export const fetchMe = () => call("/api/phone/me", "GET", undefined, readMe)
export const fetchPhoneLead = () =>
  call("/api/phone/lead", "GET", undefined, (body) => (isRecord(body) && Array.isArray(body.messages) && Array.isArray(body.decisions) ? ({ ...body, sets: Array.isArray(body.sets) ? body.sets : [] } as unknown as PhoneLeadView) : null))
export const sendToLeadPane = (paneId: string, text: string) => call("/api/messages", "POST", { paneId, text }, nothing)
export const sendLeadJob = (text: string) => call("/api/lead-desk/job", "POST", { text, workspaceId: null }, nothing)
export const answerCard = (id: string, option: number, text: string) => call(`/api/lead-desk/decisions/${encodeURIComponent(id)}/answer`, "POST", { option, text }, nothing)
export const answerCardTyped = (id: string, text: string) => call(`/api/lead-desk/decisions/${encodeURIComponent(id)}/answer`, "POST", { text }, nothing)
export const dismissCard = (id: string) => call(`/api/lead-desk/decisions/${encodeURIComponent(id)}/dismiss`, "POST", undefined, nothing)
