// Pure helpers for the Markdown preview chip and modal.

export type MdState =
  | { kind: "checking" }
  | { kind: "ready"; bytes: number }
  | { kind: "not_found" }
  | { kind: "too_large"; bytes: number | null }
  // Not allowed, or the check failed: no chip, the path stays a plain path link.
  | { kind: "hidden" }

export type MdContent = { kind: "text"; text: string } | { kind: "not_found" } | { kind: "too_large"; bytes: number | null } | { kind: "failed" }

function bytesOf(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null
}

export function mdStateFrom(body: unknown): MdState {
  if (typeof body !== "object" || body === null) return { kind: "hidden" }
  const record = body as Record<string, unknown>
  if (record.error === "not_found") return { kind: "not_found" }
  if (record.error === "too_large") return { kind: "too_large", bytes: bytesOf(record.bytes) }
  const bytes = bytesOf(record.bytes)
  return record.error === undefined && bytes !== null ? { kind: "ready", bytes } : { kind: "hidden" }
}

export function mdContentFrom(body: unknown): MdContent {
  if (typeof body !== "object" || body === null) return { kind: "failed" }
  const record = body as Record<string, unknown>
  if (record.error === "not_found") return { kind: "not_found" }
  if (record.error === "too_large") return { kind: "too_large", bytes: bytesOf(record.bytes) }
  return typeof record.text === "string" ? { kind: "text", text: record.text } : { kind: "failed" }
}

const MAX_MD_CHIPS = 4

// One chip per file, in text order, at most four.
export function mdChipPaths(links: readonly { path: string }[]): string[] {
  return [...new Set(links.map((link) => link.path))].slice(0, MAX_MD_CHIPS)
}

export function mdContentMessage(content: Exclude<MdContent, { kind: "text" }>): string {
  switch (content.kind) {
    case "not_found":
      return "Not found"
    case "too_large":
      return "Too large to preview (over 1 MB). Open it in your editor instead."
    case "failed":
      return "Couldn't load this file"
  }
}
