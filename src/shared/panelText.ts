import { withoutHidden } from "./hiddenText.js"

// One plain line: whitespace runs made one space, then controls, bidi overrides and zero-width characters dropped.
export function plainLine(value: string, max: number): string {
  const line = withoutHidden(value.replace(/\s+/g, " ")).replace(/ {2,}/g, " ").trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

// https links only, without a user or password in them.
export function httpsLink(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2000) return null
  try {
    const url = new URL(value)
    return url.protocol === "https:" && url.username === "" && url.password === "" ? url.href : null
  } catch {
    return null
  }
}
