export const COMMANDS_KEEP_MS = 60_000

// A kept command list belongs to one agent on one engine and model: a change of either asks again at once.
export function commandsKey(paneId: string, agentType: string, model: string | null): string {
  return `${paneId}\n${agentType}\n${model ?? ""}`
}

export function commandsFresh(at: number, now: number): boolean {
  return now - at < COMMANDS_KEEP_MS
}
