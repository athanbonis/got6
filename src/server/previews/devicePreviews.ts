// Previews for pages on another device. The preview listener is on a loopback address the device cannot reach.
// With a public preview origin the owner set up (a proxy to the preview listener), the device opens previews there, on their own origin.
// Without one, the device gets them from its own listener under /p/<token>/ (devicePreviewRoute.ts): the page runs in a sandboxed frame
// with no origin of its own, so it can't reach the app.

export interface DevicePreviewConfig {
  // Where a device reaches the preview listener, e.g. "https://pc.example.ts.net:8443". Unset: no previews on devices.
  publicOrigin: string | null
  // The device page's origin when it is not the device listener's own, e.g. behind the same proxy.
  frameAncestor: string | null
}

export const NO_DEVICE_PREVIEWS: DevicePreviewConfig = { publicOrigin: null, frameAncestor: null }

// An http(s) origin and nothing else (no path, query, hash or user); null for anything else.
export function parseOrigin(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 300) return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") return null
  if (url.pathname !== "/" || !/^https?:\/\/[^/]+\/?$/i.test(value)) return null
  return url.origin
}

// Both values checked; a bad one counts as unset. The public origin must be https (the page takes no other)
// and never the device page's own origin, so a preview never shares the app's origin.
export function checkedConfig(config: DevicePreviewConfig): DevicePreviewConfig {
  const frameAncestor = parseOrigin(config.frameAncestor)
  const origin = parseOrigin(config.publicOrigin)
  const publicOrigin = origin !== null && origin.startsWith("https://") && origin !== frameAncestor ? origin : null
  return { publicOrigin, frameAncestor }
}

// Who may frame a preview: the app's own origins, and the device page only when devices get previews.
export function previewFrameAncestors(own: readonly string[], config: DevicePreviewConfig, deviceOrigin: string | null): string[] {
  const checked = checkedConfig(config)
  if (checked.publicOrigin === null) return [...own]
  const extra = [deviceOrigin, checked.frameAncestor].filter((origin): origin is string => origin !== null)
  return [...new Set([...own, ...extra])]
}

// The Host values the preview listener answers: its own, and the public origin's host when set.
export function previewHostAllowed(host: string | undefined, own: string, config: DevicePreviewConfig): boolean {
  if (host === undefined) return false
  if (host === own) return true
  const origin = checkedConfig(config).publicOrigin
  return origin !== null && host === new URL(origin).host
}

// The device page may frame the public preview origin and nothing else beyond its own CSP.
export function deviceFrameSources(config: DevicePreviewConfig): string[] {
  const origin = checkedConfig(config).publicOrigin
  return origin === null ? [] : [origin]
}

// The preview link for a device: the loopback link's path on the public origin, or just the path (on the device's own listener) when none is set.
export function devicePreviewUrl(loopbackUrl: string, config: DevicePreviewConfig): string {
  const origin = checkedConfig(config).publicOrigin
  const url = new URL(loopbackUrl)
  return origin === null ? url.pathname : `${origin}${url.pathname}`
}
