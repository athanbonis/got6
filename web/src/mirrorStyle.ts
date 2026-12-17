// What the live-format layers copy from the real box, so their text lands exactly under the box's own text and caret.
// Browsers (iOS Safari most of all) add their own padding, spacing and rendering to a text box that a plain div lacks.

export const MIRRORED_PROPS = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "fontStretch",
  "fontKerning",
  "fontFeatureSettings",
  "fontVariantLigatures",
  "fontVariantNumeric",
  "lineHeight",
  "letterSpacing",
  "wordSpacing",
  "textIndent",
  "textTransform",
  "textRendering",
  "textAlign",
  "tabSize",
  "direction",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
] as const

export type MirroredProp = (typeof MIRRORED_PROPS)[number]

export interface FieldMetrics {
  // The box's computed style, by property.
  style: Readonly<Record<MirroredProp, string>>
  // Where the box's outer edge sits in its parent, and what its inside measures (without the scrollbar).
  offsetLeft: number
  offsetTop: number
  clientWidth: number
  clientHeight: number
  borderLeft: number
  borderRight: number
  borderTop: number
  borderBottom: number
}

export interface LayerBox {
  props: Readonly<Record<MirroredProp, string>>
  left: number
  top: number
  width: number
  height: number
}

// The layer is a border-box with the same borders (kept invisible), so its text area is the box's text area, to the pixel.
export function layerBox(field: FieldMetrics): LayerBox {
  return {
    props: field.style,
    left: field.offsetLeft,
    top: field.offsetTop,
    width: field.clientWidth + field.borderLeft + field.borderRight,
    height: field.clientHeight + field.borderTop + field.borderBottom,
  }
}

export function readFieldMetrics(field: HTMLElement): FieldMetrics {
  const computed = getComputedStyle(field)
  const style = {} as Record<MirroredProp, string>
  for (const prop of MIRRORED_PROPS) style[prop] = computed[prop]
  return {
    style,
    offsetLeft: field.offsetLeft,
    offsetTop: field.offsetTop,
    clientWidth: field.clientWidth,
    clientHeight: field.clientHeight,
    borderLeft: field.clientLeft,
    borderRight: field.offsetWidth - field.clientWidth - field.clientLeft,
    borderTop: field.clientTop,
    borderBottom: field.offsetHeight - field.clientHeight - field.clientTop,
  }
}

export function applyLayerBox(target: HTMLElement, box: LayerBox): void {
  for (const prop of MIRRORED_PROPS) target.style[prop] = box.props[prop]
  target.style.boxSizing = "border-box"
  target.style.borderStyle = "solid"
  target.style.borderColor = "transparent"
  target.style.left = `${box.left}px`
  target.style.top = `${box.top}px`
  target.style.width = `${box.width}px`
  target.style.height = `${box.height}px`
}
