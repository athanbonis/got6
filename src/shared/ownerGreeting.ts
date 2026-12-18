// The lead's first-run greeting. Fixed text written by Got6 itself: no model call, not a lead message, no cards.

export const OWNER_GREETING: readonly string[] = [
  "Hi, I'm your lead. Give me jobs here and I'll hand them to agents, keep an eye on them and only bring you decisions.",
  "A few things help me: what should I call you, how do you like replies (short or detailed), and what are your main projects?",
]

export interface GreetingFacts {
  // The profile and the seen mark have been read.
  loaded: boolean
  // Empty lists while the engine is down mean nothing is known, not a new install.
  engineUp: boolean
  leadMessages: number
  profileEmpty: boolean
  seen: boolean
}

export function showOwnerGreeting(facts: GreetingFacts): boolean {
  return facts.loaded && facts.engineUp && !facts.seen && facts.leadMessages === 0 && facts.profileEmpty
}
