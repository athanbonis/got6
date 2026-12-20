# Lead desk (design)

Status: approved. Standard since 2026-11-30: no beta switch. The pinned "Lead desk" entry and the top-bar Lead button are always shown; the desk space and the lead are made, and the lead started, only when the owner first opens the desk, so it costs nothing until used. Pause stays. An old `lead-desk.json` with `enabled: false` and a saved lead loads paused; otherwise `enabled` is ignored.

Step 1 as built: a pinned "Lead desk" opens a plain desk folder (`spaces/lead-desk`) with the lead (always read-only, asking first). Its run lists `status`, `read_reply`, `decide` and `withdraw` only (Claude, pre-allowed). Cards are kept in `lead-desk.json`; answering one records it, sends the choice to the lead in the desk chat and leaves a note in the target space (since 2026-12-01 the answer goes to the agent itself, below). The owner can Dismiss a card (only the lead is told); the lead can `withdraw` its own open card with a reason. Both show in a folded "Closed" section (last 20). `status` lists the lead's open cards with ids, and "needs the owner" uses the page's "Needs you" rule (`src/shared/needsYou.ts`). Pause stops its run and its tools refuse. Demo: `tsx src/server/demo.ts --lead-desk` (web build from `GOT6_DEMO_WEB` or `dist/web`).

