// Mic button: hold to talk, or click to start and click to stop. A press shorter than HOLD_MS is a click.
export const HOLD_MS = 350

export type PressEvent = "down" | "up" | "cancel"
export type PressAction = "start" | "stop" | "none"
export interface PressState {
  phase: "idle" | "down" | "latched"
  since: number
}
export const IDLE_PRESS: PressState = { phase: "idle", since: 0 }

export function pressStep(state: PressState, event: PressEvent, now: number): { state: PressState; action: PressAction } {
  if (event === "cancel") return state.phase === "idle" ? { state, action: "none" } : { state: IDLE_PRESS, action: "stop" }
  if (event === "down") {
    if (state.phase === "idle") return { state: { phase: "down", since: now }, action: "start" }
    if (state.phase === "latched") return { state: IDLE_PRESS, action: "stop" }
    return { state, action: "none" }
  }
  if (state.phase !== "down") return { state, action: "none" }
  return now - state.since >= HOLD_MS ? { state: IDLE_PRESS, action: "stop" } : { state: { phase: "latched", since: state.since }, action: "none" }
}
