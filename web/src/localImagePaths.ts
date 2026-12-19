// Pure helpers for pictures a reply names by path.
import { fileNameOf } from "./htmlPreview.js"

export const MAX_LOCAL_IMAGES = 4

// Every picture path, once each, in text order. Only the agents' and lead's own text: the owner's is left alone.
export function allLocalImagePaths(links: readonly { path: string }[], fromOwner: boolean): string[] {
  if (fromOwner) return []
  return [...new Set(links.map((link) => link.path))]
}

// One thumbnail per path, in text order, at most four.
export function localImagePaths(links: readonly { path: string }[], fromOwner: boolean): string[] {
  return allLocalImagePaths(links, fromOwner).slice(0, MAX_LOCAL_IMAGES)
}

// How many pictures the thumbnails leave out, for the "+N" on the last one.
export function hiddenImageCount(links: readonly { path: string }[], fromOwner: boolean): number {
  return Math.max(0, allLocalImagePaths(links, fromOwner).length - MAX_LOCAL_IMAGES)
}

// "show": the image; "none": refused for good, so shown as nothing and kept for the page; "retry": may change (the file may
// not be written yet), shown as nothing and asked again next time.
export type LocalImageAnswer = "show" | "none" | "retry"

// Only 403 means the picture is outside the folders Got6 shows; its thumbnail becomes an off chip that says so.
export function isOutsideFolders(status: number): boolean {
  return status === 403
}

export function localImageAnswer(status: number, contentType: string | null): LocalImageAnswer {
  if (status === 200) return contentType !== null && /^image\/(png|jpeg|gif|webp)$/.test(contentType.split(";")[0].trim().toLowerCase()) ? "show" : "none"
  // Not allowed, too large or not an image.
  if (status === 403 || status === 413 || status === 415) return "none"
  return "retry"
}

// The file name is the label and the alt text.
export function localImageLabel(path: string): string {
  return fileNameOf(path)
}
