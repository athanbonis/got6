import { readFileSync } from "node:fs"
import path from "node:path"
import { createElement, type FunctionComponent } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, expect, test, vi } from "vitest"
import { slideCentred, slideFrom } from "../../web/src/leadShell/leadShellSlide.js"

// .tsx files: the root tsconfig (which checks tests) has no JSX, so they are imported by path.
const RAIL = "../../web/src/ProjectsRail.js"
const read = (file: string): string => readFileSync(path.resolve("web/src", file), "utf8").replace(/\r\n/g, "\n")

afterEach(() => vi.unstubAllGlobals())

async function rail(hidden: boolean, kept: string | null): Promise<{ html: string; writes: number }> {
  const setItem = vi.fn()
  vi.stubGlobal("document", { hidden: false })
  vi.stubGlobal("window", { localStorage: { getItem: () => kept, setItem } })
  const { ProjectsRail } = (await import(RAIL)) as { ProjectsRail: FunctionComponent<Record<string, unknown>> }
  const html = renderToStaticMarkup(createElement(ProjectsRail, { hidden, lines: [], tools: { spaces: [], groups: [], unread: new Map(), engineUp: true }, onOpenSpace: () => undefined, onAdd: () => undefined }))
  return { html, writes: setItem.mock.calls.length }
}

const tag = (html: string): string => /<aside[^>]*>/.exec(html)?.[0] ?? ""

test("the rail is hidden in the shell view and comes back open or folded, as it was, with nothing written", async () => {
  for (const [kept, cls] of [[null, 'class="lead-rail"'], ["folded", 'class="lead-rail folded"']] as const) {
    const away = await rail(true, kept)
    const back = await rail(false, kept)
    expect(tag(away.html)).toContain(" hidden=")
    expect(tag(back.html)).not.toContain("hidden")
    for (const { html } of [away, back]) expect(tag(html)).toContain(cls)
    expect(away.writes + back.writes).toBe(0)
  }
})

test("hidden means gone: no box, so no Tab stop and nothing read out", () => {
  expect(read("projectsRail.css")).toMatch(/\.lead-rail\[hidden\] \{\s*display: none;/)
})

test("a Decision card keeps the width it has beside the rail, open or folded, centred in the wider frame", () => {
  const rail = read("projectsRail.css")
  expect(rail).toMatch(/\.with-rail \{\s*--rail-w: 300px;/)
  expect(rail).toMatch(/\.with-rail:has\(> \.lead-rail\.folded\) \{\s*--rail-w: 52px;/)
  expect(rail).toMatch(/\.lead-rail \{[^}]*width: var\(--rail-w\);/)
  // Only while the rail is hidden: a phone has no rail, so its card is untouched.
  expect(rail).toMatch(/\.with-rail:has\(> \.lead-rail\[hidden\]\) \{\s*--rail-gone: var\(--rail-w\);/)
  expect(rail.match(/--rail-gone:/g)).toHaveLength(1)
  const cards = /\n\.ls-cards \{[^}]*\}/.exec(read("leadShell/leadShell.css"))?.[0] ?? ""
  for (const side of ["left", "right"]) expect(cards).toContain(`${side}: calc(var(--rail-gone, 0px) / 2);`)
})

test("the Lead page hides the rail without unmounting it, and never on the first-run page", () => {
  expect(read("LeadHomePane.tsx")).toContain("rail ? <ProjectsRail hidden={!first && railHidden(shellView)}")
})

test("the drawing starts its glide where it was", () => {
  // The rail (300 px) goes: the middle moves 150 px right, so the glide starts 150 px left of it.
  expect(slideFrom(980, 1280)).toBe(-150)
  expect(slideFrom(1280, 980)).toBe(150)
  // Turned round part way: from where it is now.
  expect(slideFrom(1280, 980, -40)).toBe(110)
  expect(slideFrom(390, 390)).toBe(0)
  expect(slideFrom(0, 1280)).toBe(0)
})

function frame() {
  const part = (cls: string) => ({ classList: { contains: (name: string) => name === cls }, getAnimations: () => [], animate: vi.fn() })
  const parts = [part("ls-bg"), part("ls-chat")]
  vi.stubGlobal("getComputedStyle", () => ({ translate: "none" }))
  return { parts, el: { querySelectorAll: () => parts } as unknown as HTMLElement }
}

test("the glide: from the old place to rest; none when the width stays", () => {
  const { parts, el } = frame()
  slideCentred(el, 390, 390, false)
  for (const part of parts) expect(part.animate).not.toHaveBeenCalled()
  slideCentred(el, 980, 1280, false)
  for (const part of parts) expect(part.animate.mock.calls[0]?.[0]).toEqual({ translate: ["-150px 0", "0 0"] })
})

test("reduced motion: nothing travels, the drawing only fades in", () => {
  const { parts, el } = frame()
  slideCentred(el, 980, 1280, true)
  expect(parts[0]?.animate.mock.calls[0]?.[0]).toEqual({ opacity: [0, 1] })
  expect(parts[1]?.animate).not.toHaveBeenCalled()
})
