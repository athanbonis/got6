import { useEffect, useState, type RefObject } from "react"
import "./shell.css"

// The size of a box, kept up to date; the lead chat's frame (leadShell/LeadShellFrame.tsx) draws its shell by it.
export function useBox(ref: RefObject<HTMLElement | null>): { w: number; h: number } {
  const [box, setBox] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const read = (): void => setBox({ w: Math.round(el.clientWidth), h: Math.round(el.clientHeight) })
    read()
    const watch = new ResizeObserver(read)
    watch.observe(el)
    return () => watch.disconnect()
  }, [ref])
  return box
}
