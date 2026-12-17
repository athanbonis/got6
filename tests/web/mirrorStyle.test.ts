import { expect, test } from "vitest"
import { MIRRORED_PROPS, layerBox, type FieldMetrics, type MirroredProp } from "../../web/src/mirrorStyle.js"

function style(over: Partial<Record<MirroredProp, string>>): Record<MirroredProp, string> {
  const all = {} as Record<MirroredProp, string>
  for (const prop of MIRRORED_PROPS) all[prop] = "0px"
  return { ...all, ...over }
}

function field(over: Partial<FieldMetrics>): FieldMetrics {
  return { style: style({}), offsetLeft: 0, offsetTop: 0, clientWidth: 270, clientHeight: 46, borderLeft: 0, borderRight: 0, borderTop: 0, borderBottom: 0, ...over }
}

test("the layer copies the box's padding, spacing and indent, so iOS's own inner padding is matched", () => {
  const box = layerBox(field({ style: style({ paddingLeft: "3px", paddingRight: "3px", letterSpacing: "0.2px", textIndent: "0px" }) }))
  expect(box.props.paddingLeft).toBe("3px")
  expect(box.props.paddingRight).toBe("3px")
  expect(box.props.letterSpacing).toBe("0.2px")
})

test("the layer measures the box's inside plus its borders, at the box's own place", () => {
  const box = layerBox(field({ offsetLeft: 4, offsetTop: 2, clientWidth: 260, clientHeight: 40, borderLeft: 1, borderRight: 1, borderTop: 1, borderBottom: 1 }))
  expect(box).toMatchObject({ left: 4, top: 2, width: 262, height: 42 })
})

test("every font and spacing property that moves a glyph or the caret is copied", () => {
  for (const prop of ["fontFamily", "fontSize", "lineHeight", "letterSpacing", "wordSpacing", "textIndent", "paddingLeft", "tabSize"] as const) expect(MIRRORED_PROPS).toContain(prop)
})
