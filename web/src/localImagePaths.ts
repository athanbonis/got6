// Pure helpers for pictures a reply names by path.
import { fileNameOf } from "./htmlPreview.js"

export const MAX_LOCAL_IMAGES = 4

// One thumbnail per path, in text order, at most four. Only the agents' and lead's own text: the owner's is left alone.
export function localImagePaths(links: readonly { path: string }[], fromOwner: boolean): string[] {
  if (fromOwner) return []
  return [...new Set(links.map((link) => link.path))].slice(0, MAX_LOCAL_IMAGES)
}

// "show": the image; "none": refused for good, so shown as nothing and kept for the page; "retry": may change (the file may
// not be written yet), shown as nothing and asked again next time.
export type LocalImageAnswer = "show" | "none" | "retry"

export function localImageAnswer(status: number, contentType: string | null): LocalImageAnswer {
  if (status === 200) return contentType !== null && /^image\/(png|jpeg|gif|webp)$/.test(contentType.split(";")[0].trim().toLowerCase()) ? "show" : "none"
  // Not allowed, too large, not an image, or on the PC only.
  if (status === 403 || status === 413 || status === 415 || status === 409) return "none"
  return "retry"
}

// The file name is the label and the alt text.
export function localImageLabel(path: string): string {
  return fileNameOf(path)
}
