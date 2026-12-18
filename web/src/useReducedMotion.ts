import { useEffect, useState } from "react"

// True while the system asks for less motion; follows a change at once.
export function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(() => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches)
  useEffect(() => {
    if (typeof matchMedia !== "function") return
    const query = matchMedia("(prefers-reduced-motion: reduce)")
    const onChange = (): void => setReduce(query.matches)
    query.addEventListener("change", onChange)
    return () => query.removeEventListener("change", onChange)
  }, [])
  return reduce
}
