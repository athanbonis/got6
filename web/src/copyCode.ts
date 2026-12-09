// What a code copy button puts on the clipboard, and what it says after.
export type CopyState = "idle" | "copied" | "failed"

const FENCE = /^```[^\n]*\n([\s\S]*?)\n?```\s*$/

// The code as shown: line breaks made plain and, if the whole text is one fenced block, without the fences.
export function codeToCopy(text: string): string {
  const plain = text.replace(/\r\n?/g, "\n")
  const fenced = FENCE.exec(plain)
  return fenced === null ? plain : fenced[1]
}

// Inline code that runs over several lines gets its own copy button.
export function isMultilineCode(text: string): boolean {
  return /\r|\n/.test(text.trim())
}

export function copyHint(platform: string): string {
  return /mac|iphone|ipad/i.test(platform) ? "Press ⌘C" : "Press Ctrl+C"
}

export function copyStatus(state: CopyState, platform: string): string {
  if (state === "copied") return "Copied"
  if (state === "failed") return copyHint(platform)
  return ""
}

// How long "Copied" or the hint stays.
export const COPY_STATUS_MS = 1500
export const COPY_HINT_MS = 4000
