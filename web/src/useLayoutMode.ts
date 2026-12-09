import { useEffect, useState } from "react"
import { layoutMode, type LayoutMode } from "./layout.js"

export function useLayoutMode(): LayoutMode {
  const [mode, setMode] = useState<LayoutMode>(() => layoutMode(window.innerWidth))
  useEffect(() => {
    const onResize = (): void => setMode(layoutMode(window.innerWidth))
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])
  return mode
}
