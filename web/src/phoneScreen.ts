// Phone width: the same line the compact layout uses (layout.ts) and phoneLayout.css.
export const PHONE_QUERY = "(max-width: 559px)"
// A finger, at any width: a phone on its side is wider than PHONE_QUERY.
export const TOUCH_QUERY = "(pointer: coarse)"

// Smaller changes are the address bar coming and going; a keyboard takes far more.
const KEYBOARD_MIN_PX = 120
// Zoomed in with two fingers, the visible part is small without any keyboard.
const ZOOMED_SCALE = 1.05

export interface ScreenView {
  // The page's full height, keyboard or not.
  pageHeight: number
  // The part that shows, and how far down the page it starts.
  height: number
  offsetTop: number
  scale: number
}

// Where the app goes while the on-screen keyboard is up, or null when it is not.
export function aboveKeyboard({ pageHeight, height, offsetTop, scale }: ScreenView): { height: number; top: number } | null {
  if (scale > ZOOMED_SCALE || pageHeight - height < KEYBOARD_MIN_PX) return null
  return { height: Math.round(height), top: Math.max(0, Math.round(offsetTop)) }
}

// The height that really shows: iOS keeps innerHeight as it was when the keyboard opens.
export function shownHeight(): number {
  const view = window.visualViewport
  // Times the scale: zooming in with two fingers is not a smaller screen.
  return view ? Math.min(window.innerHeight, view.height * view.scale) : window.innerHeight
}

// Keeps the app above the on-screen keyboard: phoneLayout.css reads these. Desktops have no such keyboard, so nothing is set there.
export function watchKeyboard(): void {
  const view = window.visualViewport
  if (!view) return
  const root = document.documentElement
  const fit = (): void => {
    const spot = aboveKeyboard({ pageHeight: Math.max(window.innerHeight, root.clientHeight), height: view.height, offsetTop: view.offsetTop, scale: view.scale })
    if (spot === null) {
      delete root.dataset.keyboard
      root.style.removeProperty("--screen-h")
      root.style.removeProperty("--screen-top")
      return
    }
    root.dataset.keyboard = "open"
    root.style.setProperty("--screen-h", `${spot.height}px`)
    root.style.setProperty("--screen-top", `${spot.top}px`)
  }
  view.addEventListener("resize", fit)
  view.addEventListener("scroll", fit)
  fit()
}

export function isHandheld(): boolean {
  return window.matchMedia(`${PHONE_QUERY}, ${TOUCH_QUERY}`).matches
}
