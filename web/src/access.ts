import { SIGNED_OUT_STATUS, SIGNED_OUT_TEXT } from "../../src/shared/signedOut.js"
import { SIGNED_OUT_NOTE } from "./deviceView.js"

// Why the server turned a call away. On the PC a 403 means this page's session is gone.
// On a paired device that is a 401; a 403 there means a device may not do this, and it is still signed in.
export type AccessError = "signed_out" | "refused"

export const REFUSED_TEXT = "This device can't do that. Do it on the PC."

// The server marks the page it serves to devices; it never changes while the page is open.
const devicePage = typeof document !== "undefined" && document.documentElement?.dataset?.got6Mode === "phone"

export const onDevicePage = devicePage

export function accessErrorOf(status: number, onDevice: boolean = devicePage): AccessError | null {
  if (onDevice) return status === 401 ? "signed_out" : status === 403 ? "refused" : null
  return status === SIGNED_OUT_STATUS ? "signed_out" : null
}

export function accessText(onDevice: boolean = devicePage): Record<AccessError, string> {
  return { signed_out: onDevice ? SIGNED_OUT_NOTE : SIGNED_OUT_TEXT, refused: REFUSED_TEXT }
}

export function isAccessError(error: string): error is AccessError {
  return error === "signed_out" || error === "refused"
}

export const ACCESS_TEXT = accessText()
