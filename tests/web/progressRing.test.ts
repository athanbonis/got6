import { readFileSync } from "node:fs"
import path from "node:path"
import { createElement, isValidElement, type FunctionComponent } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, test } from "vitest"
import type { Agent, Message, Space } from "../../src/shared/types.js"
import { overviewRing, type ChipProgress, type OverviewChip, type OverviewRing } from "../../web/src/progress.js"

// .tsx files: the root tsconfig (which checks tests) has no JSX, so they are imported by path.
const RING = "../../web/src/ProgressRing.js"

const read = (file: string): string => readFileSync(path.resolve("web/src", file), "utf8").replace(/\r\n/g, "\n")
const chip = (spaceId: string, progress: number | "done"): OverviewChip => {
  const kind: ChipProgress = progress === "done" ? { kind: "done" } : { kind: "percent", percent: progress }
  return { spaceId, name: `Project ${spaceId}`, progress: kind }
}

test("none: no ring", () => {
  expect(overviewRing([])).toBeNull()
})

test("one space: its own percentage, and it opens that space", () => {
  expect(overviewRing([chip("a", 92)])).toEqual({ fill: 92, text: "92%", label: "Progress: Project a, 92%", spaceId: "a" })
  expect(overviewRing([chip("a", 0)])).toMatchObject({ fill: 0, text: "0%" })
})

test("one finished space: a tick, a full ring and no percentage", () => {
  expect(overviewRing([chip("a", "done")])).toEqual({ fill: 100, text: "✓", label: "Progress: Project a, finished", spaceId: "a" })
})

test("several: how many, the ring at their average, and it opens the list", () => {
  expect(overviewRing([chip("a", 20), chip("b", 40), chip("c", 90)])).toEqual({ fill: 50, text: "3", label: "Progress: 3 projects, 50% on average", spaceId: null })
})

test("several with a tick: a finished project counts as 100", () => {
  expect(overviewRing([chip("a", "done"), chip("b", 50)])).toEqual({ fill: 75, text: "2", label: "Progress: 2 projects, 75% on average", spaceId: null })
  expect(overviewRing([chip("a", "done"), chip("b", "done")])).toEqual({ fill: 100, text: "2", label: "Progress: 2 projects, all finished", spaceId: null })
})

test("the ring closes only when everything is finished, also when rounding gives 100%", () => {
  // The text stays the strip's own.
  expect(overviewRing([chip("a", 100)])).toMatchObject({ fill: 97, text: "100%" })
  expect(overviewRing([chip("a", "done"), chip("b", 99)])).toMatchObject({ fill: 97, label: "Progress: 2 projects, 99% on average" })
})

test("the button: spoken label, and a tap opens the project or the list", async () => {
  const { RingButton } = (await import(RING)) as { RingButton: FunctionComponent<{ ring: OverviewRing; onOpen: (spaceId: string) => void; onOpenSpaces: () => void }> }
  const opened: (string | null)[] = []
  const tap = (chips: OverviewChip[]): void => {
    const ring = overviewRing(chips)
    if (ring === null) throw new Error("no ring")
    const props = { ring, onOpen: (spaceId: string) => opened.push(spaceId), onOpenSpaces: () => opened.push(null) }
    expect(renderToStaticMarkup(createElement(RingButton, props))).toContain(`aria-label="${ring.label}"`)
    const button = RingButton(props)
    if (isValidElement<{ onClick: () => void }>(button)) button.props.onClick()
  }
  tap([chip("a", 10)])
  tap([chip("a", 10), chip("b", 20)])
  expect(opened).toEqual(["a", null])
})

test("the ring is drawn by the app on every page, in the top bar", () => {
  expect(read("LeadHomePane.tsx")).not.toContain("ProgressStrip")
  expect(read("App.tsx")).toContain("<ProgressRing ")
  expect(read("App.tsx")).toContain("railSlot={railSlot}")
})

test("the ring is one fixed 44px target, styled for phones only", () => {
  expect(read("phoneLayout.css")).toMatch(/\.progress-ring \{[^}]*flex: none;[^}]*width: var\(--tap\);\s*height: var\(--tap\)/)
  expect(read("progress.css")).not.toContain("progress-ring")
})
