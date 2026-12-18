// The send animation, WhatsApp style: the real bubble slides up a short way and fades in; the feed glides down with it.
// Pure rules here; sendSlide.ts plays it on the bubble that arrives.

export const SEND_MS = 220
export const SEND_RISE_PX = 14
export const SEND_SCALE = 0.96
export const SEND_EASE = "cubic-bezier(0.22, 1, 0.36, 1)"
// How long after pressing Send a new own bubble still counts as that send's.
export const SEND_WINDOW_MS = 4000

export interface SlideSpec {
  keyframes: Keyframe[]
  options: KeyframeAnimationOptions
}

// transform and opacity only. Null with reduced motion: the bubble just appears.
export function slideSpec(reducedMotion: boolean): SlideSpec | null {
  if (reducedMotion) return null
  return {
    keyframes: [
      { transform: `translateY(${SEND_RISE_PX}px) scale(${SEND_SCALE})`, opacity: 0 },
      { transform: "none", opacity: 1 },
    ],
    options: { duration: SEND_MS, easing: SEND_EASE },
  }
}

// How the feed follows a new message at the bottom: gliding for the user's own send, else as before.
export function followBehavior(sending: boolean, reducedMotion: boolean): ScrollBehavior {
  return sending && !reducedMotion ? "smooth" : "auto"
}

// One send's moment: open when Send is pressed, closed by the first own bubble that arrives (it animates once), by a failure, or by time.
export class SendWindow {
  private until = 0

  open(now: number): void {
    this.until = now + SEND_WINDOW_MS
  }

  close(): void {
    this.until = 0
  }

  active(now: number): boolean {
    return now < this.until
  }

  // True once for the bubble that answers this send.
  claim(now: number): boolean {
    if (!this.active(now)) return false
    this.until = 0
    return true
  }
}
