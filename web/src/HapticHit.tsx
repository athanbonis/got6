import { useRef } from "react"
import { useHapticSwitch } from "./haptics.js"
import "./haptics.css"

// Put inside a button that calls tap(). On an iPhone with haptics on, an invisible label covers the button and wraps a
// switch checkbox: the finger's tap lands on the label, the label toggles the switch, and iOS plays its tick. The
// label's click bubbles to the button as usual; the switch's own forwarded click is stopped so the button's handler
// runs once. If the label moves focus to the switch, it goes back where it was, so Send keeps the keyboard open.
// Renders nothing elsewhere.
export function HapticHit() {
  return useHapticSwitch() ? <HapticLabel /> : null
}

export function HapticLabel() {
  const before = useRef<Element | null>(null)
  return (
    <label className="haptic-hit" aria-hidden="true" onPointerDown={() => { before.current = document.activeElement }}>
      {/* "switch" must be a string: React drops an unknown attribute given as true. */}
      <input
        type="checkbox"
        tabIndex={-1}
        {...{ switch: "" }}
        onClick={(event) => event.stopPropagation()}
        onFocus={(event) => {
          const back = before.current
          before.current = null
          if (back instanceof HTMLElement && back !== event.currentTarget && back !== document.body) back.focus({ preventScroll: true })
        }}
      />
    </label>
  )
}
