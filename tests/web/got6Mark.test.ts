import { readFileSync } from "node:fs"
import { expect, test } from "vitest"

const favicon = readFileSync("web/public/favicon.svg", "utf8")
const unread = readFileSync("web/public/favicon-unread.svg", "utf8")
const top = readFileSync("web/src/TopBar.tsx", "utf8")
const avatar = readFileSync("web/src/Avatar.tsx", "utf8")

test("the favicons are the shell on a rounded tile", () => {
  expect(favicon).toContain('rx="16"')
  expect(unread).toContain('rx="16"')
  expect(favicon).toContain("<path")
  expect(favicon).not.toContain("M12 10l14 14")
})

test("the unread favicon keeps its dot", () => {
  expect(unread).toContain('class="unread"')
  expect(favicon).not.toContain("unread")
})

test("the top bar has no logo: the window title already names the app", () => {
  expect(top).not.toContain("topbar-brand")
  expect(top).toContain('<div className="topbar-start">{start}</div>')
})

test("the lead avatar is the shell, not the spark or the old chevrons", () => {
  expect(avatar).toContain("<ShellMark")
  expect(avatar).not.toContain("spark")
  expect(avatar).not.toContain("Got6Mark")
})
