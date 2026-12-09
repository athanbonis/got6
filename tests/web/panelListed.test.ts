import { expect, test } from "vitest"
import type { Decision } from "../../src/shared/leadDesk.js"
import { panelListed } from "../../web/src/leadDesk.js"

const card = (id: string, extra: Partial<Decision> = {}): Decision => ({ id, ...extra }) as Decision

test("with the deck shown, the panel list keeps answered cards only", () => {
  const listed = [card("open"), card("done", { answer: { text: "yes" } } as Partial<Decision>)]
  expect(panelListed(listed, true).map((d) => d.id)).toEqual(["done"])
  expect(panelListed([card("open")], true)).toEqual([])
})

test("without the deck, every listed card stays, open ones included", () => {
  const listed = [card("open"), card("done", { answer: { text: "yes" } } as Partial<Decision>)]
  expect(panelListed(listed, false).map((d) => d.id)).toEqual(["open", "done"])
})
