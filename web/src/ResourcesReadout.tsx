import { useResources } from "./resourceFeed.js"
import { sleptText, usageText } from "./resourceView.js"
import "./running.css"

// Memory and CPU per agent, children included, and Got6's total.
export function ResourcesReadout() {
  const report = useResources()
  if (report === null) return null
  return (
    <section className="running" aria-label="Resources">
      <h2 className="side-heading">Resources</h2>
      <ul className="running-list small">
        <li>
          <strong>Got6 in all</strong>
          <span className="muted">{usageText(report.total)}</span>
        </li>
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
