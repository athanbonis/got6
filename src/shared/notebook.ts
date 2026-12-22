// What an agent is asked to write in its notebook, for a handover and for a compaction alike. Agent-neutral.

export const NOTEBOOK_HEADINGS = "Goal, Decisions (with why), Open questions, Current state (what is done, what is next), Owner preferences, Links (PRs, tickets, docs, files)"

// In characters (JavaScript string length), so the notebook never fills the new session.
export const MAX_NOTEBOOK_LENGTH = 8 * 1024

// What agents are asked for. Models cannot count characters and land a few percent over, so it leaves room.
export const NOTEBOOK_AIM = 7000

// src/hook/compact-hook.mjs has the same words for when Got6 cannot be reached.
export const NOTEBOOK_LIMIT_TEXT = `Aim for about ${NOTEBOOK_AIM} characters (roughly 1000 words), with the most important first in each section. Over ${MAX_NOTEBOOK_LENGTH} characters it is cut: Current state, Owner preferences and Links are kept, the other sections lose their end.`

// The handover's ask, and the first line a fresh session gets. Here so messages/ can tell both from work.
export const NOTEBOOK_ASK = `Your session ends after this. Update your notebook so a fresh you can carry on. Reply with the notebook only, in markdown, under these headings: ${NOTEBOOK_HEADINGS}. ${NOTEBOOK_LIMIT_TEXT}`

export const TAKEOVER_LINE = "You are taking over from your earlier session. Continue from these notes; ask me if something is unclear."
