import { useEffect, useState } from "react"
import { CHECK_IDS, type SetupCheck } from "../../src/shared/firstRun.js"
import { problemNote } from "./firstRun.js"
import { fetchCheck, fetchSetup } from "./setupApi.js"

// After "Skip setup", checks run quietly; a missing tool shows as one small note. Re-reads when `again` changes (the setup dialog closed).
export function useSetupNote(again: unknown): string | null {
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void fetchSetup().then(async (view) => {
      if (view?.progress.skippedAll !== true) return live && setNote(null)
      const checks = await Promise.all(CHECK_IDS.map((id) => fetchCheck(id)))
      if (live) setNote(problemNote(checks.filter((check): check is SetupCheck => check !== null)))
    })
    return () => {
      live = false
    }
  }, [again])
  return note
}
