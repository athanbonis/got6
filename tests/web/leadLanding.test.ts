import { createElement, type FunctionComponent } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, test, vi } from "vitest"
import type { Message } from "../../src/shared/types.js"
import { formatClock } from "../../web/src/format.js"

// A .tsx file: the root tsconfig (which checks tests) has no JSX, so it is imported by path.
const LANDING = "../../web/src/LeadLanding.js"

let phone = false
vi.mock("../../web/src/useGraphList.js", () => ({ useGraphList: () => phone }))

const AT = "2026-12-17T10:42:00.000Z"
const reply = { kind: "reply", id: "m1", paneId: "p", workspaceId: "w", agentName: "Got6", agentType: "claude", at: AT, text: "**PR #128** is ready, see `ui-polish` and [the page](https://example.com/x)." } as unknown as Message

async function page(): Promise<string> {
  const { LeadLanding } = (await import(LANDING)) as { LeadLanding: FunctionComponent<Record<string, unknown>> }
  const props = { cards: [], messages: [reply], state: "Nothing needs you.", context: { leadName: "Got6", engineUp: true }, onReveal: () => undefined, onSend: async () => ({ ok: true, note: null }), graph: createElement("i", { className: "the-graph" }) }
  return renderToStaticMarkup(createElement(LeadLanding, props))
}

test("the faded earlier message is plain words, and its time is in the device's format", async () => {
  phone = false
  const html = await page()
  expect(html).toContain("PR #128 is ready, see ui-polish and the page")
  expect(html).not.toMatch(/\*\*|`/)
  expect(html).toContain(`last at ${formatClock(AT)}`)
})

test("the graph is for wider screens only", async () => {
  phone = false
  expect(await page()).toContain("the-graph")
  phone = true
  expect(await page()).not.toContain("the-graph")
})
