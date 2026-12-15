import type { SetupCheckId } from "../../src/shared/firstRun.js"
import { TOOL_MARKS } from "./toolMarks.js"

// Decorative: show the tool's name (TOOL_MARKS[id].name) beside it. dark: the theme's own scheme, not the system's.
export function ToolMark({ id, dark, size = 20 }: { id: SetupCheckId; dark: boolean; size?: number }) {
  const { art } = TOOL_MARKS[id]
  if (art.kind === "icon") {
    return (
      <svg className="tool-mark" viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" focusable="false">
        <path d={art.path} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  }
  const tile = art.tile && dark ? { background: "#ffffff", borderRadius: 4, padding: 2, boxSizing: "border-box" as const } : {}
  return <img className="tool-mark" src={dark ? art.onDark : art.onLight} width={size} height={size} alt="" style={{ objectFit: "contain", ...tile }} />
}
