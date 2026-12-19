import { useEffect, useState } from "react"
import { isProofSources, type ProofSources } from "../../src/shared/proofFacts.js"
import { apiFetch } from "./apiFetch.js"

// What backs a proof card: PR facts, before/after shots and the lead reply (GET /api/lead-desk/decisions/:id/proof).
// null while it loads, when the server has none or when the device may not ask: each row then simply isn't there.

export async function fetchProofSources(cardId: string): Promise<ProofSources | null> {
  try {
    const response = await apiFetch(`/api/lead-desk/decisions/${encodeURIComponent(cardId)}/proof`, { cache: "no-store" })
    if (!response.ok) return null
    const body: unknown = await response.json()
    return isProofSources(body) ? body : null
  } catch {
    return null
  }
}

export function useProofSources(cardId: string, enabled: boolean): ProofSources | null {
  const [sources, setSources] = useState<ProofSources | null>(null)
  useEffect(() => {
    setSources(null)
    if (!enabled) return
    let live = true
    void fetchProofSources(cardId).then((found) => {
      if (live) setSources(found)
    })
    return () => {
      live = false
    }
  }, [cardId, enabled])
  return sources
}
