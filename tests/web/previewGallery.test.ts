import { createElement, type FunctionComponent, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, test } from "vitest"
import { classifySwipe, counterText, galleryItems, galleryKeyAction, indexOfPath, inVideoControls, stepIndex } from "../../web/src/previewGallery.js"

// A .tsx file: the root tsconfig (which checks tests) has no JSX, so it is imported by path.
const GALLERY = "../../web/src/MessageGallery.js"
const { GalleryStage } = (await import(GALLERY)) as { GalleryStage: FunctionComponent<{ index: number; count: number; onPrev: () => void; onNext: () => void; onClose: () => void; children?: ReactNode }> }

const noop = () => {}

test("a message's pictures and videos, in text order", () => {
  const text = "See /home/a/p/one.png then /home/a/p/cut.mp4 and /home/a/p/two.jpg, again /home/a/p/one.png"
  expect(galleryItems(text, false, false)).toEqual([
    { path: "/home/a/p/one.png", kind: "image" },
    { path: "/home/a/p/cut.mp4", kind: "video" },
    { path: "/home/a/p/two.jpg", kind: "image" },
  ])
})

test("on the PC the videos open in its own program, so only pictures are listed", () => {
  const text = "/home/a/p/one.png /home/a/p/cut.mp4 /home/a/p/two.webp"
  expect(galleryItems(text, false, true).map((item) => item.path)).toEqual(["/home/a/p/one.png", "/home/a/p/two.webp"])
})

test("nothing for the owner's own message or for a text with no pictures", () => {
  expect(galleryItems("/home/a/p/one.png /home/a/p/two.png", true, false)).toEqual([])
  expect(galleryItems("just words, /home/a/p/notes.md", false, false)).toEqual([])
})

test("every picture, even past the four thumbnails", () => {
  const text = [1, 2, 3, 4, 5, 6].map((n) => `/home/a/p/s${n}.png`).join(" ")
  expect(galleryItems(text, false, false).map((item) => item.path)).toEqual([1, 2, 3, 4, 5, 6].map((n) => `/home/a/p/s${n}.png`))
})

test("finding an item's place", () => {
  const items = galleryItems("/home/a/p/one.png /home/a/p/two.png", false, false)
  expect(indexOfPath(items, "/home/a/p/two.png")).toBe(1)
  expect(indexOfPath(items, "/home/a/p/none.png")).toBe(-1)
})

test("steps stop at the ends", () => {
  expect(stepIndex(0, 3, -1)).toBe(0)
  expect(stepIndex(0, 3, 1)).toBe(1)
  expect(stepIndex(2, 3, 1)).toBe(2)
  expect(stepIndex(1, 3, -1)).toBe(0)
  expect(stepIndex(0, 0, 1)).toBe(0)
})

test("the counter", () => {
  expect(counterText(1, 5)).toBe("2 of 5")
})

test("a swipe: left is next, right is previous, down closes", () => {
  expect(classifySwipe(-120, 10)).toBe("next")
  expect(classifySwipe(120, -10)).toBe("prev")
  expect(classifySwipe(5, 150)).toBe("close")
  // Too short, upward, or diagonal drags do nothing.
  expect(classifySwipe(-20, 5)).toBeNull()
  expect(classifySwipe(5, 40)).toBeNull()
  expect(classifySwipe(5, -150)).toBeNull()
  expect(classifySwipe(100, 100)).toBe("prev")
  expect(classifySwipe(60, 90)).toBe("close")
  expect(classifySwipe(0, 0)).toBeNull()
})

test("keys", () => {
  expect(galleryKeyAction("ArrowRight")).toBe("next")
  expect(galleryKeyAction("ArrowLeft")).toBe("prev")
  expect(galleryKeyAction("Escape")).toBe("close")
  expect(galleryKeyAction("Enter")).toBeNull()
})

test("a drag on a video's control strip is the video's own", () => {
  const box = { top: 100, bottom: 400 }
  expect(inVideoControls(380, box)).toBe(true)
  expect(inVideoControls(200, box)).toBe(false)
  expect(inVideoControls(450, box)).toBe(false)
})

const stage = (index: number, count: number) => renderToStaticMarkup(createElement(GalleryStage, { index, count, onPrev: noop, onNext: noop, onClose: noop }, createElement("img", { alt: "x" })))

test("the second of three shows '2 of 3', a close button and both arrows", () => {
  const html = stage(1, 3)
  expect(html).toContain("2 of 3")
  expect(html).toContain('aria-label="Close"')
  expect(html).toContain('aria-label="Next"')
  expect(html).toContain('aria-label="Previous"')
  expect(html).not.toMatch(/aria-label="(?:Next|Previous)"[^>]*disabled/)
})

test("the ends have a disabled arrow", () => {
  expect(stage(0, 3)).toMatch(/aria-label="Previous" disabled/)
  expect(stage(2, 3)).toMatch(/aria-label="Next" disabled/)
})

test("a single picture has no counter and no arrows", () => {
  const html = stage(0, 1)
  expect(html).not.toContain("gallery-counter")
  expect(html).not.toContain("gallery-arrow")
  expect(html).toContain('aria-label="Close"')
})
