// Taking the owner to one setting: opens any closed Advanced around it first.

export interface Foldable {
  open?: boolean
  parentElement: Foldable | null
  closest(selector: string): Foldable | null
}

export function openAround(element: Foldable): void {
  for (let fold = element.closest("details"); fold !== null; fold = fold.parentElement?.closest("details") ?? null) fold.open = true
}

const TRIES = 20
const RETRY_MS = 100

// Waits a little for a row that its panel still loads. Returns what stops the wait.
export function revealSetting(id: string, block: ScrollLogicalPosition, flash: boolean): () => void {
  let timer = 0
  const look = (left: number): void => {
    const element = document.getElementById(id)
    if (element === null) {
      if (left > 0) timer = window.setTimeout(() => look(left - 1), RETRY_MS)
      return
    }
    openAround(element as Foldable)
    element.scrollIntoView({ block })
    if (!flash) return
    element.classList.add("flash")
    window.setTimeout(() => element.classList.remove("flash"), 1600)
  }
  timer = window.setTimeout(() => look(TRIES), 0)
  return () => window.clearTimeout(timer)
}
