// The one rule for when an agent is idle, shared by the page and the server. Agent-neutral.

// In a turn, or stopped on the owner.
export function inTurn(status: string): boolean {
  return status === "working" || status === "blocked"
}

// Can take a typed message now. Background helpers don't count: the agent's prompt takes text while they run.
export function takesMessage(agent: { status: string }): boolean {
  return !inTurn(agent.status)
}

// Can take a lead message now: as takesMessage, or working when its kind takes input mid-turn. Never while blocked
// (an Allow / Deny waits): typed text then could land as the answer.
export function takesLeadMessage(agent: { status: string }, midTurn: boolean): boolean {
  return takesMessage(agent) || (midTurn && agent.status === "working")
}

// Can be switched, started fresh or ended: that would stop running helpers, so they must be done too.
export function canRestart(agent: { status: string }, helpers: number): boolean {
  return !inTurn(agent.status) && helpers === 0
}
