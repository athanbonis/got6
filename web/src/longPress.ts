// Long-press on a touch screen opens a message's actions, like a messenger. Pure rules; the hook is useLongPress.

export const LONG_PRESS_MS = 450
// A finger wobbles; further than this is a scroll, not a press.
export const LONG_PRESS_SLOP_PX = 10
// The click that follows the lifted finger is swallowed for this long, so it cannot close the sheet just opened.
export const SWALLOW_CLICK_MS = 700

// Links, buttons, chips and fields keep their own press and long-press.
export const OWN_PRESS_SELECTOR = "a, button, input, textarea, select, label, [contenteditable='true'], .path-link, .paste-chip"

// Set on the message while a finger is down on it: CSS turns off the phone's text selection and callout for that time.
export const PRESSING_ATTRIBUTE = "data-long-press"

export function startsLongPress(pointerType: string, button: number, onOwnTarget: boolean): boolean {
  return pointerType === "touch" && button === 0 && !onOwnTarget
}

export function pressMoved(from: { x: number; y: number }, x: number, y: number): boolean {
  return Math.hypot(x - from.x, y - from.y) > LONG_PRESS_SLOP_PX
}
