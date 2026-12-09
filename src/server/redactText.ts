const REDACTED = "[redacted]"
const MIN_LENGTH = 4

// Text that may be shown or stored: each given key and any bearer token replaced. Agent-neutral.
export function redactSecrets(text: string, keys: readonly string[]): string {
  let out = text
  for (const key of keys) if (key.length >= MIN_LENGTH) out = out.split(key).join(REDACTED)
  return out.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, `$1${REDACTED}`)
}
