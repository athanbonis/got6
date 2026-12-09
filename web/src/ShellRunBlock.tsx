import { useState } from "react"
import type { ShellRun } from "../../src/shared/shellRun.js"
import type { Agent } from "../../src/shared/types.js"
import { isLongOutput } from "./activityTimeline.js"
import { formatTime } from "./format.js"
import { fetchShellOutput, sendShellRun, stopShellRun } from "./shellApi.js"
import { runStatusText, sendTargets, shellErrorText } from "./shellCommand.js"

interface ShellRunBlockProps {
  run: ShellRun
  agents: readonly Agent[]
  // After a stop or a send, so the list shows it.
  onChanged: () => void
}

// One "!command" in the chat: where it ran, its output (folded), Stop while it runs and "Send to agent" once it ended.
export function ShellRunBlock({ run, agents, onChanged }: ShellRunBlockProps) {
  // A long finished output starts folded.
  const [open, setOpen] = useState(() => run.running || !isLongOutput(run.tail))
  const [full, setFull] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const targets = sendTargets(run, agents)
  const [picked, setPicked] = useState<string | null>(null)
  const target = picked !== null && targets.agents.some((agent) => agent.paneId === picked) ? picked : targets.preferred
  const output = full ?? run.tail
  // The full output is offered once it ended, so it does not go stale.
  const hidden = full === null && !run.running ? run.chars - run.tail.length : 0
  const sentNames = run.sentTo.map((paneId) => agents.find((agent) => agent.paneId === paneId)?.name ?? "an agent")

  const act = async (work: () => Promise<{ ok: true } | { ok: false; error: Parameters<typeof shellErrorText>[0] }>): Promise<void> => {
    setBusy(true)
    setError(null)
    const result = await work()
    setBusy(false)
    if (!result.ok) setError(shellErrorText(result.error))
    onChanged()
  }
  const showAll = async (): Promise<void> => {
    const result = await fetchShellOutput(run.id)
    if (result.ok) setFull(result.value)
    else setError(shellErrorText(result.error))
  }

  return (
    <li className="shell-run small">
      <div className="shell-run-head">
        <code className="shell-run-command">! {run.command}</code>
        <span className="muted">
          {run.agentName !== null ? `${run.agentName}'s folder · ` : ""}
          {run.folder} · <time dateTime={run.at}>{formatTime(run.at)}</time>
        </span>
      </div>
      <div className="shell-run-status">
        <span className={run.running ? "shell-run-running" : run.code === 0 ? "muted" : "shell-run-failed"} role="status">
          {runStatusText(run)}
        </span>
        {run.running && (
          <button type="button" className="btn small" disabled={busy} onClick={() => void act(() => stopShellRun(run.id))}>
            Stop
          </button>
        )}
        {(run.chars > 0 || run.running) && (
          <button type="button" className="link small" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Hide output" : "Show output"}
          </button>
        )}
      </div>
      {open && output !== "" && (
        <>
          {(run.cut > 0 || hidden > 0) && (
            <p className="muted">
              {run.cut > 0 ? `Cut: the first ${run.cut.toLocaleString()} characters were not kept. ` : ""}
              {hidden > 0 && (
                <button type="button" className="link small" onClick={() => void showAll()}>
                  Show all ({run.chars.toLocaleString()} characters)
                </button>
              )}
            </p>
          )}
          <pre className="shell-run-output">{output}</pre>
        </>
      )}
      {!run.running && (targets.agents.length > 0 || sentNames.length > 0) && (
        <div className="shell-run-send">
          {sentNames.length > 0 && <span className="muted">Sent to {sentNames.join(", ")}.</span>}
          {targets.agents.length > 1 && (
            <select aria-label="Agent to send it to" value={target ?? ""} onChange={(event) => setPicked(event.target.value === "" ? null : event.target.value)}>
              <option value="">Pick an agent</option>
              {targets.agents.map((agent) => (
                <option key={agent.paneId} value={agent.paneId}>
                  {agent.name}
                </option>
              ))}
            </select>
          )}
          {targets.agents.length > 0 && (
            <button type="button" className="btn small" disabled={busy || target === null} onClick={() => target !== null && void act(() => sendShellRun(run.id, target))}>
              {targets.agents.length === 1 ? `Send to ${targets.agents[0].name}` : "Send to agent"}
            </button>
          )}
        </div>
      )}
      {error !== null && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </li>
  )
}
