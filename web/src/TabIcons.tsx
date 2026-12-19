import { useMemo } from "react"
import { shellPaths } from "./shell/shellPaths.js"

// The top bar's Lead glyph, drawn here in the shell's style, no icon set.
// It is the shell itself, drawn from the same shape module as the graph (shell/shellPaths.ts).
// Colour is currentColor (the tab sets it); non-scaling strokes stay one crisp line at any size.

const LEAD_PX = 24

export function LeadIcon({ className }: { className?: string }) {
  const paths = useMemo(() => shellPaths(LEAD_PX, window.devicePixelRatio), [])
  return (
    <svg className={className} width={LEAD_PX} height={LEAD_PX} viewBox={`0 0 ${LEAD_PX} ${LEAD_PX}`} aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeLinejoin="round" strokeLinecap="round">
        {paths.map((p, i) => (
          <path key={i} d={p.d} strokeWidth={p.width} strokeOpacity={p.opacity} vectorEffect="non-scaling-stroke" />
        ))}
      </g>
    </svg>
  )
}
