import type { DotState } from "./derive.js"

const LABELS: Record<DotState, string> = {
  working: "working",
  needs: "needs you",
  idle: "idle",
  closed: "closed",
}

export function StatusDot({ state }: { state: DotState }) {
  return <span className={`dot dot-${state}`} role="img" aria-label={LABELS[state]} title={LABELS[state]} />
}
