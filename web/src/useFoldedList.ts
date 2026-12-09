import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type RefObject } from "react"
import { trapTarget } from "./layout.js"

export interface FoldedList {
  listColumn: RefObject<HTMLDivElement | null>
  onListClick: (event: MouseEvent<HTMLDivElement>) => void
  onListKey: (event: KeyboardEvent<HTMLDivElement>) => void
}

// Focus and keys for the list column while it is folded over the main area.
export function useFoldedList(listShown: boolean, closeList: (backToRail: boolean) => void, onPicked: () => void): FoldedList {
  const listColumn = useRef<HTMLDivElement>(null)

  // The folded list takes focus when it opens: its current entry, else its first control.
  useEffect(() => {
    if (!listShown) return
    const column = listColumn.current
    const entry = column?.querySelector<HTMLElement>("[aria-current='page'], .activity-row.opened, .activity-row.recent")
    const first = column?.querySelector<HTMLElement>("button:not(:disabled)")
    const focusTo = entry ?? first
    focusTo?.focus()
  }, [listShown])

  // Picking what is already open changes no route, so the folded list is closed here.
  const onListClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (!listShown || !(event.target instanceof Element)) return
    if (event.target.closest("button.nav-item, button.activity-row") === null) return
    closeList(false)
    onPicked()
  }

  // While the folded list is open, Tab stays inside it.
  const onListKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!listShown || event.key !== "Tab") return
    const controls = [...(listColumn.current?.querySelectorAll<HTMLElement>("button:not(:disabled), input, [tabindex='0']") ?? [])]
    const index = controls.findIndex((control) => control === document.activeElement)
    const next = trapTarget(controls.length, index, event.shiftKey)
    if (next === null) return
    event.preventDefault()
    controls[next]?.focus()
  }

  return { listColumn, onListClick, onListKey }
}
