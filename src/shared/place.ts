// Where an agent runs: an agent kind on its own login (provider null) or on an API provider the kind can use. Agent-neutral.

export interface Place {
  kind: string
  provider: string | null
}

// A place with the model and effort picked there; null keeps the kind's (or provider's) own default.
export interface PlacePick extends Place {
  model: string | null
  effort: string | null
}

export const samePlace = (a: Place, b: Place): boolean => a.kind === b.kind && (a.provider ?? null) === (b.provider ?? null)

export const placeKey = (place: Place): string => (place.provider === null ? place.kind : `${place.kind}:${place.provider}`)

// What a place switch did, or will do: same (model or effort, same session), fresh (a new session with a handover note),
// resume (back to an earlier session there), queued (after the turn the agent is in), none (nothing changes).
export type SwitchDone = "same" | "fresh" | "resume" | "queued" | "none"
