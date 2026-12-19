// The desktop's small formatting bar over selected text: when it shows, and where it sits in the message field.

export interface SelectionBarState {
  disabled: boolean
  start: number
  end: number
  // Focus is in the box or in the bar itself (a keyboard user tabs from one to the other).
  focused: boolean
  // A mouse drag is still choosing the text.
  dragging: boolean
}

export function selectionBarShown(state: SelectionBarState): boolean {
  return !state.disabled && state.end > state.start && state.focused && !state.dragging
}

export interface TextPoint {
  left: number
  top: number
}

export interface BarPlaceInput {
  start: TextPoint
  end: TextPoint
  barWidth: number
  barHeight: number
  fieldWidth: number
  gap: number
}

// Centred over the selected text on its first line, kept inside the field, just above that line.
export function selectionBarPlace(input: BarPlaceInput): TextPoint {
  const sameLine = Math.abs(input.end.top - input.start.top) < 1
  const middle = sameLine ? (input.start.left + input.end.left) / 2 : input.start.left
  const most = Math.max(0, input.fieldWidth - input.barWidth)
  const left = Math.min(Math.max(0, middle - input.barWidth / 2), most)
  return { left: Math.round(left), top: Math.round(input.start.top - input.barHeight - input.gap) }
}
