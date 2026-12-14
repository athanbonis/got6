import { useResources } from "./resourceFeed.js"
import { memText, sleptText, usageText } from "./resourceView.js"
import "./running.css"

// Memory and CPU per agent, children included, and Got6's total.
export function ResourcesReadout() {
  const report = useResources()
  if (report === null) return null
  return (
    <section className="running resources" aria-label="Resources">
      <div className="readout-head">
        <h2 className="side-heading">Resources</h2>
      </div>
      <p className="readout-big">
        {memText(report.total.memBytes)} <span className="muted">· {report.total.cpuPercent}% CPU · {report.total.processes} processes, Got6 in all</span>
      </p>
      <ul className="running-list small">
        {sleptText(report.hibernated) !== null && (
          <li>
            <strong>Sleeping</strong>
            <span className="muted">{sleptText(report.hibernated)}</span>
          </li>
        )}
        {report.agents.map((agent) => (
          <li key={agent.paneId}>
            <span>{agent.name}</span>
            <span className="muted">{usageText(agent)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
