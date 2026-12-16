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

// The turn running now was started by Got6 itself (system: a handover's first message, say): a system prompt since the
// pane's last reply. Its reply answers Got6, so a lead message typed into it mid-turn would be stored before that
// reply and look answered by it; the lead's message waits for the turn to end instead.
export function inGot6Turn(messages: readonly { kind: string; paneId: string; system?: boolean }[], paneId: string): boolean {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message?.paneId !== paneId) continue
    if (message.kind === "reply") return false
    if (message.kind === "prompt" && message.system === true) return true
  }
  return false
}

// Can be switched, started fresh or ended: that would stop running helpers, so they must be done too.
export function canRestart(agent: { status: string }, helpers: number): boolean {
  return !inTurn(agent.status) && helpers === 0
}
