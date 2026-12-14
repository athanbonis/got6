import { useEffect, useState } from "react"
import type { AgentHelper } from "../../src/shared/types.js"
import { satelliteLayout, type Rect } from "./helperNodes.js"
import { CENTRE, dotRect, nodeDot, textRect, type GraphAgent } from "./liveGraphModel.js"

// How long an ended helper's node takes to fade out.
// Helpers are drawn as small points; the layout keeps its larger spacing round them.
const POINT_R = 2
const FADE_MS = 600

// Keeps helpers that just ended for a moment, marked leaving, so their node can fade.
function useFading(helpers: readonly AgentHelper[]): { helper: AgentHelper; leaving: boolean }[] {
  const [gone, setGone] = useState<AgentHelper[]>([])
  const [prev, setPrev] = useState<readonly AgentHelper[]>(helpers)
  if (prev !== helpers) {
    setPrev(helpers)
    const ids = new Set(helpers.map((helper) => helper.id))
    const ended = prev.filter((helper) => !ids.has(helper.id))
    setGone((old) => [...old.filter((helper) => !ids.has(helper.id)), ...ended].slice(-8))
  }
  useEffect(() => {
    if (gone.length === 0) return
    const timer = window.setTimeout(() => setGone([]), FADE_MS)
    return () => window.clearTimeout(timer)
  }, [gone])
  return [...helpers.map((helper) => ({ helper, leaving: false })), ...gone.map((helper) => ({ helper, leaving: true }))]
}

// Small points round an agent's node, each on a short hairline; they fade in on start and out on end.
// others: the other agents' nodes, which a point and its line keep clear of.
export function Satellites({ agent, others }: { agent: GraphAgent; others: readonly Rect[] }) {
  const items = useFading(agent.helperList)
  if (items.length === 0) return null
  const leaving = new Set(items.filter((item) => item.leaving).map((item) => item.helper.id))
  const layout = satelliteLayout(dotRect(agent), CENTRE, items.map((item) => item.helper), [textRect(agent), ...others])
  return (
    <g className="lg-sats">
      {layout.nodes.map((node) => (
        <g key={node.id} className={`lg-sat${leaving.has(node.id) ? " leaving" : ""}`}>
          <title>{node.title}</title>
          <line className="lg-sat-line" x1={node.line.x1} y1={node.line.y1} x2={node.line.x2} y2={node.line.y2} />
          <circle className="lg-sat-dot" cx={node.x} cy={node.y} r={POINT_R} />
        </g>
      ))}
      {layout.more && (
        <g className="lg-sat">
          <title>{layout.more.title}</title>
          {/* Helpers past the cap: a small count under the agent's dot. */}
          <text className="lg-sat-more" x={nodeDot(agent).x} y={nodeDot(agent).y + 20} textAnchor="middle" dominantBaseline="central">
            +{layout.more.count}
          </text>
        </g>
      )}
    </g>
  )
}
