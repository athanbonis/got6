import { isRecord } from "../../src/shared/guards.js"
import type { PhoneAccessView, PhoneLeadView, PhoneMe } from "../../src/shared/phone.js"
import { apiFetch } from "./apiFetch.js"

// Settings > Phone on the desktop, and the phone page's own calls. Errors come back as the server's short code.
export type PhoneResult<T> = { ok: true; value: T } | { ok: false; error: string; status: number; until?: number }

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

export const fetchPhoneAccess = () => call("/api/phone", "GET", undefined, accessView)
export const setPhoneAccess = (on: boolean, address: string | null) => call("/api/phone", "PUT", on ? { on, address } : { on }, accessView)
export const startPairing = () =>
  call("/api/phone/pairing", "POST", undefined, (body) => (isRecord(body) && typeof body.code === "string" && typeof body.url === "string" && typeof body.expiresAt === "number" ? { code: body.code, url: body.url, expiresAt: body.expiresAt } : null))
export const cancelPairing = () => call("/api/phone/pairing", "DELETE", undefined, nothing)
export const removeDevice = (id: string) => call(`/api/phone/devices/${encodeURIComponent(id)}`, "DELETE", undefined, accessView)
export const removeAllDevices = () => call("/api/phone/devices", "DELETE", undefined, accessView)

// The phone's side.
export const pairPhone = (code: string, name: string) => call("/api/phone/pair", "POST", { code, name }, (body) => (isRecord(body) && typeof body.name === "string" ? { name: body.name } : null))
export const fetchMe = () =>
  call("/api/phone/me", "GET", undefined, (body): PhoneMe | null => (isRecord(body) && typeof body.name === "string" && typeof body.endsAt === "number" && typeof body.pairedAt === "number" ? { name: body.name, scope: body.scope === "full" ? "full" : "lead", endsAt: body.endsAt, pairedAt: body.pairedAt } : null))
export const fetchPhoneLead = () =>
  call("/api/phone/lead", "GET", undefined, (body) => (isRecord(body) && Array.isArray(body.messages) && Array.isArray(body.decisions) ? (body as unknown as PhoneLeadView) : null))
export const sendToLeadPane = (paneId: string, text: string) => call("/api/messages", "POST", { paneId, text }, nothing)
export const sendLeadJob = (text: string) => call("/api/lead-desk/job", "POST", { text, workspaceId: null }, nothing)
export const answerCard = (id: string, option: number, text: string) => call(`/api/lead-desk/decisions/${encodeURIComponent(id)}/answer`, "POST", { option, text }, nothing)
export const answerCardTyped = (id: string, text: string) => call(`/api/lead-desk/decisions/${encodeURIComponent(id)}/answer`, "POST", { text }, nothing)
export const dismissCard = (id: string) => call(`/api/lead-desk/decisions/${encodeURIComponent(id)}/dismiss`, "POST", undefined, nothing)
