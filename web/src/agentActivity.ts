// One rule for "is this agent working": its own turn runs, or a helper (background sub-agent) does.
// The sidebar card and the Live graph both use it, so they never disagree.
export { isWorking } from "../../src/shared/agentState.js"
