import { SIGNED_OUT_TEXT } from "../../src/shared/signedOut.js"
import { useState } from "react"
import type { Agent } from "../../src/shared/types.js"
import { endAgent, fetchAgentWorktree, type EndError } from "./api.js"
import { Dialog } from "./Dialog.js"
import { endAgentView } from "./spaceManage.js"
import { isInAgentWorktree } from "./worktree.js"
import { STANDUP_BUSY_TEXT } from "./standup.js"
import { useWorktreeChoices, WorktreeOptions } from "./WorktreeOptions.js"
import { handoffLine, peopleErrorText } from "./people.js"
import { askHandoff } from "./peopleApi.js"

const ERRORS: Record<EndError, string> = {
  not_found: "That agent's tab is already closed.",
  changed: "That agent changed. Check the list and try again.",
  busy: "Something else is in progress. Try again in a moment.",
  standup: STANDUP_BUSY_TEXT,
  engine: "Got6 could not end the agent. Try again.",
  network: "Could not reach Got6. Try again.",
  signed_out: SIGNED_OUT_TEXT,
}

interface EndAgentDialogProps {
  // As it was when End was chosen: the name and pane to end.
  agent: Agent
  // The same agent in the latest state; undefined once its pane is gone.
  live: Agent | undefined
  onBusy: (busy: boolean) => void
  onEnded: () => void
  onClose: () => void
}

export function EndAgentDialog({ agent, live, onBusy, onEnded, onClose }: EndAgentDialogProps) {
  const [ending, setEnding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const worktrees = useWorktreeChoices(agent.paneId, fetchAgentWorktree)
  const view = endAgentView(agent.name, live)
  // The name shown is the one the server checks, so a different agent in the pane is never ended.
  const name = view.kind === "live" ? view.name : agent.name

  const close = (): void => {
    if (!ending) onClose()
  }

  const end = async (): Promise<void> => {
    if (ending) return
    setEnding(true)
    onBusy(true)
    const chosen = worktrees.request()
    const result = await endAgent(agent.paneId, name, { remove: chosen.remove.includes(agent.paneId), anyway: chosen.anyway.includes(agent.paneId) })
    setEnding(false)
    onBusy(false)
    if (!result.ok) return setError(ERRORS[result.error])
    onEnded()
  }

  // While ending, the poll may already show the pane gone; that is this end, not someone else's.
  if (view.kind === "gone" && !ending) {
    return (
      <Dialog label={`${agent.name} has ended`} size="wide" onClose={close}>
        <h2 className="dialog-title">{agent.name} has ended</h2>
        <p>{view.note}</p>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={close} autoFocus>
            Close
          </button>
        </div>
      </Dialog>
    )
  }

  return (
    <Dialog label={`End ${name}?`} size="wide" onClose={close}>
      <h2 className="dialog-title">End {name}?</h2>
      <p>Its process stops and anything unsaved in that session is lost. The channel history stays.</p>
      {worktrees.infos.length > 0 ? (
        <WorktreeOptions infos={worktrees.infos} checked={worktrees.checked} named={false} disabled={ending} onToggle={worktrees.toggle} />
      ) : (
        isInAgentWorktree((live ?? agent).cwd) && <p>Its worktree and branch stay on disk.</p>
      )}
      {view.kind === "live" && view.working && <p className="warning">It is working right now.</p>}
      {live?.person && <HandoffAsk paneId={agent.paneId} person={live.person} disabled={ending} />}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn danger" disabled={ending} onClick={() => void end()}>
          {ending ? "Ending…" : "End agent"}
        </button>
        <button type="button" className="btn" disabled={ending} onClick={close} autoFocus>
          Cancel
        </button>
      </div>
    </Dialog>
  )
}

// People: asks the job's agent once for its handoff; Got6 saves the reply to the person's memory.
function HandoffAsk({ paneId, person, disabled }: { paneId: string; person: NonNullable<Agent["person"]>; disabled: boolean }) {
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ask = async (): Promise<void> => {
    setAsking(true)
    const result = await askHandoff(paneId)
    setAsking(false)
    setError(result.ok ? null : peopleErrorText(result))
  }
  return (
    <>
      <p role="status">{handoffLine(person)}</p>
      {person.handoff === null && (
        <button type="button" className="btn" disabled={disabled || asking} onClick={() => void ask()}>
          {asking ? "Asking…" : "Ask for handoff"}
        </button>
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </>
  )
}
