import { useState } from "react"
import type { CardAction } from "../../src/shared/cardActions.js"
import type { Decision } from "../../src/shared/leadDesk.js"
import { confirmFor, leadDeskErrorText } from "./leadDesk.js"
import { answerDecision, answerToLead, answerTyped, dismissDecision, type LeadDeskResult } from "./leadDeskApi.js"

export interface DecisionAnswer {
  busy: boolean
  error: string | null
  // Kept in its box until it was sent.
  typed: string
  setTyped: (text: string) => void
  // Picks an option, or asks "Sure?" first when its action needs it.
  choose: (option: number) => void
  sendTyped: () => Promise<void>
  dismiss: () => Promise<boolean>
  toLead: () => Promise<boolean>
  confirming: number | null
  sure: CardAction | null
  confirm: () => void
  cancelConfirm: () => void
}

// One card's answers, shared by the desk's Decisions and the Lead home.
export function useDecisionAnswer(decision: Decision, onChanged: () => void): DecisionAnswer {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [typed, setTyped] = useState("")
  const [confirming, setConfirming] = useState<number | null>(null)
  const act = async (run: () => Promise<LeadDeskResult>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    const result = await run()
    setBusy(false)
    if (!result.ok) setError(leadDeskErrorText(result.error, result.device))
    onChanged()
    return result.ok
  }
  const answer = (option: number): Promise<boolean> => act(() => answerDecision(decision.id, option, decision.options[option] ?? ""))
  return {
    busy,
    error,
    typed,
    setTyped,
    choose: (option) => (confirmFor(decision, option) === null ? void answer(option) : setConfirming(option)),
    sendTyped: async () => {
      if (await act(() => answerTyped(decision.id, typed))) setTyped("")
    },
    dismiss: () => act(() => dismissDecision(decision.id)),
    toLead: () => act(() => answerToLead(decision.id)),
    confirming,
    sure: confirming === null ? null : confirmFor(decision, confirming),
    confirm: () => {
      if (confirming === null) return
      setConfirming(null)
      void answer(confirming)
    },
    cancelConfirm: () => setConfirming(null),
  }
}
