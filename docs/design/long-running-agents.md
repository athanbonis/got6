# Long-running agents (design)

Status: rollout steps 1 and 5 are built; the rest is a proposal.

## Problem and goal

A long-running agent fills its context window. Auto-compaction then squeezes the conversation into a summary the agent wrote under pressure, and nuance goes missing at random. A human lead works differently: they keep important notes outside their head, hand reading and coding to the team, and when a shift ends they hand over to the next person with the notes.

Goal: the same for agents. The lead keeps a notebook, delegates to sub-agents, and when context fills, Got6 hands over to a fresh session that starts from the notebook.

## Notebook per agent

- **What:** one markdown file per agent that Got6 owns, in the data folder: `notebooks/<agent id>.md`. Plain text, so the owner can open it.
- **Sections:** Goal, Decisions (with why), Open questions, Current state (what is done, what is next), Owner preferences, Links (PRs, tickets, docs, files).
- **How the agent writes it:** a `notes` tool on Got6's existing local MCP server (`got6`, next to `approve` and `worktree`), with `read` and `update { section, text }`. Not a file the agent edits:
  - Got6 checks the size, keeps the sections in shape and keeps history (each update is a dated copy, last 20 kept).
  - It needs no write access outside the agent's folder, and the guard stays simple.
- **Size cap:** about 8 KB. An update that goes over is refused with "trim Decisions or Current state first", so the agent cuts, not Got6.
- **Owner:** reads and edits it in Details ("Notebook"). An owner edit wins and is dated; the agent sees it on its next read.
- **People:** a person's job gets a notebook like any agent. At job end the handoff Got6 already asks for (`personJob.ts`) is drawn from the notebook, so memory gets the lessons and the job's notebook is kept with it (`people/<id>/jobs/<date>.md`). Memory is for the person across jobs; the notebook is for one job or one agent's life.

## Handover to a fresh session

One action, "Hand over to a fresh session", in the agent's menu and as a button on the suggestion (see Context meter). Steps:

1. **Update the notebook.** Got6 asks once: "Your session ends after this. Update your notebook so a fresh you can carry on: goal, decisions, open questions, current state, links." Decided on a fresh snapshot under the shared guard, same agent and session, idle, nothing new from the owner, sent once, never retried.
2. **Wait for that turn to end** (a time limit, e.g. 5 minutes). If the agent did not update the notebook, the owner is told and chooses: hand over with the notebook as it is, or cancel.
3. **End and start fresh**, the way `/clear` does today (`freshStart.ts`, `POST /api/agents/:paneId/fresh`): same pane, same name, same worktree, a new session. Claimed before the first await, so no send slips into the old session.
4. **First message** of the new session: the notebook, the space context (as for any start), and "You are taking over from your earlier session. Continue from these notes; ask me if something is unclear."
5. **Chat:** a "New shift" divider with the time and a link to the notebook as handed over.
6. **Old session stays resumable:** its id is kept on the agent's shift list. "Go back to the earlier shift" in Details resumes it (rare; for when the notes missed something).

**Space decisions (2026-12-01).** When the space's decisions file has entries (see spaces-as-folders.md), the ask in step 1 adds "Check <file> and keep the decisions that still matter in your notebook's Decisions section." The first message in step 4 adds, after the notebook, every entry since the old session started (from the prompt before its first reply; about 8 KB, older ones referred to by the file path).

Typed text is never lost: a message the owner typed during the handover waits and goes to the new session after the first message.

**Agent-neutral:** the steps live in core. Only the notebook tool's wiring is per kind, in its adapter. A kind without Got6's MCP tools (Antigravity today; Codex outside plain-folder spaces) gets the same ask, but answers with the notebook as its reply; Got6 saves that reply as the notebook (cut to the cap). After that the flow is the same.

## Delegation habit

- The delegate switch already exists (`DELEGATE_INSTRUCTION`). For long-running agents its text gains one line: "Give reading, searching and coding to sub-agents; keep only their short summaries and put what matters in your notebook."
- Suggested on by default for agents the owner marks "long-running" (or every agent once step 3 ships; open question).
- **See its screen** shows each sub-agent with the tokens it used, and how much the lead kept (its context before and after). The owner sees whether the lead delegates or reads everything itself. Token counts only where the kind reports them (Claude's task events; Codex's sub-agent threads); otherwise the line shows no number.

## Context meter

- Today: `Context N%`, amber from 70%, red from 90%, and the compaction point when known (`contextMeter.ts`, Claude adapter).
- **At 70%:** a quiet note in the chat, once per session: "{name} is 70% full. Hand over to a fresh session?" with the button.
- **At 85%:** the note again, once, more direct; the bar turns red as it nears the compaction point.
- **Never automatic by default.** Got6 suggests; the owner decides.
- **Auto hand over at 85%, on by default** (per-space switch to turn it off). Got6 starts step 1 after the turn that passes 85%, only when the agent is idle and the owner has not typed since, never mid-turn, and says so in the chat. The old session stays resumable as the undo.
- Kinds that report no context (Antigravity) get no suggestion; the owner button still works.

## What changes in Got6

- **Storage:** `notebooks/` in the data folder; an optional `shifts: [{ sessionId, endedAt }]` on the agent's session record.
- **Server:** a `notes` MCP tool; a handover route that sends the ask under the shared guard and reuses the fresh-start route; a pure helper for the handover first message and notebook size checks.
- **UI:** Notebook in Details, the menu action, the meter notes, the "New shift" divider, sub-agent tokens in See its screen.

## Risks

- **Lost nuance:** the notebook is shorter than the conversation. Mitigation: owner reads it before handing over; the old session stays resumable.
- **Notebook drift:** notes go stale or wrong, and a wrong decision carries into every shift. Mitigation: dated updates, history, owner edits win, and the handover ask always rewrites Current state.
- **Cost of the extra turn:** the update ask is one more turn on a full context, so the priciest turn. Mitigation: suggest at 70%, not 95%; one ask only.
- **The agent skips the tool:** some agents won't call `notes.update` unprompted. The handover ask covers the minimum.
- **Two memories:** notebook and People memory may confuse. Clear labels: "Notebook (this agent)", "Memory (this person)".

## Rollout, small reversible steps

1. **Manual handover, notebook as a reply.** The menu action asks once for the notebook as a reply (no MCP tool yet), saves it as `notebooks/<agent id>.md`, starts fresh like `/clear` with the notebook in the first message, and shows the "New shift" divider. Read-only Notebook in Details. Works for every kind. Off: don't use the action.
2. **The 70% / 85% suggestion** in the chat.
3. **The `notes` MCP tool**, size cap, history, owner edits in Details, the delegation line.
4. **Sub-agent tokens** in See its screen; old-shift resume.
5. **Auto hand over at 85%** (on by default, per-space switch), and the People job link.

Each step is additive. Deleting `notebooks/` returns Got6 to today.

## Decided with the owner (2026-11-30)

1. Suggest a handover at 70%; hand over automatically at 85%, on by default, only between turns, with a per-space switch to turn it off.
2. Notebooks are kept while the agent exists and 30 days after it ends, then archived. Notes older than 30 days are marked stale (as Firstmate ages its memory).
3. The delegation line goes only to agents with the lead switch on.
4. An agent may suggest a handover; only the owner (or the 85% auto rule) starts one.
5. The owner is shown the notebook and may edit it before the fresh start; it is not a required step.

Compared with Firstmate (https://github.com/kunchenguid/firstmate): its lead also keeps state on disk and rebuilds from it after a restart; its `/stow` is manual with a nudge at about 300k tokens; old notes age into an archive.
