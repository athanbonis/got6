import { drawDue, frameStep, loopNeeded, MIN_DT, type Drawable } from "./shellScheduler.js"

// The one requestAnimationFrame loop for every shell on the page. It sleeps with no shells and while the tab is hidden.

export interface LoopShell extends Drawable {
  // Moves the shell's own clocks on by dt seconds.
  tick: (dt: number) => void
  draw: () => void
}

const shells = new Set<LoopShell>()
let running = false
let last = 0

function frame(now: number): void {
  if (!loopNeeded(shells.size, document.hidden)) {
    running = false
    return
  }
  requestAnimationFrame(frame)
  const dt = frameStep({ now, last, hidden: document.hidden })
  if (dt === null || dt < MIN_DT) return
  last = now
  for (const shell of shells) {
    if (shell.visible) {
      shell.waited += dt
      shell.tick(dt)
    }
    if (drawDue(shell)) {
      shell.draw()
      shell.waited = 0
      shell.dirty = false
    }
  }
}

function wake(): void {
  if (running || !loopNeeded(shells.size, document.hidden)) return
  running = true
  last = performance.now()
  requestAnimationFrame(frame)
}

export function addShell(shell: LoopShell): () => void {
  shells.add(shell)
  wake()
  return () => {
    shells.delete(shell)
  }
}

if (typeof document !== "undefined") document.addEventListener("visibilitychange", wake)
