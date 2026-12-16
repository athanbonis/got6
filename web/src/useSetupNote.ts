import { useEffect, useState } from "react"
import type { SetupCheck } from "../../src/shared/firstRun.js"
import { problemNote } from "./firstRun.js"
import { someAgentWorks } from "./setupAgents.js"
import { fetchCheck, fetchChoices, fetchSetup } from "./setupApi.js"
import { NEEDED_IDS } from "./toolsView.js"

// After "Skip setup", checks run quietly; no working agent or a missing tool shows as one small note. Re-reads when `again` changes (the setup dialog closed).
export function useSetupNote(again: unknown): string | null {
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void fetchSetup().then(async (view) => {
      if (view?.progress.skippedAll !== true) return live && setNote(null)
      const [checks, agents] = await Promise.all([Promise.all(NEEDED_IDS.map((id) => fetchCheck(id))), fetchChoices()])
      const works = agents === null ? null : someAgentWorks(agents.choices, agents.picks)
      if (live) setNote(problemNote(checks.filter((check): check is SetupCheck => check !== null), works))
    })
    return () => {
      live = false
    }
  }, [again])
  return note
}
