import { expect, test } from "vitest"
import { artifactKindOf, artifactStateFrom, itemsText, videoUrlOk } from "../../web/src/artifactKinds.js"
import { findFolderLinks, findPaths, findVideoLinks } from "../../web/src/localPaths.js"
import { previewUrlOk, previewStateFrom } from "../../web/src/htmlPreview.js"

const T = "A".repeat(22)

test("what a path names", () => {
  expect(artifactKindOf("/home/a/p/index.html")).toBe("page")
  expect(artifactKindOf("/home/a/p/report.md")).toBe("md")
  expect(artifactKindOf("/home/a/p/shot.PNG")).toBe("image")
  expect(artifactKindOf("/home/a/p/cut-02.mp4")).toBe("video")
  expect(artifactKindOf("/home/a/p/final/")).toBe("folder")
  expect(artifactKindOf("C:\\a\\final\\")).toBe("folder")
  // No dot in the last name: the server decides if it is a folder.
  expect(artifactKindOf("/home/a/p/final")).toBe("folder")
  expect(artifactKindOf("/home/a/p/data.json")).toBeNull()
  expect(artifactKindOf("/home/a/p/.env")).toBeNull()
})

test("videos in plain text and backticks, not other files", () => {
  const text = "Cut 02 is `/home/abonis/Got6/spaces/lead-desk/promo/cut-02.mp4`. Also /home/a/b/c.webm, not /home/a/b/c.mp4x or /home/a/b/c.png."
  expect(findVideoLinks(text).map((link) => link.path)).toEqual(["/home/abonis/Got6/spaces/lead-desk/promo/cut-02.mp4", "/home/a/b/c.webm"])
})

test("a folder with its slash, or named by a glob under it", () => {
  const text = "Shots in /home/abonis/Got6/spaces/lead-desk/shell-study/built/final/*.png and /home/a/out/ and /home/a/out/pic.png"
  expect(findFolderLinks(text).map((link) => link.path)).toEqual(["/home/abonis/Got6/spaces/lead-desk/shell-study/built/final/", "/home/a/out/"])
  expect(findFolderLinks("see /home/a/b/c.md").length).toBe(0)
  // The glob stays plain text in the message; its folder gets a chip instead.
  expect(findPaths("in /home/a/final/*.png", (candidate) => candidate.length)).toEqual([])
})

test("a preview link may be a path on the app's own listener", () => {
  expect(previewUrlOk(`/p/${T}/pages/a.html`, "https://pc.ts.net")).toBe(true)
  for (const bad of [`/p/short/a.html`, `/p/${T}/../a.html`, `//evil.example/p/${T}/a.html`, `/q/${T}/a.html`, `/p/${T}/`]) expect(previewUrlOk(bad, null), bad).toBe(false)
  expect(previewStateFrom({ url: `/p/${T}/a.html`, title: "T", bytes: 5 })).toEqual({ kind: "ready", url: `/p/${T}/a.html`, title: "T", bytes: 5 })
})

test("the answer for a video or a folder", () => {
  expect(artifactStateFrom({ kind: "video", url: `/p/${T}/clip.mp4`, bytes: 9 })).toEqual({ kind: "video", url: `/p/${T}/clip.mp4`, bytes: 9 })
  expect(artifactStateFrom({ kind: "video", url: "https://evil.example/x.mp4", bytes: 9 })).toEqual({ kind: "hidden" })
  expect(videoUrlOk(`/p/${T}/a b.mp4`)).toBe(false)
  expect(artifactStateFrom({ kind: "folder", more: true, entries: [{ name: "a", kind: "md", path: "/x/a.md", bytes: 3 }, { name: "z", kind: "exe", path: "/x/z", bytes: 1 }, 5] })).toEqual({ kind: "folder", more: true, entries: [{ name: "a", kind: "md", path: "/x/a.md", bytes: 3 }] })
  expect(artifactStateFrom({ error: "not_found" })).toEqual({ kind: "not_found" })
  expect(artifactStateFrom({ error: "not_allowed" })).toEqual({ kind: "not_allowed" })
  expect(artifactStateFrom({ error: "other" })).toEqual({ kind: "hidden" })
  expect(artifactStateFrom(null)).toEqual({ kind: "hidden" })
  expect(itemsText(1)).toBe("1 item")
  expect(itemsText(4)).toBe("4 items")
})
