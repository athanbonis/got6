import { useContext, useEffect, useMemo } from "react"
import type { Agent } from "../../src/shared/types.js"
import { resolveTarget } from "./derive.js"
import { createTypingReporter, PresenceContext, typingLine } from "./presence.js"
import { sendTyping } from "./talkApi.js"

// A message box's side of presence: tells the server which agent it types to (at most every two seconds), stops on
// empty, send, leave and unmount, and gives the quiet "Typing on <device>" line for another page typing here.
export function useTypingPresence(text: string, agents: Agent[]): { line: string | null; stopped: () => void } {
  const reporter = useMemo(() => createTypingReporter(sendTyping, Date.now), [])
  const target = text.trim() === "" ? null : resolveTarget(text, agents)
  const paneId = target !== null && "paneId" in target ? target.paneId : null
  useEffect(() => {
    if (paneId === null) reporter.stopped()
    else reporter.typed(paneId)
  }, [reporter, paneId, text])
  useEffect(() => () => reporter.stopped(), [reporter])
  const presence = useContext(PresenceContext)
  const line = typingLine(presence, agents.filter((agent) => !agent.gone).map((agent) => agent.paneId))
  return { line, stopped: reporter.stopped }
}
