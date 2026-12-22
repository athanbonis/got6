// The projects rail hides while the shell is forward, so the frame's middle moves; the drawing glides there instead of jumping.

// The same time and curve as the shell's own change (.ls-art in leadShell.css).
const SLIDE_MS = 750
const SLIDE_EASE = "cubic-bezier(0.3, 0.7, 0.2, 1)"
const FADE_MS = 250
// What is centred in the frame and stays on screen through the change.
const CENTRED = ":scope > :is(.ls-bg, .ls-chat, .ls-back, .ls-sum)"

// Where a centred part starts, in px from its new place, so it is drawn where it was. sliding: how far off a slide still under way has it.
export function slideFrom(was: number, now: number, sliding = 0): number {
  return was <= 0 || now <= 0 || was === now ? 0 : (was - now) / 2 + sliding
}

// Runs before the paint, with the frame at its new width. With reduced motion nothing travels: the drawing fades in at its new place.
export function slideCentred(frame: HTMLElement, was: number, now: number, reduce: boolean): void {
  if (was <= 0 || now <= 0 || was === now) return
  for (const part of frame.querySelectorAll<HTMLElement>(CENTRED)) {
    const sliding = Number.parseFloat(getComputedStyle(part).translate) || 0
    for (const old of part.getAnimations()) if (old.id === "ls-slide") old.cancel()
    if (!reduce) part.animate({ translate: [`${slideFrom(was, now, sliding)}px 0`, "0 0"] }, { id: "ls-slide", duration: SLIDE_MS, easing: SLIDE_EASE })
    else if (part.classList.contains("ls-bg")) part.animate({ opacity: [0, 1] }, { id: "ls-slide", duration: FADE_MS })
  }
}
