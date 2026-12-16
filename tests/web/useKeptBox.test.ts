import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, test } from "vitest"
import { cardBox, keptText, unsentTexts } from "../../web/src/keptText.js"
import { KeptTextContext, useKeptBox } from "../../web/src/useKeptBox.js"

// One render of a box: what it shows, and its setter.
function open(kept: ReturnType<typeof keptText>, key: string): { text: string; set: (text: string) => void } {
  let box: { text: string; set: (text: string) => void } | null = null
  const Box = () => {
    const [text, set] = useKeptBox(key)
    box = { text, set }
    return null
  }
  renderToStaticMarkup(createElement(KeptTextContext.Provider, { value: kept }, createElement(Box)))
  if (box === null) throw new Error("not rendered")
  return box
}

test("a typed card answer is there again when the card or the whole app comes back", () => {
  const kept = keptText()
  open(kept, cardBox("d1")).set("use option B")
  expect(open(kept, cardBox("d1")).text).toBe("use option B")
  expect(open(kept, cardBox("d2")).text).toBe("")
  // The pair page shows it after a sign-out.
  expect(unsentTexts([kept.drafts, kept.boxes])).toEqual(["use option B"])
})

test("a sent text is gone from its box, and is not shown as unsent", () => {
  const kept = keptText()
  const box = open(kept, cardBox("d1"))
  box.set("use option B")
  box.set("")
  expect(open(kept, cardBox("d1")).text).toBe("")
  expect(unsentTexts([kept.boxes])).toEqual([])
})
