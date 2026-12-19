import { createContext, useContext, useEffect } from "react"

// Set by the new lead shell around the lead chat. The chat reads it to show the dots bubble, and tells it when the lead works.
export interface LeadShellValue {
  reportWorking: (working: boolean) => void
}

export const LeadShellContext = createContext<LeadShellValue | null>(null)

export function useLeadShellValue(): LeadShellValue | null {
  return useContext(LeadShellContext)
}

export function useReportWorking(shell: LeadShellValue | null, working: boolean): void {
  useEffect(() => {
    if (shell === null) return
    shell.reportWorking(working)
    return () => shell.reportWorking(false)
  }, [shell, working])
}
