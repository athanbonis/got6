import { SIGNED_OUT_TEXT } from "../../src/shared/signedOut.js"

export const ENGINE_DOWN_TEXT = "The engine is not running"

export function bannerText({ signedOut, reachable, engineUp }: { signedOut: boolean; reachable: boolean; engineUp: boolean }): string | null {
  if (signedOut) return SIGNED_OUT_TEXT
  if (!reachable) return "Can't reach Got6. Retrying…"
  return engineUp ? null : ENGINE_DOWN_TEXT
}
