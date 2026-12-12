import { useSyncExternalStore } from "react"

// Talk mode: how long each talk turn took from the end of the owner's speech (the pause) to the first sound of the
// answer, split into its steps. The last 10 turns stay in this browser (localStorage); nothing is sent anywhere.

export interface TalkTurnTimes {
  // Pause heard to text.
  transcribeMs: number
  // Text to the answer's first sentence (send, the lead's turn, the page seeing it).
  leadMs: number
  // First sentence to its first sound.
  voiceMs: number
  totalMs: number
  // The first sentence came from the draft, before the lead's turn ended.
  early: boolean
}

export interface TalkMarks {
  pause: number
  transcribed: number
  firstSentence: number
  audio: number
  early: boolean
}

export function turnTimes(marks: TalkMarks): TalkTurnTimes {
  const span = (from: number, to: number): number => Math.max(0, Math.round(to - from))
  return { transcribeMs: span(marks.pause, marks.transcribed), leadMs: span(marks.transcribed, marks.firstSentence), voiceMs: span(marks.firstSentence, marks.audio), totalMs: span(marks.pause, marks.audio), early: marks.early }
}

export const KEPT_TURNS = 10

export function addTurn(turns: readonly TalkTurnTimes[], turn: TalkTurnTimes): TalkTurnTimes[] {
  return [...turns, turn].slice(-KEPT_TURNS)
}

// Nearest rank: the smallest value with at least p of the values at or below it.
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]
}

type Split = Pick<TalkTurnTimes, "transcribeMs" | "leadMs" | "voiceMs" | "totalMs">
export interface TimesSummary {
  count: number
  early: number
  median: Split
  p90: Split
}

export function timesSummary(turns: readonly TalkTurnTimes[]): TimesSummary | null {
  if (turns.length === 0) return null
  const at = (p: number): Split => ({
    transcribeMs: percentile(turns.map((turn) => turn.transcribeMs), p),
    leadMs: percentile(turns.map((turn) => turn.leadMs), p),
    voiceMs: percentile(turns.map((turn) => turn.voiceMs), p),
    totalMs: percentile(turns.map((turn) => turn.totalMs), p),
  })
  return { count: turns.length, early: turns.filter((turn) => turn.early).length, median: at(0.5), p90: at(0.9) }
}

export function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`
}

const isMs = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value < 3_600_000

export function parseTimes(raw: string | null): TalkTurnTimes[] {
  if (raw === null) return []
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return []
    return value
      .filter((turn): turn is TalkTurnTimes => typeof turn === "object" && turn !== null && isMs(turn.transcribeMs) && isMs(turn.leadMs) && isMs(turn.voiceMs) && isMs(turn.totalMs) && typeof turn.early === "boolean")
      .slice(-KEPT_TURNS)
  } catch {
    return []
  }
}

const KEY = "got6.talkTimes"
const NO_TURNS: TalkTurnTimes[] = []
let cached: TalkTurnTimes[] | null = null
const listeners = new Set<() => void>()

export function readTalkTimes(): TalkTurnTimes[] {
  if (cached !== null) return cached
  try {
    cached = parseTimes(window.localStorage.getItem(KEY))
  } catch {
    cached = []
  }
  return cached
}

export function recordTalkTurn(turn: TalkTurnTimes): void {
  cached = addTurn(readTalkTimes(), turn)
  try {
    window.localStorage.setItem(KEY, JSON.stringify(cached))
  } catch {
    // Storage blocked: kept for this visit.
  }
  for (const listener of listeners) listener()
}

export function clearTalkTimes(): void {
  cached = []
  try {
    window.localStorage.removeItem(KEY)
  } catch {
    // Storage blocked.
  }
  for (const listener of listeners) listener()
}

export function useTalkTimes(): TalkTurnTimes[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    readTalkTimes,
    () => NO_TURNS,
  )
}
