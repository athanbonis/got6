import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"
import { LIST_QUERY } from "../../web/src/useGraphList.js"

// Line endings are normalised: a Windows checkout has CRLF.
const read = (file: string): string => readFileSync(path.resolve("web/src", file), "utf8").replace(/\r\n/g, "\n")
const css = read("phoneLayout.css")

// The stylesheet's top-level blocks: what comes before each `{`, and what is inside.
function blocks(source: string): { head: string; body: string }[] {
  const out: { head: string; body: string }[] = []
  const text = source.replace(/\/\*[\s\S]*?\*\//g, "")
  let depth = 0
  let from = 0
  let open = 0
  for (let at = 0; at < text.length; at += 1) {
    if (text[at] === "{" && depth++ === 0) open = at
    if (text[at] === "}" && --depth === 0) {
      out.push({ head: text.slice(from, open).trim(), body: text.slice(open + 1, at) })
      from = at + 1
    }
  }
  return out
}

const phone = css

test("one structure at every width: no layout-mode selectors, and the only width query that adds anything is the wide cap", () => {
  expect(css).not.toContain("data-layout")
  for (const { head } of blocks(css)) {
    if (head.startsWith("@media")) expect(head).toMatch(/max-width: 559px|pointer: coarse|min-width: 960px|prefers-reduced-motion|max-height/)
  }
})

test("it loads after every other stylesheet", () => {
  const sheets = [...read("main.tsx").matchAll(/import "\.\/(\S+\.css)"/g)].map((found) => found[1])
  expect(sheets.at(-1)).toBe("phoneLayout.css")
})

test("tap targets are 44px, Allow and Deny taller, and iOS does not zoom into a field", () => {
  expect(phone).toMatch(/--tap: 44px/)
  expect(phone).toMatch(/\.deck-acts \.btn,\n\s*\.permission-ask-actions \.btn \{[^}]*min-height: 48px/)
  expect(phone).toMatch(/\.composer-field \{\s*font-size: 16px !important/)
})

test("a long second option wraps inside a Decision card on a phone", () => {
  const narrow = blocks(css).filter(({ head }) => head === "@media (max-width: 559px)").map(({ body }) => body).join("\n")
  const option = /\.deck-acts \.link\.sec2 \{[^}]*\}/.exec(narrow)?.[0] ?? ""
  // A fixed height or width kept it on one line, past the card's edge.
  for (const line of ["flex: 0 1 auto;", "max-width: 100%;", "height: auto;", "min-height: 36px;", "overflow-wrap: anywhere;"]) expect(option).toContain(line)
  // 36px, and the finger gets 12px more above and below: over 44px.
  expect(css).toMatch(/\.link::after,[^{]*\{\s*position: absolute;\s*inset: -12px -6px;/)
})

test("a code block's copy button sits beside the code, 44px, never over it", () => {
  expect(phone).toMatch(/\.code-box \{\s*display: flex/)
  expect(phone).toMatch(/\.code-box > :is\(pre, code\) \{[^}]*min-width: 0/)
  expect(phone).toMatch(/\.code-copy \{\s*position: relative;[^}]*flex: none/)
  expect(phone).toMatch(/\.code-copy-button,\n\s*\.code-copy-button:hover \{\s*width: var\(--tap\);\s*height: var\(--tap\)/)
})

test("the page leaves room for the notch and the home bar, and follows the keyboard", () => {
  expect(readFileSync(path.resolve("web/index.html"), "utf8")).toContain("viewport-fit=cover")
  expect(css).toContain("env(safe-area-inset-top)")
  expect(phone).toMatch(/--safe-bottom: env\(safe-area-inset-bottom\)/)
  expect(phone).toMatch(/height: var\(--screen-h, 100dvh\)/)
})

test("Allow is off in both places until the whole command was on screen; Deny never waits", () => {
  for (const file of ["DecisionDeck.tsx", "PermissionAsks.tsx"]) expect(read(file)).toContain("<AskCall ask={ask}")
  expect(read("DecisionDeck.tsx")).toContain('(askChoice(option) !== "deny" && unread)')
  expect(read("PermissionAsks.tsx")).toContain('disabled={done || unread} onClick={() => { tap(); onAnswer("always") }}')
  expect(read("PermissionAsks.tsx")).toContain('disabled={done || unread} onClick={() => { tap(); onAnswer("allow") }}')
  expect(read("PermissionAsks.tsx")).toContain('disabled={done} onClick={() => { tap(); onAnswer("deny") }}')
})

// WebKit's rule (LocalFrameView::fixedContainerEdges): a real fixed element, not a ::before, over 10px high, with a background colour.
test("the iPhone home screen app has an element that colours the status bar, and it paints nothing and takes no taps", () => {
  expect(readFileSync(path.resolve("web/index.html"), "utf8")).toMatch(/<div class="status-strip" aria-hidden="true"><\/div>\s*<div id="root">/)
  const strip = /\.status-strip \{([^}]*)\}/.exec(css)?.[1] ?? ""
  expect(strip).toMatch(/position: fixed;[^}]*top: 0;\s*right: 0;\s*left: 0;\s*height: 12px;\s*background-color: var\(--bg\)/)
  expect(strip).toMatch(/[^-]background-clip: text;\s*pointer-events: none/)
  expect(strip).not.toContain("backdrop-filter")
})

test("the phone's top bar wins over the compact layout's: one height with the page titles, no gaps between the 44px targets", () => {
  expect(phone).toMatch(/\.app \.topbar \{\s*gap: 0;\s*min-height: 52px/)
})

test("Settings: the way back is in the header's own row, so it shares the title's centre line", () => {
  expect(read("SettingsPage.tsx")).toMatch(/<header className="channel-head">\s*<BackToChat /)
  expect(read("settings.css")).toMatch(/\.settings-page \.back-to-chat \{ position: static/)
})

// A phone either way up, by the same query as the phone layout hook.
const handset = blocks(css).find(({ head }) => head === `@media ${LIST_QUERY}`)?.body ?? ""

test("a note wraps on a phone and its buttons get their own row, with no loose dots", () => {
  expect(handset).toMatch(/\.usage-alert \{\s*display: block;\s*flex: none/)
  expect(handset).toMatch(/\.usage-alert \.note-text \{[^}]*white-space: normal/)
  expect(handset).toMatch(/\.note-acts \{\s*display: flex/)
  expect(handset).toMatch(/\.note-dot \{\s*display: none/)
  // On a desktop the buttons stay part of the line.
  expect(read("chatBubbles.css")).toMatch(/\.note-acts \{\s*display: contents/)
  for (const file of ["ScheduleNoteActions.tsx", "LimitNoteActions.tsx"]) expect(read(file)).toMatch(/className="note-acts">[\s\S]*?<NoteDot \/>/)
})

test("on a desktop a long note stays one line: a dot and its button never split, and the cut text shows on hover", () => {
  expect(read("chatBubbles.css")).toMatch(/\.usage-alert \.note-acts > span \{\s*flex: none;\s*white-space: nowrap/)
  expect(handset).toMatch(/\.usage-alert \.note-acts > span \{\s*white-space: normal/)
  expect(read("NoteLines.tsx")).toContain('<span className="note-text" title={text}>')
})

const touch = "@media (pointer: coarse)"
const sheets = "@media (max-width: 559px), (pointer: coarse)"

test("the hand cursor for iOS taps is touch only; with a mouse the page is an arrow and controls are a hand", () => {
  for (const { head, body } of blocks(css)) if (head === ".app") expect(body).not.toContain("cursor")
  expect(blocks(css).find(({ head }) => head === touch)?.body).toMatch(/\.app \{[^}]*cursor: pointer/)
  const styles = blocks(read("styles.css"))
  expect(styles.find(({ head }) => head === "body")?.body).toContain("cursor: default")
  expect(styles.find(({ head }) => head.startsWith(":where(") && head.includes("button:not(:disabled)"))?.body).toContain("cursor: pointer")
})

test("the 16px fields that stop the iOS zoom are touch only; with a mouse fields keep their own size", () => {
  for (const { head, body } of blocks(css)) if (head !== touch) expect(body).not.toContain("font-size: 16px !important")
  expect(blocks(css).find(({ head }) => head === touch)?.body).toMatch(/textarea,\s*\.composer-field \{\s*font-size: 16px !important/)
})

test("dialogs are full-width sheets only on a phone or touch screen", () => {
  for (const { head } of blocks(css)) expect(head).not.toMatch(/\.dialog\b/)
  expect(blocks(css).find(({ head }) => head === sheets)?.body).toMatch(/\.overlay > \.dialog:has\(\.guide\) \{\s*width: 100%/)
})
