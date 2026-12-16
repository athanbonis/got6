// Messages sent while a Codex turn runs go to it with turn/steer (TurnSteerParams: threadId, input, expectedTurnId; the
// reply is {turnId}; it fails when expectedTurnId is not the active turn). Checked with codex 0.178.0.

// What the running turn is, as far as Got6 knows.
export interface SteerFacts {
  ready: boolean
  broken: boolean
  // A turn is running and Codex has said which one (the answer to its turn/start).
  turnId: string | null
  // turn/start is still waiting for its answer.
  starting: boolean
  // A steer for this turn was refused, so nothing later may pass it.
  blocked: boolean
  // A steer is waiting for its answer: one at a time, so the order holds whatever Codex says.
  inFlight: boolean
}

// Only the first message in line may be steered, and only into a turn that is known and not past a refusal.
// skill: a "/name" command (it becomes "$name"); it keeps a turn of its own, as before (not known to work as a steer).
export function mayTakeSteer(facts: SteerFacts, skill: boolean): boolean {
  return facts.ready && !facts.broken && facts.turnId !== null && !facts.starting && !facts.blocked && !facts.inFlight && !skill
}
