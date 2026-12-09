import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react"
import { focusKind } from "./keyboard.js"
import { Menu } from "./Menu.js"
import type { MenuItem } from "./menuTypes.js"
import { clampMenuPosition, isMenuKey, wantsNativeMenu } from "./menuItems.js"

export interface ContextMenuRequest {
  label: string
  items: MenuItem[]
  at: { x: number; y: number }
  // Where focus goes back to on Esc.
  origin: HTMLElement
  returnTo: Element | null
}

type OpenMenu = (request: ContextMenuRequest) => void
export type MenuBuild = () => { label: string; items: MenuItem[] } | null

const KEYBOARD_ECHO_MS = 500

export const ContextMenuContext = createContext<OpenMenu>(() => undefined)

// Some browsers follow the Menu key with a contextmenu event of their own.
let keyboardOpenedAt = 0

function anchorPoint(element: HTMLElement): { x: number; y: number } {
  const rect = element.getBoundingClientRect()
  return { x: rect.left + 8, y: rect.bottom }
}

function onSelectedText(target: EventTarget): boolean {
  const selection = window.getSelection()
  return selection !== null && !selection.isCollapsed && target instanceof Node && selection.containsNode(target, true)
}

export function useContextMenu(build: MenuBuild) {
  const open = useContext(ContextMenuContext)

  const onContextMenu = (event: MouseEvent<HTMLElement>): void => {
    if (Date.now() - keyboardOpenedAt < KEYBOARD_ECHO_MS) {
      event.preventDefault()
      return
    }
    const target = event.target
    const onLinkOrField = target instanceof Element && target.closest("a, input, textarea, select, [contenteditable='true']") !== null
    if (wantsNativeMenu({ shiftKey: event.shiftKey, onLinkOrField, onSelectedText: onSelectedText(target) })) return
    const menu = build()
    if (!menu || menu.items.length === 0) return
    event.preventDefault()
    event.stopPropagation()
    const origin = event.currentTarget
    // A keyboard-made event has no pointer position.
    const at = event.clientX === 0 && event.clientY === 0 ? anchorPoint(origin) : { x: event.clientX, y: event.clientY }
    open({ ...menu, at, origin, returnTo: document.activeElement })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (!isMenuKey(event.key, event.shiftKey) || focusKind(event.target) === "text") return
    const menu = build()
    if (!menu || menu.items.length === 0) return
    event.preventDefault()
    event.stopPropagation()
    keyboardOpenedAt = Date.now()
    const origin = event.target instanceof HTMLElement ? event.target : event.currentTarget
    open({ ...menu, at: anchorPoint(origin), origin, returnTo: document.activeElement })
  }

  // A left click that opens the same menu, e.g. on an avatar.
  const onOpenClick = (event: MouseEvent<HTMLElement>): void => {
    const menu = build()
    if (!menu || menu.items.length === 0) return
    event.preventDefault()
    event.stopPropagation()
    const origin = event.currentTarget
    const at = event.clientX === 0 && event.clientY === 0 ? anchorPoint(origin) : { x: event.clientX, y: event.clientY }
    open({ ...menu, at, origin, returnTo: document.activeElement })
  }

  return { onContextMenu, onKeyDown, onOpenClick }
}

function refocus(request: ContextMenuRequest): void {
  request.origin.focus({ preventScroll: true })
  if (document.activeElement !== request.origin && request.returnTo instanceof HTMLElement) request.returnTo.focus({ preventScroll: true })
}

export function ContextMenu({ request, onClose }: { request: ContextMenuRequest; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const rect = element.getBoundingClientRect()
    setPosition(clampMenuPosition(request.at, { width: rect.width, height: rect.height }, { width: window.innerWidth, height: window.innerHeight }))
  }, [request])

  useEffect(() => {
    const close = (): void => onClose()
    window.addEventListener("scroll", close, true)
    window.addEventListener("resize", close)
    window.addEventListener("blur", close)
    return () => {
      window.removeEventListener("scroll", close, true)
      window.removeEventListener("resize", close)
      window.removeEventListener("blur", close)
    }
  }, [onClose])

  const close = (back: boolean): void => {
    if (back) refocus(request)
    onClose()
  }

  // Measured first at the pointer, then moved inside the window; opacity, not visibility, so focus can land.
  const style = position === null ? { left: request.at.x, top: request.at.y, opacity: 0 } : position
  return (
    <div ref={box} className="context-menu" style={style}>
      <Menu label={request.label} items={request.items} onClose={close} className="context-menu-list" />
    </div>
  )
}
