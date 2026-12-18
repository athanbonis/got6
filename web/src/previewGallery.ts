// Pure helpers for the gallery a message's pictures and videos open into.
import { findImageLinks, findVideoLinks } from "./localPaths.js"
import { allLocalImagePaths } from "./localImagePaths.js"
import { mdChipPaths } from "./mdPreview.js"

export type GalleryItem = { path: string; kind: "image" | "video" }

// Every picture (not only the thumbnails) and, on a phone, the videos a message names, in text order.
// None for the owner's own message, as with the thumbnails.
export function galleryItems(text: string, fromOwner: boolean, onHost: boolean): GalleryItem[] {
  if (fromOwner) return []
  const images = findImageLinks(text)
  const shown = new Set(allLocalImagePaths(images, false))
  const videos = onHost ? new Set<string>() : new Set(mdChipPaths(findVideoLinks(text)))
  const found: { at: number; item: GalleryItem }[] = []
  for (const link of images) if (shown.has(link.path)) found.push({ at: link.start, item: { path: link.path, kind: "image" } })
  if (!onHost) for (const link of findVideoLinks(text)) if (videos.has(link.path)) found.push({ at: link.start, item: { path: link.path, kind: "video" } })
  found.sort((a, b) => a.at - b.at)
  const seen = new Set<string>()
  const items: GalleryItem[] = []
  for (const { item } of found) {
    if (seen.has(item.path)) continue
    seen.add(item.path)
    items.push(item)
  }
  return items
}

export function indexOfPath(items: readonly GalleryItem[], path: string): number {
  return items.findIndex((item) => item.path === path)
}

// One step to the next (+1) or previous (-1) item; it stops at the ends.
export function stepIndex(index: number, count: number, step: 1 | -1): number {
  if (count <= 0) return 0
  return Math.min(count - 1, Math.max(0, index + step))
}

export function counterText(index: number, count: number): string {
  return `${index + 1} of ${count}`
}

export type SwipeAction = "next" | "prev" | "close"

export const SWIPE_SIDE = 50
export const SWIPE_DOWN = 80

// What a finger drag means: mostly sideways moves (left = next), mostly down closes; short or diagonal drags do nothing.
export function classifySwipe(dx: number, dy: number): SwipeAction | null {
  const across = Math.abs(dx)
  const down = Math.abs(dy)
  if (across >= down) {
    if (across < SWIPE_SIDE) return null
    return dx < 0 ? "next" : "prev"
  }
  return dy >= SWIPE_DOWN ? "close" : null
}

export type KeyAction = "next" | "prev" | "close"

export function galleryKeyAction(key: string): KeyAction | null {
  if (key === "ArrowRight") return "next"
  if (key === "ArrowLeft") return "prev"
  if (key === "Escape") return "close"
  return null
}

// The bottom strip of a video holds its controls (seek bar); a drag that starts there belongs to the video.
export const VIDEO_CONTROLS_HEIGHT = 64

export function inVideoControls(y: number, box: { top: number; bottom: number }): boolean {
  return y >= box.top && y <= box.bottom && y >= box.bottom - VIDEO_CONTROLS_HEIGHT
}
