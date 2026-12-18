import { artifactKindOf } from "./artifactKinds.js"

export type PathIcon = "page" | "md" | "image" | "video" | "folder" | "other"

// A path in a reply as a short label: the last name, with a slash after a folder's. POSIX and Windows paths.
export function pathLabel(path: string): { name: string; icon: PathIcon } {
  const trimmed = path.trim()
  const parts = trimmed.split(/[\\/]+/).filter((part) => part !== "")
  const last = parts[parts.length - 1] ?? trimmed
  const kind = artifactKindOf(trimmed)
  if (kind === "folder") return { name: `${last}/`, icon: "folder" }
  return { name: last, icon: kind ?? "other" }
}

const ICONS: Record<PathIcon, string> = {
  page: "M8 8l-4 4 4 4M16 8l4 4-4 4",
  md: "M6 4h8l4 4v12H6zM9 13h6M9 16h6",
  image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4",
  video: "M5 5h14v14H5zM10 9l5 3-5 3z",
  folder: "M3 7h7l2 2h9v10H3z",
  other: "M6 4h8l4 4v12H6zM14 4v4h4",
}

export function pathIconShape(icon: PathIcon): string {
  return ICONS[icon]
}
