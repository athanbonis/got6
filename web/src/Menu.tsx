import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from "react"
import { ActionIcon } from "./ActionIcon.js"
import { firstFocusIndex, menuKeyIndex } from "./menuKeys.js"
import type { MenuItem } from "./menuTypes.js"

interface MenuProps {
  label: string
  items: MenuItem[]
  // refocus: put focus back where the menu was opened from.
  onClose: (refocus: boolean) => void
  className: string
  style?: CSSProperties
  // The button that toggles the menu; a press on it is not an outside click.
  anchor?: RefObject<HTMLElement | null>
}

// How many menus are open; app shortcuts wait while any is.
let openMenus = 0

export function anyMenuOpen(): boolean {
  return openMenus > 0
}

// A sheet is a menu too: shortcuts wait for it.
export function useCountsAsMenu(): void {
  useEffect(() => {
    openMenus++
    return () => {
      openMenus--
    }
  }, [])
}

export function Menu({ label, items, onClose, className, style, anchor }: MenuProps) {
  const list = useRef<HTMLUListElement>(null)
  const entries = (): HTMLButtonElement[] => [...(list.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])]

  // Read once: later item changes must not move focus.
  const [first] = useState(() => firstFocusIndex(items))
  useCountsAsMenu()
  useEffect(() => {
    const target = first === -1 ? list.current : list.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')[first]
    target?.focus()
  }, [first])

  useEffect(() => {
    const onPointer = (event: MouseEvent): void => {
      const target = event.target
      if (target instanceof Node && (list.current?.contains(target) || anchor?.current?.contains(target))) return
      onClose(false)
    }
    document.addEventListener("mousedown", onPointer)
    return () => document.removeEventListener("mousedown", onPointer)
  }, [onClose, anchor])

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>): void => {
    // The menu owns the keyboard while open; app shortcuts wait.
    event.stopPropagation()
    if (event.key === "Escape") {
      event.preventDefault()
      onClose(true)
      return
    }
    if (event.key === "Tab") {
      onClose(false)
      return
    }
    const all = entries()
    const next = menuKeyIndex(event.key, all.findIndex((entry) => entry === document.activeElement), all.length)
    if (next === null) return
    event.preventDefault()
    all[next]?.focus()
  }

  return (
    <ul ref={list} className={`menu ${className}`} style={style} role="menu" aria-label={label} tabIndex={-1} onKeyDown={onKeyDown}>
      {items.map((item) => (
        <li key={item.label} role="none">
          <button
            type="button"
            role="menuitem"
            className={`menu-item${item.danger ? " danger" : ""}`}
            aria-disabled={item.disabled === true ? true : undefined}
            onClick={() => {
              if (item.disabled === true) return
              onClose(true)
              item.onSelect()
            }}
          >
            <span className="menu-icon">{item.icon ? <ActionIcon name={item.icon} /> : null}</span>
            <span className="menu-label">{item.label}</span>
            {item.hint ? <span className="menu-hint muted small">{item.hint}</span> : null}
          </button>
        </li>
      ))}
    </ul>
  )
}
