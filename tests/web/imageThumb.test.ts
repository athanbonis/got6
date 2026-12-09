import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"

// A message image is a small thumbnail with a fixed pixel cap. A percentage cap makes the bubble size itself
// to the picture's full size, so the bubble stretched to the whole chat width.
const images = readFileSync(path.resolve("web/src/images.css"), "utf8")
const bubbles = readFileSync(path.resolve("web/src/chatBubbles.css"), "utf8")

function rule(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`no rule for ${selector}`)
  return css.slice(start, css.indexOf("}", start))
}

test("the thumbnail is capped at 240 by 180 pixels", () => {
  const img = rule(images, ".msg-image img")
  expect(img).toMatch(/max-width:\s*240px/)
  expect(img).toMatch(/max-height:\s*180px/)
})

test("no rule sizes a message image by a percentage of the bubble", () => {
  expect(rule(bubbles, ".bubble-chat .msg-bubble .msg-image img")).not.toMatch(/%/)
})

test("the thumbnail sits left under the text with no frame", () => {
  expect(rule(images, ".msg-images")).toMatch(/justify-content:\s*flex-start/)
  expect(rule(images, ".msg-image")).not.toMatch(/border:\s*1px/)
})
