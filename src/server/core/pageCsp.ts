// The app page loads only its own files; images can be blobs of attachments; previews come from the
// preview server on another loopback address (see defaultPreviewHosts). Styles may be inline (the signed-out page).
// Only while voice input is on, or the lead's replies are read with the Kokoro voice (Got6 settings, off by default),
// the speech runtime gets wasm-unsafe-eval (see speechRuntimeOn).
// The model and runtime files are served by this app, so nothing is fetched from elsewhere. No audio is ever sent.
export function pageCsp(voice: boolean): string {
  return [
    "default-src 'self'",
    voice ? "script-src 'self' 'wasm-unsafe-eval'" : "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-src http://127.0.0.1:* http://127.0.0.2:*",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ")
}

export const PAGE_CSP = pageCsp(false)
