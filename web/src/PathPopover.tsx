import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react"
import { createPortal } from "react-dom"
import { copyText } from "./clipboard.js"
import { clampMenuPosition } from "./menuItems.js"

// A long-press on a path chip (touch fires contextmenu) shows the full path and a Copy path button.
export function usePathPopover(path: string) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const onContextMenu = (event: MouseEvent<HTMLElement>): void => {
    event.preventDefault()
    event.stopPropagation()
    const rect = event.currentTarget.getBoundingClientRect()
    setAt({ x: rect.left, y: rect.bottom + 6 })
  }
  const popover = at === null ? null : <PathPopover path={path} at={at} onClose={() => setAt(null)} />
  return { onContextMenu, popover }
}

function PathPopover({ path, at, onClose }: { path: string; at: { x: number; y: number }; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const [copied, setCopied] = useState<boolean | null>(null)
  useLayoutEffect(() => {
    const rect = box.current?.getBoundingClientRect()
    if (rect) setPos(clampMenuPosition(at, { width: rect.width, height: rect.height }, { width: window.innerWidth, height: window.innerHeight }))
  }, [at])
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose()
    }
    const onDown = (event: Event): void => {
      if (!box.current?.contains(event.target as Node)) onClose()
    }
    document.addEventListener("keydown", onKey)
    document.addEventListener("pointerdown", onDown, true)
    return () => {
      document.removeEventListener("keydown", onKey)
      document.removeEventListener("pointerdown", onDown, true)
    }
  }, [onClose])
  return createPortal(
    <div ref={box} className="path-popover" role="dialog" aria-label="Full path" style={pos ?? { left: at.x, top: at.y, opacity: 0 }}>
      <code>{path}</code>
      <button
        type="button"
        className="btn"
        onClick={() => {
          void copyText(path).then((ok) => {
            setCopied(ok)
            if (ok) window.setTimeout(onClose, 700)
          })
        }}
      >
        {copied === true ? "Copied" : copied === false ? "Can't copy" : "Copy path"}
      </button>
    </div>,
    document.body,
  )
}
