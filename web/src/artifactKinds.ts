// Pure helpers for what a path in a reply names, and what a phone can open of it.

export type ArtifactKind = "page" | "md" | "image" | "video" | "folder"

const KINDS: ReadonlyArray<[RegExp, ArtifactKind]> = [
  [/\.html?$/i, "page"],
  [/\.md$/i, "md"],
  [/\.(?:png|jpe?g|webp|gif)$/i, "image"],
  [/\.(?:mp4|m4v|webm)$/i, "video"],
]

// A path ending in a slash is a folder. One with no dot in its last name may be one too (the server decides).
// Any other file type is not something a phone opens.
export function artifactKindOf(path: string): ArtifactKind | null {
  const trimmed = path.trim()
  if (/[\\/]$/.test(trimmed)) return "folder"
  for (const [pattern, kind] of KINDS) if (pattern.test(trimmed)) return kind
  const name = trimmed.split(/[\\/]/).pop() ?? ""
  return name !== "" && !name.includes(".") ? "folder" : null
}

export type FolderEntry = { name: string; kind: ArtifactKind; path: string; bytes: number }

export type ArtifactState =
  | { kind: "checking" }
  | { kind: "video"; url: string; bytes: number }
  | { kind: "folder"; entries: FolderEntry[]; more: boolean }
  | { kind: "not_found" }
  // Outside the folders Got6 previews: an off chip says so.
  | { kind: "not_allowed" }
  // The check failed: no chip, the path stays a plain path.
  | { kind: "hidden" }

const ENTRY_KINDS: ReadonlySet<string> = new Set(["folder", "page", "md", "image", "video"])

function entriesFrom(value: unknown): FolderEntry[] {
  if (!Array.isArray(value)) return []
  const entries: FolderEntry[] = []
  for (const item of value as unknown[]) {
    if (typeof item !== "object" || item === null) continue
    const { name, kind, path, bytes } = item as Record<string, unknown>
    if (typeof name !== "string" || typeof path !== "string" || typeof kind !== "string" || !ENTRY_KINDS.has(kind)) continue
    entries.push({ name, kind: kind as ArtifactKind, path, bytes: typeof bytes === "number" && Number.isFinite(bytes) && bytes >= 0 ? bytes : 0 })
  }
  return entries
}

// The video link is only ever a path on the app's own listener (/p/<token>/...), never another address.
export function videoUrlOk(url: string): boolean {
  return /^\/p\/[A-Za-z0-9_-]{22}\/[^\s\\]+$/.test(url) && !url.includes("..")
}

export function artifactStateFrom(body: unknown): ArtifactState {
  if (typeof body !== "object" || body === null) return { kind: "hidden" }
  const record = body as Record<string, unknown>
  if (record.error === "not_found") return { kind: "not_found" }
  if (record.error === "not_allowed") return { kind: "not_allowed" }
  if (record.error !== undefined) return { kind: "hidden" }
  if (record.kind === "video" && typeof record.url === "string" && videoUrlOk(record.url)) {
    return { kind: "video", url: record.url, bytes: typeof record.bytes === "number" ? record.bytes : 0 }
  }
  if (record.kind === "folder") return { kind: "folder", entries: entriesFrom(record.entries), more: record.more === true }
  return { kind: "hidden" }
}

export function itemsText(count: number): string {
  return count === 1 ? "1 item" : `${count} items`
}
