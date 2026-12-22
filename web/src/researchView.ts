import { priceOfAlias } from "../../src/shared/prices.js"
import { spendText, tokensPerUsd, type ResearchModelChoice, type ResearchView } from "../../src/shared/research.js"

// What the research cards show; pure, so the cards stay thin.

// How full the cap is, 0 to 1: tokens on a login (when the model has a price), else dollars.
export function capShare(view: Pick<ResearchView, "spent" | "budget" | "login">): number {
  const rate = view.login ? tokensPerUsd(priceOfAlias(view.budget.model)) : null
  const share = rate === null ? view.spent.usd / view.budget.usd : view.spent.tokens / (view.budget.usd * rate)
  return Number.isFinite(share) ? Math.max(0, Math.min(1, share)) : 0
}

const minutesBetween = (from: number, to: number): number => Math.max(0, Math.round((to - from) / 60_000))

// "$0.42 of $1.00" and "4 of 10 min" while it runs.
export function runningText(view: ResearchView, now: number): { spend: string; time: string } {
  return { spend: spendText(view.spent, view.budget.usd, view.budget.model, view.login), time: `${minutesBetween(view.startedAt ?? view.at, now)} of ${view.budget.minutes} min` }
}

// The quiet line once it ended, short and full.
export function endedLine(view: ResearchView): { line: string; full: string } {
  const spend = spendText(view.spent, view.budget.usd, view.budget.model, view.login)
  const minutes = view.startedAt === null || view.endedAt === null ? null : minutesBetween(view.startedAt, view.endedAt)
  const took = minutes === null ? "" : `, ${minutes} min`
  if (view.phase === "skipped") return { line: `Built without research: ${view.builder} started.`, full: `You chose Build now for ${view.topic}; ${view.builder} started without a research step.` }
  if (view.phase === "failed") return { line: `Research for ${view.topic} did not run.`, full: `Research for ${view.topic}: ${view.error ?? "it did not start"}.` }
  const why = view.end === "stopped" ? "stopped by you" : view.end === "time" ? "hit its time limit" : view.end === "cap" ? "hit its cap" : "done"
  return { line: `Research ${why}: ${spend}${took}.`, full: `Research for ${view.topic} on ${view.modelLabel}: ${spend}${took}. Notes written; ${view.builder} reads them before it starts.` }
}

// When the run's line sits in the chat: the ask, the start, else the end.
export function lineAt(view: ResearchView): number {
  if (view.phase === "asked") return view.at
  if (view.phase === "researching" || view.more) return view.startedAt ?? view.at
  return view.endedAt ?? view.startedAt ?? view.at
}

// A run still moving: the page looks again sooner.
export const liveRun = (view: ResearchView): boolean => view.phase === "asked" || view.phase === "researching" || view.more

export const modelName = (models: readonly ResearchModelChoice[], id: string | null): string => models.find((one) => one.id === id)?.label ?? (id === null ? "the builder's model" : id)

// "$0.50", "$1"
export const usdChip = (usd: number): string => (usd < 1 ? `$${usd.toFixed(2)}` : `$${usd}`)
