import { createContext, useContext, useEffect } from "react"

// A space's setting loads its own value, so each one tells the closed Advanced around it whether it differs from the default.
export const AdvancedChangesContext = createContext<((id: string, changed: boolean) => void) | null>(null)

export function useReportChanged(id: string, changed: boolean): void {
  const report = useContext(AdvancedChangesContext)
  useEffect(() => {
    report?.(id, changed)
    return () => report?.(id, false)
  }, [report, id, changed])
}

export function withChange(ids: readonly string[], id: string, changed: boolean): readonly string[] {
  if (ids.includes(id) === changed) return ids
  return changed ? [...ids, id] : ids.filter((one) => one !== id)
}
