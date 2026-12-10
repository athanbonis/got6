// One nudge to report_steps when an agent has made about 8 tool calls in a turn with no step list. Once per session. Agent-neutral.

export const TOOL_CALLS_BEFORE_NUDGE = 8
export const STEPS_NUDGE_TEXT = "You have made several tool calls with no step list. Send your plan now with report_steps (steps, then done when a step is finished)."

export interface StepNudger {
  // True once per key (an agent's pane and session) when calls reached the threshold and there is no list.
  due(key: string, calls: number, hasList: boolean): boolean
}

export function createStepNudger(): StepNudger {
  const nudged = new Set<string>()
  return {
    due: (key, calls, hasList) => {
      if (hasList || calls < TOOL_CALLS_BEFORE_NUDGE || nudged.has(key)) return false
      nudged.add(key)
      return true
    },
  }
}
