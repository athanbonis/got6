import { useState } from "react"
import type { Agent } from "../../src/shared/types.js"
import { canSwitch, delegateErrorText, delegateLabel, mineLabel, modelTag } from "./agentControls.js"
import type { AgentSwitches } from "./menuTypes.js"
import { AgentRepos } from "./RepoViews.js"

// The agent's settings in its Details panel; the model is shown here and switched from the sidebar.
export function AgentSettingsPanel({ agent, engineUp, switches }: { agent: Agent | undefined; engineUp: boolean; switches: AgentSwitches }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!agent || agent.gone) return null
  const model = modelTag(agent)
  const toggle = async (on: boolean): Promise<void> => {
    setSaving(true)
    setError(null)
    try {
      const result = await switches.onDelegate(agent, on)
      if (!result.ok) setError(delegateErrorText(agent.name, result.error))
    } finally {
      setSaving(false)
    }
  }
  // App shows the error for this switch.
  const toggleMine = async (on: boolean): Promise<void> => {
    setSaving(true)
    try {
      await switches.onMine?.(agent, on)
    } finally {
      setSaving(false)
    }
  }
  return (
    <section className="agent-controls pad" aria-label={`${agent.name} settings`}>
      {canSwitch(agent, engineUp) && (
        <label className="checkbox">
          <input type="checkbox" role="switch" checked={agent.delegate} disabled={saving} onChange={(event) => void toggle(event.target.checked)} />
          {delegateLabel}
        </label>
      )}
      {switches.onMine && engineUp && agent.deskLead !== true && (
        <label className="checkbox">
          <input type="checkbox" role="switch" checked={agent.mine === true} disabled={saving} onChange={(event) => void toggleMine(event.target.checked)} />
          {mineLabel}
        </label>
      )}
      {error !== null && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      {model !== null && <p className="muted small">Model: {model}</p>}
      <button type="button" className="btn" aria-haspopup="dialog" onClick={() => switches.onShowScreen(agent)}>
        See its screen
      </button>
      {switches.onShowNotebook && (
        <button type="button" className="btn" aria-haspopup="dialog" onClick={() => switches.onShowNotebook?.(agent)}>
          Notebook
        </button>
      )}
      <AgentRepos agent={agent} />
    </section>
  )
}
