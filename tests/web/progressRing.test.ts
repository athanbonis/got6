import { readFileSync } from "node:fs"
import path from "node:path"
import { createElement, isValidElement, type FunctionComponent } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, test } from "vitest"
import type { Agent, Message, Space } from "../../src/shared/types.js"
import { overviewRing, type ChipProgress, type OverviewChip, type OverviewRing } from "../../web/src/progress.js"

// .tsx files: the root tsconfig (which checks tests) has no JSX, so they are imported by path.
const RING = "../../web/src/ProgressRing.js"
const STRIP = "../../web/src/ProgressStrip.js"

const read = (file: string): string => readFileSync(path.resolve("web/src", file), "utf8").replace(/\r\n/g, "\n")
const chip = (spaceId: string, progress: number | "done"): OverviewChip => {
  const kind: ChipProgress = progress === "done" ? { kind: "done" } : { kind: "percent", percent: progress }
  return { spaceId, name: `Space ${spaceId}`, progress: kind }
}

test("none: no ring", () => {
  expect(overviewRing([])).toBeNull()
})

test("one space: its own percentage, and it opens that space", () => {
  expect(overviewRing([chip("a", 92)])).toEqual({ fill: 92, text: "92%", label: "Progress: Space a, 92%", spaceId: "a" })
  expect(overviewRing([chip("a", 0)])).toMatchObject({ fill: 0, text: "0%" })
})

test("one finished space: a tick, a full ring and no percentage", () => {
  expect(overviewRing([chip("a", "done")])).toEqual({ fill: 100, text: "✓", label: "Progress: Space a, finished", spaceId: "a" })
})

test("several: how many, the ring at their average, and it opens the list", () => {
  expect(overviewRing([chip("a", 20), chip("b", 40), chip("c", 90)])).toEqual({ fill: 50, text: "3", label: "Progress: 3 spaces, 50% on average", spaceId: null })
})

test("several with a tick: a finished space counts as 100", () => {
  expect(overviewRing([chip("a", "done"), chip("b", 50)])).toEqual({ fill: 75, text: "2", label: "Progress: 2 spaces, 75% on average", spaceId: null })
  expect(overviewRing([chip("a", "done"), chip("b", "done")])).toEqual({ fill: 100, text: "2", label: "Progress: 2 spaces, all finished", spaceId: null })
})

test("the ring closes only when everything is finished, also when rounding gives 100%", () => {
  // The text stays the strip's own.
  expect(overviewRing([chip("a", 100)])).toMatchObject({ fill: 97, text: "100%" })
  expect(overviewRing([chip("a", "done"), chip("b", 99)])).toMatchObject({ fill: 97, label: "Progress: 2 spaces, 99% on average" })
})

test("the button: spoken label, and a tap opens the space or the list", async () => {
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

test("the strip stays on wide windows; a phone gets the ring instead", async () => {
  const { ProgressStrip } = (await import(STRIP)) as { ProgressStrip: FunctionComponent<{ spaces: readonly Space[]; agents: readonly Agent[]; messages: readonly Message[]; deskId: string | null; onOpen: (spaceId: string) => void }> }
  const space: Space = { id: "w1", label: "Settings", homeFolder: null, homeLabel: null, topic: null, links: [] } as unknown as Space
  const agent = { paneId: "a", workspaceId: "w1", name: "a", agentType: "claude", status: "working", subagents: [], steps: { done: 1, total: 4 } } as unknown as Agent
  const html = renderToStaticMarkup(createElement(ProgressStrip, { spaces: [space], agents: [agent], messages: [], deskId: null, onOpen: () => undefined }))
  expect(html).toBe('<div class="pg-strip" role="group" aria-label="Progress"><span class="pg-strip-lbl">Progress</span><button type="button" class="pg-chip" title="Opens that space&#x27;s Progress tab"><span>Settings</span><span class="p">25%</span></button></div>')
  const pane = read("LeadHomePane.tsx")
  expect(pane).toContain("{props.railSlot === undefined && <ProgressStrip ")
  // The ring is drawn by the app on phones (see topbarRing.test.ts).
  expect(read("App.tsx")).toContain("{phone && <ProgressRing ")
  expect(read("App.tsx")).toContain('railSlot={mode === "compact" ? railSlot : undefined}')
})

test("the ring is one fixed 44px target, styled for phones only", () => {
  expect(read("phoneLayout.css")).toMatch(/\.progress-ring \{[^}]*flex: none;[^}]*width: var\(--tap\);\s*height: var\(--tap\)/)
  expect(read("progress.css")).not.toContain("progress-ring")
})
