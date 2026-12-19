import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, test } from "vitest"
import { selectionBarPlace, selectionBarShown, type SelectionBarState } from "../../web/src/selectionBarPlace.js"

const at = (state: Partial<SelectionBarState>): boolean => selectionBarShown({ disabled: false, start: 3, end: 8, focused: true, dragging: false, ...state })

describe("desktop selection bar: when it shows", () => {
  test("shows over selected text in a focused box", () => {
    expect(at({})).toBe(true)
  })

  test("hidden at rest: no selection, just a caret", () => {
    expect(at({ start: 5, end: 5 })).toBe(false)
  })

  test("hidden while the box is off, unfocused, or a drag is still choosing the text", () => {
    expect(at({ disabled: true })).toBe(false)
    expect(at({ focused: false })).toBe(false)
    expect(at({ dragging: true })).toBe(false)
  })
})

describe("desktop selection bar: where it sits", () => {
  const base = { barWidth: 180, barHeight: 40, fieldWidth: 800, gap: 6 }

  test("centred over a selection on one line, just above that line", () => {
    expect(selectionBarPlace({ ...base, start: { left: 300, top: 0 }, end: { left: 400, top: 0 } })).toEqual({ left: 260, top: -46 })
  })

  test("over the start when the selection runs onto more lines", () => {
    expect(selectionBarPlace({ ...base, start: { left: 300, top: 20 }, end: { left: 100, top: 60 } })).toEqual({ left: 210, top: -26 })
  })

  test("kept inside the field at both ends", () => {
    expect(selectionBarPlace({ ...base, start: { left: 10, top: 0 }, end: { left: 20, top: 0 } }).left).toBe(0)
    expect(selectionBarPlace({ ...base, start: { left: 780, top: 0 }, end: { left: 790, top: 0 } }).left).toBe(620)
  })
})

describe("composer wiring", () => {
  const composer = readFileSync(path.resolve("web/src/Composer.tsx"), "utf8")
  const styles = readFileSync(path.resolve("web/src/styles.css"), "utf8")
  const rule = (selector: string): string => {
    const start = styles.indexOf(`\n${selector} {`)
    if (start < 0) throw new Error(`no rule for ${selector}`)
    return styles.slice(start, styles.indexOf("}", start))
  }

  test("desktop has no format bar at rest, only the one over a selection", () => {
    expect(composer).not.toMatch(/\{!phone && <FormatBar /)
    expect(composer).toMatch(/\{!phone && <SelectionBar /)
  })

  test("the bar comes right after the text box, so Tab reaches it", () => {
    const box = composer.indexOf('className="composer-input"')
    const bar = composer.indexOf("<SelectionBar ")
    expect(box).toBeGreaterThan(0)
    expect(bar).toBeGreaterThan(box)
    expect(composer.indexOf("</div>", box)).toBeGreaterThan(bar)
  })

  test("the Lead's aside moves to the box's bottom row on desktop", () => {
    expect(composer).toMatch(/\{!phone && props\.formatAside !== undefined && <span className="composer-aside-row">\{props\.formatAside\}<\/span>\}/)
  })

  test("the bar floats out of the flow with 32 px buttons", () => {
    expect(rule(".selection-bar")).toMatch(/position:\s*absolute/)
    expect(rule(".selection-bar .format-btn")).toMatch(/min-width:\s*32px/)
    expect(rule(".selection-bar .format-btn")).toMatch(/(^|[^-])height:\s*32px/)
  })

  test("shortcuts still work with no bar: the key handler formats on its own", () => {
    expect(composer).toMatch(/formatForKey\(/)
  })
})
