import { readFileSync } from "node:fs"
import { expect, test } from "vitest"

const favicon = readFileSync("web/public/favicon.svg", "utf8")
const unread = readFileSync("web/public/favicon-unread.svg", "utf8")
const mark = readFileSync("web/src/Got6Mark.tsx", "utf8")
const graph = readFileSync("web/src/LiveGraph.tsx", "utf8")
const top = readFileSync("web/src/TopBar.tsx", "utf8")
const avatar = readFileSync("web/src/Avatar.tsx", "utf8")

test("the graph centre is a quiet point with the lead's name under it, not the mark", () => {
  expect(graph).not.toContain("<Got6Mark")
  expect(graph).not.toContain("you + lead")
  expect(graph).toContain('<div className="lg-lead" aria-hidden="true" />')
  expect(graph).toContain('<div className="lg-lead-name">{leadName || "Lead"}</div>')
  expect(mark).toContain('role: "img", "aria-label": label')
})

test("the mark uses the favicon's chevrons", () => {
  for (const d of ['d="M12 10l14 14-14 14"', 'd="M25 10l14 14-14 14"']) {
    expect(favicon).toContain(d)
    expect(unread).toContain(d)
    expect(mark).toContain(d)
  }
  expect(favicon).toContain('rx="16"')
})

test("the unread favicon keeps its dot", () => {
  expect(unread).toContain('class="unread"')
})

test("the top bar has no logo: the window title already names the app", () => {
  expect(top).not.toContain("Got6Mark")
  expect(top).not.toContain("topbar-brand")
  expect(top.indexOf("{start}")).toBeLessThan(top.indexOf("{nav}"))
  expect(mark).toContain("size = 22")
  expect(mark).toContain('className="got6-mark"')
})

test("the lead avatar is the mark, not the spark", () => {
  expect(avatar).toContain("<Got6Mark />")
  expect(avatar).not.toContain("spark")
})
