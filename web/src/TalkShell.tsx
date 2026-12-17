import { useEffect, useRef } from "react"
import "./shell/shell.css"
import { ShellCanvas } from "./shell/ShellCanvas.js"
import { useReducedMotion } from "./useReducedMotion.js"
import { levelTarget, shellLook, smoothLevel } from "./talkShellMotion.js"
import type { OrbLook } from "./talkOverlayView.js"

// Talk mode's visual: the top bar's still shell (LeadGraphToggle's ShellCanvas), centred, breathing slowly (CSS, about 4 s). While the mic hears the
// owner, its level swells the shell a little on top. Only transform and opacity move; with reduced motion it holds still.
export function TalkShell({ orb, level }: { orb: OrbLook; level: { current: number } }) {
  const inner = useRef<HTMLDivElement>(null)
  const reduce = useReducedMotion()
  useEffect(() => {
    const node = inner.current
    if (node === null || reduce) return
    let smooth = 0
    let last = performance.now()
    let frame = 0
    const tick = (now: number): void => {
      smooth = smoothLevel(smooth, orb === "busy" ? 0 : levelTarget(level.current), now - last)
      last = now
      const look = shellLook(smooth)
      node.style.transform = `scale(${look.scale.toFixed(3)})`
      node.style.opacity = look.opacity.toFixed(3)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      node.style.transform = ""
      node.style.opacity = ""
    }
  }, [orb, level, reduce])
  return (
    <div className={`talk-shell ${orb}`} aria-hidden="true">
      <div className="talk-shell-level" ref={inner}>
        <ShellCanvas size="tiny" width={176} height={176} state="idle" moving={false} />
      </div>
    </div>
  )
}
