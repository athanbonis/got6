// What an agent is asked to write in its notebook, for a handover and for a compaction alike. Agent-neutral.

export const NOTEBOOK_HEADINGS = "Goal, Decisions (with why), Open questions, Current state (what is done, what is next), Owner preferences, Links (PRs, tickets, docs, files)"

// In characters (JavaScript string length), so the notebook never fills the new session.
export const MAX_NOTEBOOK_LENGTH = 8 * 1024

// src/hook/compact-hook.mjs has the same words for when Got6 cannot be reached.
export const NOTEBOOK_LIMIT_TEXT = `Keep the whole notebook under ${MAX_NOTEBOOK_LENGTH} characters. A longer one is cut: Current state, Owner preferences and Links are kept, the other sections are shortened.`
