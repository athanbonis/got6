import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"
import { PHONE_QUERY } from "../../web/src/phoneScreen.js"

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

const phone = blocks(css).find(({ head }) => head === `@media ${PHONE_QUERY}`)?.body ?? ""

test("a desktop never sees the phone rules: only the ask strip sits outside a phone or touch query", () => {
  for (const { head } of blocks(css)) {
    if (head.startsWith("@media")) expect(head).toMatch(/max-width: 559px|pointer: coarse/)
    else expect(head).toMatch(/^\.ask-(call|more)\b/)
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
  expect(read("DecisionDeck.tsx")).toContain('(ASK_OPTIONS[option] === "Allow" && unread)')
  expect(read("PermissionAsks.tsx")).toContain('disabled={done || unread} onClick={() => onAnswer("allow")}')
  expect(read("PermissionAsks.tsx")).toContain('disabled={done} onClick={() => onAnswer("deny")}')
})
