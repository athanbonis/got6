import { createElement, type FunctionComponent } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import { formatClock } from "../../web/src/format.js"

// A .tsx file: the root tsconfig (which checks tests) has no JSX, so it is imported by path.
const LANDING = "../../web/src/LeadLanding.js"

const AT = "2026-12-17T10:42:00.000Z"
const reply = { kind: "reply", id: "m1", paneId: "p", workspaceId: "w", agentName: "Got6", agentType: "claude", at: AT, text: "**PR #128** is ready, see `ui-polish` and [the page](https://example.com/x)." } as unknown as Message

async function page(): Promise<string> {
  const { LeadLanding } = (await import(LANDING)) as { LeadLanding: FunctionComponent<Record<string, unknown>> }
  const props = { cards: [], messages: [reply], state: "Nothing needs you.", context: { leadName: "Got6", engineUp: true }, onReveal: () => undefined, onSend: async () => ({ ok: true, note: null }), graph: createElement("i", { className: "the-graph" }) }
  return renderToStaticMarkup(createElement(LeadLanding, props))
}

test("no faded messages up top: one line back to the chat with the last time, in the device's format", async () => {
  const html = await page()
  expect(html).not.toContain("PR #128")
  expect(html).not.toContain("lead-peek")
  expect(html).toContain("lead-back")
  expect(html).toContain(formatClock(AT))
  expect(html).not.toContain("Earlier")
})

test("the Shell is above the question, on phone and desktop alike", async () => {
  const html = await page()
  expect(html.indexOf("the-graph")).toBeGreaterThan(-1)
  expect(html.indexOf("the-graph")).toBeLessThan(html.indexOf("What should we get done?"))
})
