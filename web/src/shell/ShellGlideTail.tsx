import type { CSSProperties } from "react"
import { ShellCanvas } from "./ShellCanvas.js"
import { TINY_SHELL_PX } from "./shellGlide.js"
import type { ShellGlideView } from "./useShellGlide.js"

// In the lead chat the tiny Shell is the working signal: it breathes centred after the last message, above any card, only while the lead works. A reply that arrives live turns it into that reply's avatar (useShellGlide.ts).
export function ShellGlideTail({ view }: { view: ShellGlideView }) {
  if (!view.show) return null
  const { placed } = view
  const style = placed === null ? undefined : ({ position: "absolute", left: placed.x - TINY_SHELL_PX / 2, top: placed.y - TINY_SHELL_PX / 2, width: TINY_SHELL_PX, height: TINY_SHELL_PX, padding: 0, pointerEvents: "none" } as CSSProperties)
  return (
    <li ref={view.tail} className={`shell-tail${placed === null ? "" : " flying"}`} aria-hidden="true" style={style}>
      <ShellCanvas size="tiny" tail width={TINY_SHELL_PX} height={TINY_SHELL_PX} state={view.state} />
    </li>
  )
}