Step 3 as built (2026-11-30): `send_task {agent, text ≤ 4000}` and `ask_review {agent, about (#n, PR URL or an agent), goal? ≤ 1000, note ≤ 1000, author_report? ≤ 4000}` (Claude, pre-allowed). A review is blind by default (2026-12-17): the reviewer gets the work, its diff and the goal, and checks it on its own; without a goal it takes one from the PR or the branch's commits and says so in one line. The author's report goes only when the lead passes `author_report`, read after the reviewer's own check. Each decides on a fresh snapshot under the shared guard, sends once through the normal send path, only to an idle agent in the owner's spaces (never the desk, never an agent marked "mine", never an agent whose effective permission mode is Auto unless its space's "Let the lead message agents here" switch is on; the job's mode counts over the space's; any other mode is refused). The switch is on for spaces Got6 creates from 2026-12-01 (New space, plain-folder or repo); spaces from before, the desk, and spaces Got6 finds but didn't make stay off until the owner turns it on. Once set either way it is stored (`lead: true/false` in `spaces.json`), so a later default never flips it, at most 5 sends per agent and 20 in all per 10 minutes (in memory; a restart resets the count). The text goes as "<lead> (lead): …"; the stored prompt carries `lead`, so the chat shows the lead as author with a "lead" tag, and the desk gets a "Sent to …" line. The tool call itself is in the lead's "What it did". "Mine" is a per-agent switch (Details, agent menu), saved in `agents.json`, shown in `status`. (Since 2026-12-01 an answered card goes to its agent directly, below.) Text the lead sends has controls, bidi overrides and zero-width characters dropped.

Wake on replies (2026-11-30, widened 2026-12-01): when an agent whose latest prompt is the lead's (send_task, ask_review, a queued delivery) replies, the lead gets one short line in its chat ("<agent> replied; read_reply to see it"), through the normal send path on a fresh snapshot under the shared guard, once per reply. Interim replies (helpers still running) count, and so does every later reply until the owner prompts that agent. Read from the stored prompts, so a restart keeps it; replies from before the restart are not nudged. Only when the lead is idle; while it is busy, replies wait and go as one line naming them all. At most one nudge a minute and 20 an hour. Paused, no nudge, and replies from then are not held.

`read_reply` takes `since` (ISO time) and `last` (1 to 5): replies in order with their times, each up to 4000 characters, 12000 in all. Without them, the latest reply as before; `since` alone shows the newest 5 after it.

`status` "Needs the owner" also lists an agent with an unanswered question in any reply since the last message to it (the owner's or the lead's), not only in the latest: a line ending in "?" outside code, quotes and headings (`src/shared/openQuestion.ts`). A ✅ on that reply settles it; the agent's own commands don't. A lead message queued for the agent after the question settles it too, in `status` and on the page ("Needs you", the agent card).

Queued sends: `send_task` to a busy agent queues one message for it instead of refusing (a newer one replaces it, and so does a direct send once it is idle). It goes once when the agent is idle (not in a turn and not blocked, `src/shared/agentIdle.ts`; background helpers still running don't hold it, as the agent's prompt takes text then; the same rule for `send_task` and the lead's nudges and jobs, while `end_agent` and switches still wait for helpers), checked on every poll, decided on a fresh snapshot under the shared guard, only to the same agent (a new session still gets it, in order); same rules as `send_task`, and the rate limit counts on delivery (over it, it waits). Ended, now "mine" or in Auto mode without the switch, or the lead restarted: dropped, and the lead is told in its next nudge. Paused: it waits. `cancel_queued {agent}` cancels it; `status` lists queued messages; the agent's chat shows "Queued from lead …" until sent. `ask_review` still refuses a busy agent. In memory only.

Step 4 as built (2026-11-30): `start_agent {space, task?, name?, kind?}` (`model?` and `effort?` added 2026-12-11, checked against the kind's own lists) and `end_agent {agent}`. The owner allowed starts on the lead's own: no card per agent, at most 3 live agents it started (a start under way counts too); over that it is refused and told to end or task one. A start goes through the page's own start route (`POST /api/spaces/:id/agents`), with its shared guard and fresh snapshot; an end takes the shared guard, decides lead-started, "mine" and idle on the fresh snapshot and runs `$end`'s own steps (`DELETE /api/agents/:paneId`) on that same snapshot, so a mark set meanwhile is never missed. So they are the owner's `$new` / `$end`: its own worktree when the space is a repo, else the space folder; the kind asked for, else the space's newest agent's. A task goes as the first message through `send_task`'s rules. `end_agent` only for an idle agent the lead started, never one marked "mine"; it asks to remove the worktree, so a clean one goes and one with changes or unpushed commits is kept with a note. Starts and ends count against the send limits. The lead's started agents are kept in `lead-desk.json` (dropped once their pane is gone) and listed in `status` ("Agents you started: n of 3", "started by you").

Jobs go to the lead (2026-11-30): Today's job box and New job send the job to the lead (`POST /api/lead-desk/job`), which gives it to an agent with `send_task` or starts one. The space picked is only a hint ("any space" lets the lead pick). The job is saved in `lead-desk.json` as held first, so it is never lost; with no desk or lead yet, both are made and the lead started as opening the desk does. A held job goes once, oldest first, through the normal send path on a fresh snapshot under the shared guard, when the lead is there, idle and not paused; the first one follows the lead's role text. It is taken off the list before it is typed; a definite refusal puts it back first in line, and a send that may have arrived is never typed again. Paused or not running, Today and the desk show it as "Held for …" with Resume lead or Start lead. A × on each line takes it back (`DELETE /api/lead-desk/held/:id`); one being sent right now is refused, one already sent is gone. (2026-12-01: the top bar's New job is gone; start an agent yourself with "+ New agent" in a space, or "+ New space".)

Card evidence (2026-12-01): `decide` also takes `chips` (up to 6 `{ text ≤ 40, tone, label? ≤ 20 }`, the panel tones) and one `link` (`{ label ≤ 40, url }`, https only). Anything given must be good or the call is refused. Got6 draws them under the title; a repeat card takes the newest ones.

Answers go straight to the agent (2026-12-01): when the owner answers a card that names an agent, Got6 sends `Decision "<title>": <answer>` to that agent as the owner's own words (no lead tag), through the normal send path on a fresh snapshot under the shared guard, once. The card keeps `delivery: { state, why?, at }` in `lead-desk.json`: "sending" is saved before typing; a 502 is "unsure" and never typed again (so is a "sending" found after a restart); a refusal that clears once the agent is free (blocked, switching, setting up, handing over) goes back to "queued". A busy agent's answer waits on its card (not the lead's one-slot queue, so `send_task` never replaces it) and goes when the agent takes messages, before any lead message for it. The card saves the agent's session; ended, or a new session: "dropped", shown as "Not delivered: <why>" with "Send to lead instead" (once). Answers go even to agents marked "mine", in Auto mode without the switch, and while the lead is paused, and don't count against the lead's send limits. The lead is told the outcome in its answer line ("Sent to X", "Queued for X", "Not delivered to X: …"); a later outcome comes in its next nudge. A card with no agent works as before, minus the "pass it on with send_task" line.

Cards that act (2026-12-01): an option given to `decide` as `{ action }` acts when picked, from an allow-list in `src/shared/cardActions.ts`: `{ kind: "lead_messages", space, on }` (a space's "Let the lead message agents here" switch, on or off) and `{ kind: "mine", agent }` (mark an agent "mine"; on only). Anything else is refused at `decide`. Got6 resolves the space or agent and writes the option's label itself ("Let the lead message agents in api", "Mark alpha as mine"), so the lead can't mislabel it. On the owner's answer it runs on the same fresh snapshot, through the same setters as the switch and "mine" routes (`src/server/spaces/cardActionApply.ts`), before the answer is typed anywhere. Target gone or already set: nothing changes and the card and the lead say so. A save that fails reopens the card. Only turning the switch on asks the owner "Sure?" on the card first.

Agents raise cards (2026-12-01): every run but the lead's gets `ask_owner { title, options?, why?, priority }` on Got6's MCP server, next to the worktree tool (agent-neutral; any kind whose runs reach the server). The card keeps `raisedBy { paneId, name }` and is about the agent itself (its space, pane and session), so the owner's answer goes back to it as above. No options: see "Open questions go to the lead" below (typed-answer cards are gone). Caps: at most 3 open cards per agent, 5 asks per agent per 10 minutes (in memory), and the list's total cap; a repeat of an open card bumps it. The lead hears of each new card in its next nudge and can `annotate { cardId, pick?, why, assumed? }` it (shown as its note on the card); `withdraw` works on agents' cards too. Cards land while the lead is paused; `annotate` then refuses. For kinds whose runs don't have Got6's tools (no prompt tool), an open question in a finished reply (`src/shared/openQuestion.ts`) goes to the lead the same way, once per reply (by its message id). Allow / Deny asks are never answered from Decisions.

Open questions go to the lead (owner, 2026-12-01; replaces typed-answer cards): a question with no options is not a decision. `ask_owner` without options, and an open question found in a reply, no longer make a card. Got6 keeps it in lead-desk.json, closed as `to_lead` (never in the owner's view, caps 3 per agent and 30 waiting), and types it into the lead once as a hidden Got6 note (`noteKind: "question"`): "<agent> in <space> asks: <question> (context: …)" and "Answer it yourself with send_task, or ask the owner with decide and real options." It goes with the wake nudge (same guard, idle check and caps; up to 5 questions a note), marked `leadTold` before typing, so never twice; a send that surely failed clears the mark. Paused, it waits. It settles unsent if the agent ends or, for a reply's question, once answered in the space. The agent hears "Sent to the lead; it will answer or ask the owner." On start, any open card without options still stored closes the same way and goes to the lead once. The deck never shows a card without options.

Closed agent cards tell the agent (2026-12-01): when the owner dismisses, or the lead withdraws, a card an agent raised, that agent gets `Decision "<title>": dismissed by the owner — use your judgement.` (withdrawn: `withdrawn by the lead — use your judgement.`; the lead's reason stays on the card and is never typed into the agent), once, through the same delivery as answers (owner's words, `delivery` on the card, queued while busy). A withdrawal decides on a fresh snapshot under the shared guard; when the guard is busy it waits on the card. Cards closed as Settled tell nobody.

Lead messages into the agent's own input (2026-12-01, owner): `send_task` and held deliveries go to a working agent too, through the normal send path (stored once, tagged "queued"), when its kind takes input mid-turn (`takesMidTurn` in its adapter: Claude's stream-json input, Codex's app-server session, which starts it after the turn). Never while the agent shows an Allow / Deny (blocked), nor to a kind without the flag (it waits for the turn to end, as before). `ask_review` still waits for an idle agent. Messages that can't go now are all held, in order, up to 10 per agent; each agent's oldest goes first, one per poll, each once; a new `send_task` goes behind any held. `cancel_queued {agent, index?}` cancels one (1 is the oldest, as `status` numbers them) or all. Limits: 20 sends per agent per 10 minutes; 60 in all is a runaway guard that pauses the lead and puts up a Blocking card ("Resume the lead" resumes it; resuming starts the count again).

Relaxed limits (2026-12-01, plan step 3): start cap 6 live agents the lead started. `end_agent` ends any idle agent not marked "mine", whoever started it; never the lead or the desk, worktrees with work always kept (`anyway: false`), and the shared-tab rule stays. "Mine" agents are readable (all chats) but never messaged, ended or changed: "<name> is marked mine by the owner; put it on Decisions." The lead may message Auto-mode agents in every space unless the space stored `lead: false`: unset now reads as on, the Settings switch still shows and turning it off is the opt-out. Sends: see above (20 per agent; 60 in all pauses the lead), which replaces the planned 40.

Freeing a slot (2026-12-17): when `start_agent` would pass the cap, Got6 ends the lead's most idle started agent that is safe to end, through `end_agent`'s own steps under the shared guard on one fresh snapshot, then starts the new one; the result says which and why ("idle since 23:46, nothing unpushed"). Safe: idle (no turn, no helpers), not "mine", not sharing a tab, no "needs the owner" (`src/shared/needsYou.ts`) or open question, no open Decision card or answer on its way, nothing queued, idle 30 min or more (its last message or its start), and every worktree Got6 made for it would be removed (clean, nothing unpushed); an agent with work is skipped, not ended. None safe: refused as before, one line per agent on why it was kept. `status` marks the safe ones "can be freed" (same checks, read-only; worktrees are checked only at the cap and only for agents that pass the other checks). No setting. `src/server/lead/leadFreeSlot.ts`.

Done feed (2026-12-01, plan step 2): `lead-done.jsonl` in the data folder (0600 where the OS supports it), one line per change the lead made or Got6 made for it: `send_task`, `ask_review`, queued delivery, `cancel_queued`, `start_agent`, `end_agent`, `decide`, `withdraw`, `annotate`, answers and closings delivered to agents, card actions applied. Each has its time, tool, targets (ids and names), a one-line redacted summary (≤200 characters), the result and an undo hint where there is one. Written in the same step as the change; trimmed at start to 30 days or 5000 lines. `GET /api/lead-desk/done` gives the newest 20; the desk shows them folded as "Done by the lead", each line opening its space.

Lead home (2026-12-01): the "Lead" tab replaces Today as the home page (`#/lead`; `#/today` and `#/brief` redirect there). Its badge counts open cards, vermilion when one blocks an agent. It shows the lead's one sentence (`web/src/leadHome.ts`), up to 3 counts and "N working"; Blocking cards (Allow / Deny asks, answered by the owner through the normal permission route; blocking cards; agents waiting with no card), then Today. Each card reads on its own: the whole question (three lines, then "more"), "agent · space · its PR or branch", what the agent said just before a question in its reply (stored on the card, up to 300 characters), the options as wrapping buttons with the lead's pick first, the lead's Why line, up to 3 chips, Details (assumed, Dismiss) and "Open conversation" (the space at the card's message); Whenever and extension panels folded; "Since you last looked" from the Done feed (last visit kept in the browser). The Ask box sends questions and jobs alike through the job route and opens the lead's chat window. A ⋯ menu holds Pause / Resume, the desk and held jobs. The top-bar Lead button is gone; the desk stays pinned in Spaces. On Lead the owner talks only to the lead: an agent waiting with no card gets a "Tell Got6…" box that sends "About <agent> in <space>: …" to the lead; opening another agent opens its space to read, and only the lead's chat window shows there. Card options and Allow / Deny stay as they are.

Lead chat (2026-12-01, replaces the Lead home layout above): the Lead tab is the lead's own chat (desk channel, the same message box and message rendering as space chats: toolbar, Markdown shortcuts and Ctrl+K link; "Message Got6…", no hint line; the owner's messages show no "@lead" chip, and an "@<lead> " typed in front is dropped on send). Decision and Permission cards sit in the stream at their time, the lead's actions (Done feed) as muted lines under its nearest message, runs past 5 folded. A dock over the box lists open items (Blocking first, newest first, 3 then "N more"). Header: one sentence, no counts; "N stuck" only when held jobs or a paused lead. Projects rail: one state word per space. First run (only the desk, nothing said): a greeting and a big box through the job route. There is no calm view after time away (owner, 2026-12-21): the chat always shows. When the tab comes back after a minute or more and the lead wrote meanwhile, the chat shows a "New since <time>" divider above the first unread message (the time of the last look, kept in the browser) and scrolls to it; with nothing new there is no divider and no scroll. Decision cards stay over the box. "Where we stand" is the button above the box, and /status. Code: `web/src/leadChat.ts` (`returnView`, `seenToKeep`), `LeadHomePane.tsx`, `LeadCards.tsx`.

Got6's notes (2026-12-01): everything Got6 itself types into the lead (wake nudges, answer and dismiss notices, held-job wrappers, other notices) is stored with `source: "got6"` and `noteKind` (wake, answer, dismiss, held_job, notice). The lead chat, the landing and search leave them out; a held job shows as the owner's own text (`ownerText`). Lead ⋯ → "Show Got6's notes" (kept in the browser) shows them as muted rows. Older messages carry no mark and show as before. Code: `src/shared/got6Notes.ts`.

decide fields (2026-12-01): `question` (≤ 90, plain; `title` still taken), `context` (optional, ≤ 140), `options` as a label (≤ 32) or `{ label, reply?, action? }` (reply ≤ 90, the owner's voice), `pick`, `why` (≤ 120, what it checked), `assumed` (≤ 3 × ≤ 120). Got6 derives where it is from space, agent and pr. New cards store the question in `title` too, so an older Got6 still reads them; the page reads `question ?? title`.

Decisions deck (2026-12-01, replaces the dock): Decision cards leave the chat stream and sit in a deck right over the Lead box, one at a time: "1 of N", ‹ › and pips, ← / → when focus isn't in a text box. Order: blocking, today, whenever, oldest first. A card: the plain question, its context muted, the lead's pick (✦) as the main button, the other options, "Other…" (puts "About <question>: " in the box; once that message, or a job, reaches the lead with words after the prefix, the card closes as sent to the lead and its agent is not told, 2026-12-19), one Why line, "What I assumed" folded, ⋯ with Open conversation and Dismiss. The "space · agent" line only when the question and context don't name the place or open cards span two spaces. Red only for Blocking. While the owner writes past 3 lines the deck folds to one line ("Show" opens it). Nothing open and nothing else waiting: "Nothing needs you." Only Permission (Allow / Deny) cards stay in the chat (2026-12-02: the "Tell Got6…" cards for agents waiting on a reply are gone; the lead handles those, and a question without options never shows to the owner nor counts for the Lead dot). An answer that didn't reach its agent brings the card back to the front with the answer kept and an amber line: "Couldn't reach <agent>; <why>." with Retry (`POST …/retry`: waits again, checked again on delivery) and Send to Got6; "May not have reached <agent>." offers only Send to Got6 (the lead is told to check first) and is never typed again. ⋯ Hide drops a failed card in this browser. Code: `web/src/deckCards.ts`, `DecisionDeck.tsx`.

Answering from the deck (2026-12-01, owner): a click posts nothing as the owner. The card ticks (0–60 ms), slides 24 px left and fades (60–200 ms) while the next rises (120–240 ms) and takes focus; with reduced motion the check shows for 400 ms, then a plain swap. The agent gets the answer silently through the existing delivery, as `Decision "<question>": <reply>` (the option's reply, else its label). The lead gets a compact Got6's note: `Card <id> · your pick · "<reply>"`, then `Q: <question> · <where>` and how delivery went. The trace is a quiet "Decided: <option> · <question>" line in the Done feed (so in the chat's muted action lines) and "Decided:" on the card in the desk's Decisions panel.

## Lead as the owner's clone (approved 2026-12-01, building)

The lead does what the owner would, in three tiers. Route guards, not the prompt, hold each line.

- **Just do, and log it** (desk chat and the target's chat): create, rename and group spaces; start, end and message any agent except "mine"; most space and agent settings; attach an org/repo.
- **Decision card first**: close or delete a space; permission mode toward Auto; setup commands; clearing limits; attaching a local path; anything outward (merge or approve PRs, Slack, PR comments). On Yes, Got6 hands it to an agent, whose own Allow / Deny still applies.
- **Never**: answer Allow / Deny or its own cards; change Pause, "mine" or the lead-messages switches; Claude settings or hooks; shell runs; install extensions; skip-permissions; "remove anyway"; act on the desk itself.

Owner's answers:

- "Mine" agents: readable (all chats), never messaged, ended or changed; the lead proposes a card instead.
- The lead may message Auto-mode agents in every space unless the space opts out (stored `lead: false`).
- Start cap 3 → 6. It may end any idle agent not "mine"; worktrees with work are always kept.
- Sends: 20 → 40 in all per 10 minutes.
- Done feed kept 30 days.

Build order: 1 `read_conversation`, 2 Done feed, 3 relax limits, 4 space and group tools, 5 agent tools, 6 attach / detach repo, 7 action-holding cards, 8 change rate limits and auto-pause, 9 intro text.

Tiers live in code: `LEAD_TOOL_TIERS` in `src/server/lead/leadStructural.ts`. Every space, group, agent and repo change below goes through the owner's own route (`ownRoute`, with the session cookie), so its guard and checks apply; it counts once in a structural bucket (10 an hour, in memory) and once against the send guard; it is logged to the Done feed with an undo hint and as a line in the desk and the target's chat. Never the desk.

Step 4 as built (2026-12-01): `create_space {name, emoji?, topic?, repo?}` (repo: GitHub org/repo, cloned into Got6's folder first; a local path is refused to Decisions), `rename {space | agent, name}` (never the lead or "mine" agents), `set_space_about {space, topic?, links?, emoji?}` (what isn't given is kept; links replace the list) and `group {op, group, space?, name?, place?}`: create (optionally with a space), rename (to name), move (a space into the group), place (the group up or down), delete (its spaces stay, ungrouped).

Step 5 as built (2026-12-01): `agent_setting {agent, fresh?, model?, effort?, delegate?, handover?}` (the agent menu's own routes, in that order: delegate, model and effort, then fresh or handover, not both) and `acknowledge {agent}` (a ✅ on its last reply, as the owner gives; settles an open question). Neither on the lead or "mine" agents: the tool checks first, and the routes check again on their fresh snapshot when the call carries the lead's header (`x-got6-lead`, set only by `ownRoute`; it can only add refusals). `status` now shows each space's topic and its PRs with checks as last looked up (no new gh calls), and each agent's PR and context %.

Status at restart (2026-12-17): a handed-over lead's first message carries the `status` text (same builder, `leadStatusText` in `lead/leadTools.ts`), after the notebook and before the quiet-start rule, headed "Status at restart, <time> UTC", capped at the digest size. It fills a fresh status memory that the next session takes over once its id shows up (`prime` in `lead/statusDigest.ts`), so that session's first `status` call shows only what changed since the snapshot; after 20 minutes everything shows again, as before. Left out when the lead is off or paused or Got6 can't see the agents. `status` also lists scheduled jobs (name, when, paused); finished one-time jobs are left out. After the "New session" button the same text goes with the lead's next message, the one that carries the start context, built when that message is sent (`lead/freshStatus.ts`, `startStatus` in the send path) and primed the same way; a handover in between drops it, as the handover sends its own.

Step 6 as built (2026-12-01): `attach_repo {space, repo}` attaches a GitHub org/repo to a plain-folder space (cloned into Got6's folder) through the owner's attach route; a local path is refused with "put it on Decisions" until step 7. `detach_repo {space, repo}` never sends the confirm, so with agents' worktrees still in the repo it is refused with "put it on Decisions".

Space links and delete (2026-12-05): `space_link {space, op: add|remove, label?, url?}` changes one link on a space; the rest of About stays. `delete_space {space, preview?}` needs the owner's Decision card option `{ action: { kind: "delete_space", space } }` (one-time, 24 hours, like clone). It is refused while any agent there is working, waiting or marked "mine". Idle agents end; clean worktrees are removed; ones with unpushed or uncommitted work are kept and listed. Chat history stays. The desk is never deleted.

Talks like a teammate on Slack (owner, 2026-12-01, replaces "1 to 3 short lines"): the role text opens and ends with "Each reply is the Slack message a teammate sends after stepping away to do the work.", gives three short example replies, and asks for the outcome first, a problem in the first line, only what is new or differs, at most one question, a colleague's voice (no "happy to help", praise or sign-offs) and plain prose; routine status is Got6's lines, not the lead's; no reply to a card answer unless something needs the owner, one line at most for a decision answered in chat; `read_conversation` only when a reply isn't enough. When it advises on a permission or a decision, its why says what it checked in a few words ("read PR #57 diff"), or "not checked", and it never repeats that advice in chat. It lists every tool by tier.

No reply template for the lead (2026-12-01): Got6 no longer adds its reply instruction ("Reply the way you would to your tech lead on Slack…") to prompts to the desk's lead (the delegate one still goes when set), and the owner's messages to the lead (chat box and job route) lose a trailing copy of it: from that first sentence, at a line start or after a sentence, through the end, any whitespace. Nothing else is cut, and a message that is only the template stays whole. The stored message is the text without the template, so the chat shows what the lead got. Other agents are unchanged. Code: `src/shared/replyTemplate.ts`.

Routine status lines (2026-12-01): in the Lead chat, routine Done-feed rows (sent, held, delivered, review asked, cancelled, started, ended, acknowledged, space made, answer or closing delivered) read from three fixed phrasings per kind, with the agent or space as the link ("Gave alpha a task"). The pick is a hash of the entry (time, kind, targets), so a row never changes between renders. The full summary and undo show on hover. Anything else (cards, settings, unsure sends) keeps its own summary. Code: `web/src/leadStatusLine.ts`.

Bursts (2026-12-01): status rows under the same lead message, each within 30 s of the one before, render as one tight group with one time (`withBursts` in `web/src/leadChat.ts`). Display only; the Done feed is unchanged. A card, "N more" or a lead message ends a burst.

Long replies (2026-12-02): no mark and never cut; the "long" mark was removed.

Auto everywhere (owner, 2026-12-01): new spaces and every start (the lead's starts too) use Auto unless the owner picks otherwise; the space's Permissions setting stays. Once, on start, every space's stored Ask or Edits went to Auto with a note in that space ("Permissions set to Auto (owner, 2026-12-01)"); a marker entry in `spaces.json` (no space matches it, so older Got6 still reads the list) keeps it from running again, so a mode set later is kept. The lead itself stays read-only and asking first: Auto would let it run shell commands, which is "never".

## Problem and goal

Owner: "I get lost in the context switching. I want an agent being me that coordinates the whole thing, and I'm only on the decisions."

Today the owner is the lead: they hop between spaces, read replies, answer Allow / Deny, start and end agents, and judge what is ready. Goal: one chat with a **manager agent** that does the coordinating, and one **Decisions** list where everything that needs the owner lands as a short card.

## The manager

- **A normal agent**, in a space of its own ("Lead desk"), started by Got6 with a role prompt, its notebook and Got6's MCP tools. Any kind with Got6's MCP server can be the manager (Claude, Codex); others can't, as they can't call the tools.
- **One per Got6.** It sees all spaces, or only those the owner lists in the desk settings.
- **Works through small operations only**, each a tool on Got6's local MCP server (`got6`, next to `approve` and `worktree`), each a thin call into the same route the UI uses:

| Tool | Does | Route behind it |
|---|---|---|
| `status` | spaces, agents, state, context %, waiting asks, PR chips | `/api/state` |
| `read_reply` | an agent's latest reply, or its notebook; never raw logs | messages, notebook |
| `send_task` | one message to one idle agent | `POST /api/messages` |
| `ask_review` | starts a reviewer on a branch | start route + `send_task` |
| `start_agent` / `end_agent` | as `$new` / `$end`; end keeps worktrees with work | spaces/agents routes |
| `create_space` / `attach_repo` | as in spaces-as-folders "Operations" | same routes |
| `propose_merge` | a "Ready to merge?" card with the PR link | Decisions only |
| `decide` | puts any question on the Decisions list | Decisions only |

It never merges, pushes, approves a PR, answers an Allow / Deny card, or edits another agent's files.

## Decisions list

A new list on Today and in the desk sidebar. A card is:

- **Question** in one line, the **space / agent** it is about, and a link to the source (ask, reply, PR).
- **Options** as buttons (2 to 4), the **manager's recommendation** marked, and one line why.
- **"What I assumed"**: up to 3 lines the manager took as given. The owner can strike one; that goes back as a reply.
- **Priority**: Blocking (an agent waits), Today, Whenever. Blocking first, then oldest.

Kinds of cards: permission asks (the real Allow / Deny card, with the manager's advice shown under it), choices between approaches, business gaps (who sees it, defaults, failure states, retention), "Ready to merge?", and the manager's own must-ask operations (below).

- **One click** answers. A short typed reply works too. The answer goes back to whoever asked, through the normal send path, once.
- **Batching:** the manager holds non-blocking cards and posts them together (at most every 30 minutes, or when the owner opens the desk). Blocking cards go at once with a desktop notification.
- **Dedupe:** one open card per question; a repeat bumps the card, not the count.
- A card the owner answered in a space directly closes itself.

## What it may do on its own vs. must ask

Per desk, as a list of switches. Default is conservative:

| Operation | Default |
|---|---|
| `status`, `read_reply`, `decide`, `propose_merge` | on its own |
| `send_task` to an existing agent | on its own (each send shown in its chat) |
| `ask_review` | on its own |
| `start_agent` | on its own, up to 3 live agents it started (owner, 2026-11-30) |
| `end_agent` | on its own, only agents it started; worktrees with work are kept |
| `create_space`, `attach_repo` | ask |
| Anything touching `main`, deleting a worktree with work, a new repo or external service, a job over the budget | always ask, not switchable |

A must-ask operation becomes a card; on "Yes" Got6 runs it as the owner's action, not the manager's.

## Staying sane on context

- **Summaries only.** `read_reply` returns the last reply (already short, as all replies are) or the agent's notebook. No transcripts or tool logs.
- **Notebook** from the long-running agents design: goal, open decisions, who works on what. Auto hand over applies to the manager too; since 2026-12-11 it hands over at the Handover mark of the Handover threshold (120k tokens by default), since it never compacts.
- **Delegates heavy work** to agents and sub-agents: it never reads code or diffs itself; it asks a reviewer.
- **Wakes on events, not polls.** Got6 sends it one short digest when something changes (reply done, ask waiting, PR checks done), batched, at most one per minute.

## The owner stays in charge

- The owner can open any space or agent and talk directly. The manager sees that in its next digest ("you told api-fix to stop") and does not undo it.
- An agent the owner marks "mine" is off-limits to the manager (read only).
- "Pause the manager" stops all its tools at once; agents keep running.

## Security

- **Session-scoped tools.** The manager's MCP token is its run's own token (as `approve` today), tied to its pane id, gone when the run ends. Other agents' runs don't get the manager tools.
- **Same guards as the UI.** Each tool calls the same route code: shared guard, fresh snapshot, same-agent check, sent once. No new path around them.
- **No new way past Allow / Deny.** The manager can't answer permission cards, change a space's permission mode, or start anything with skip-permissions.
- **Audit log.** Every manager call is logged in the manager's "What it did" (tool, target, result) and in the target agent's chat as a small "from Lead desk" line.
- Its own Allow / Deny asks go to the owner like any agent's.

## Agent-neutral

Core: Decisions, the operations, autonomy switches, digest, audit. Per kind (adapter): the MCP wiring and role prompt flags. A kind without MCP tools can't be the manager.

## Compared with Firstmate

[Firstmate](https://github.com/kunchenguid/firstmate) (README, `AGENTS.md`) is the closest model: a "first mate" agent you talk to as "captain", which dispatches "crewmates" in their own worktrees, escalates "only real decisions" with evidence, options and a recommendation, and parks open ones as "holds". Its hard rules match ours: "Never write to a project", "Never merge a PR without the captain's explicit word", "Never tear down unlanded work". State lives on disk ("A restart must be a non-event") and a zero-token watcher wakes it on events.

Differences: Firstmate is a set of prompts and scripts its agent follows; here the limits are Got6 routes and guards the manager can't talk past. Its decisions live in chat and a backlog; here they are a list with buttons. We skip its "yolo" merge mode.

## Rollout, small reversible steps

Before step 1: tag `main` (`pre-lead-desk`). Behind "Lead desk (beta)", off by default.

1. **Read-only manager.** The desk space, the manager with `status`, `read_reply` and `decide` only. It summarises who is doing what and drafts Decision cards; the owner answers them in the target space as today. Off: hide the desk.
2. **Decisions list** with one-click answers routed back, batching and priority.
3. **`send_task` and `ask_review`.**
4. **`start_agent` / `end_agent`** (built: on its own up to 3).
5. **`create_space` / `attach_repo`** (needs spaces-as-folders step 2).

Each step adds tools; turning the beta off or deleting the desk space returns today's Got6.

## Risks

- **Wrong recommendation, clicked blindly.** Mitigation: "What I assumed" lines, the source link on every card, no merge ever.
- **Cost.** A manager awake on every event burns turns. Batched digests, one per minute at most.
- **Telephone game.** Tasks lose detail passing through the manager. Every send is shown in the target chat; the owner can read it.
- **Prompt injection.** A reply from an agent (or a web page it read) could tell the manager to do things. Must-ask rules and route guards hold regardless of what it reads.
- **Two bosses.** Owner and manager both steering one agent. Owner wins; "mine" agents.
- **Terms:** an agent driving agents edges toward "non-ordinary use" (`docs/engines.md`). Owner-started, no unattended schedule in step 1.

## Decided with the owner (2026-11-30)

1. The manager never answers Allow / Deny.
2. One manager across all spaces.
3. It starts no agents on its own until the owner allows it; then at most 3 at once.
4. Non-blocking cards go out every 30 minutes; blocking ones at once.
5. The lead keeps its own notes file (`people/<id>/memory.md`, by its saved id) across desks; Got6 only reads it.
6. It manages existing agents too, not only ones it started: status, read replies, send tasks, ask for reviews, and (with the switch) end them. Agents marked "mine" stay read-only to it.
7. The lead's default name is "Got6" (with its own avatar and a "lead" tag in chat); docs and settings call it "the lead". The owner can rename it like any person.
