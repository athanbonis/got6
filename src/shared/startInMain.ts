import { isRecord } from "./guards.js"

// A space's "Start in main checkout" setting: new agents start in the repo's main checkout and make their worktree before their first edit.
// ready: an agent kind here passes the hooks it needs with each run; until then agents start in a worktree.
export interface StartInMainView {
  on: boolean
  ready: boolean
}

export function isStartInMainView(value: unknown): value is StartInMainView {
  return isRecord(value) && typeof value.on === "boolean" && typeof value.ready === "boolean"
}

export function checkStartInMainBody(input: unknown): boolean | null {
  return isRecord(input) && typeof input.on === "boolean" ? input.on : null
}

export const NOT_READY_NOTE = "No agent kind here can start in the main checkout yet; agents start in a worktree."

// The note under the switch; null when there is nothing to say.
export function startInMainNote(view: StartInMainView): string | null {
  return view.on && !view.ready ? NOT_READY_NOTE : null
}
