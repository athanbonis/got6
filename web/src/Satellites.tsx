import { useEffect, useState } from "react"
import type { AgentHelper } from "../../src/shared/types.js"
import { SAT_R, satelliteLayout, type Rect } from "./helperNodes.js"
import { CARD_H, CARD_W, CENTRE, type GraphAgent } from "./liveGraphModel.js"

// How long an ended helper's node takes to fade out.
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

// Small nodes round an agent's card, each joined to it by a thin line; they fade in on start and out on end.
// others: the other cards, which a node and its line keep clear of.
export function Satellites({ agent, others }: { agent: GraphAgent; others: readonly Rect[] }) {
  const items = useFading(agent.helperList)
  if (items.length === 0) return null
  const leaving = new Set(items.filter((item) => item.leaving).map((item) => item.helper.id))
  const layout = satelliteLayout({ x: agent.x, y: agent.y, w: CARD_W, h: CARD_H }, CENTRE, items.map((item) => item.helper), others)
  return (
    <g className="lg-sats">
      {layout.nodes.map((node) => (
        <g key={node.id} className={`lg-sat${leaving.has(node.id) ? " leaving" : ""}`}>
          <title>{node.title}</title>
          <line className="lg-sat-line" x1={node.line.x1} y1={node.line.y1} x2={node.line.x2} y2={node.line.y2} />
          <circle className="lg-sat-dot" cx={node.x} cy={node.y} r={SAT_R} />
        </g>
      ))}
      {layout.more && (
        <g className="lg-sat">
          <title>{layout.more.title}</title>
          <rect className="lg-sat-badge" x={layout.more.x - layout.more.w / 2} y={layout.more.y - layout.more.h / 2} width={layout.more.w} height={layout.more.h} rx={layout.more.h / 2} />
          <text className="lg-sat-more" x={layout.more.x} y={layout.more.y} textAnchor="middle" dominantBaseline="central">
            +{layout.more.count} {layout.more.count === 1 ? "helper" : "helpers"}
          </text>
        </g>
      )}
    </g>
  )
}
