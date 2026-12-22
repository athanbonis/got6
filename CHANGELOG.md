# Changelog

## v0.19.0

### New

- Presets: one chip in the top bar of the lead chat, on phone and desktop, shows the preset everything runs on and the lead's Ask or Auto. A preset is one set of picks for each role (lead, builder, reviewer, quiet): where it runs, the model and the effort. Three come built in (Thrifty, Standard, Deep) and can be edited or reset; you can add your own. Tap a role's line to change it with the model picker. Switching asks first, shows what changes per role, then moves running agents once each is idle; nothing is cut off mid-turn. An agent on its own pick is moved back, and its model picker says what the preset would run it on, with a way back. A project can have its own preset in its Settings (Agents), which replaces "Models by role". On the first start, each project's role choices become that project's preset and the lead's choice becomes "My setup", so nothing starts differently. Ask / Auto moved into the preset sheet. Each preset shows a rough guess of its cost per hour: one busy agent per role at list prices, leaving out roles whose model has no known price.
- Research first: for a new feature, an agent first looks at how others solved it and writes short notes to `research/<topic>.md`, then the builder starts from them. A switch in the lead's composer (in the + menu on a phone) turns it on for the next task, with a cap over the box: $1 and 10 minutes on Sonnet by default, shown as tokens on a Claude login. Change sets $0.50 to $5, 5 to 20 minutes and the model, and can make that the default. In the Standard preset the lead offers it with one tap (Research first / Build now); Deep runs it with $2 and 20 minutes; Thrifty never suggests it, and your own presets have it off until you set it. Small fixes never get it. At the cap it stops, the builder starts on the notes so far, and "$1 more" lets it go on and tells the builder when the notes change. The notes open in the usual preview chip. The research agent is not ended to free an agent slot while it is still researching; if it is gone, "$1 more" starts a new one on the notes file. Each preset's research line is editable (off, suggest or on, and the cap). The switch and cards also work on a lead-only phone.
- Model picker: with more than one Claude account, an Account row under Claude login picks the account for that agent alone, or for the lead. The default and the space's account are marked. Switching account starts a fresh session with a handover note, since each login keeps its own history; mid-turn it waits for the turn. Picking the space's account again (the default, for the lead) makes it follow that again. With one account the picker is unchanged.
- claude.ai artifacts: Claude agents can create and update artifacts in the space's claude.ai account. A link card under the reply opens it; it stays private until you share it. Deleting one asks you first. On by default for agents on a claude.ai login (Settings > Claude), never for the lead or read-only jobs; with an API key, on another provider, or when the account turns it off, Settings says why. The lead sees each agent's latest links.
- Shell view: each project gets a mark round the drawing, saying how many agents run, how many cards wait for you, stuck (in red) or idle. The drawing stays whole and keeps moving. Marks drift slowly, running ones a little more; what needs you or is stuck stays still, and so does everything with reduced motion on. A phone shows six marks and a wide window ten, the most urgent first; the rest fold into one "+N" mark that lists them. On a phone with no card open the drawing is a little smaller, so names fit beside it. Long names wrap and are cut to fewer lines when there is little height, so none overlaps or runs off the screen.
- Shell view: a project with no agent, plan or follow-up left keeps a faint mark saying what is left ("2 PRs to review", "PR in draft") until you say it is finished. Once all its PRs are merged it asks "Finished?": Finished takes the mark off until new work starts there (an agent, a plan or a new PR), Keep leaves it and asks again after another PR is merged. You can also mark it finished earlier, from its panel.
- Shell view: tapping a mark opens a short panel where the cards sit: done steps folded to one line, then Now (each running step or agent, what it does and, when its step list says, how far it is), Next (queued steps in order, with what each waits on, then the lead's queued messages and follow-ups), Waiting on you, and Done today. A project with no plan lists its agents. Tapping a step opens its why, time, branch, PR and result, or the running agent's step checklist. Done today lists every job finished today in the project, also by agents ended, renamed or removed since, and after a restart; it opens by itself when nothing runs.
- Shell view: tapping a project with a card for you goes straight to the card; a second tap opens its panel. Each row under Waiting on you opens its own card, or the project's first card when that one is gone. A plan step waiting on your OK has Approve, Not now and Ask why in the panel, and Open goes to the project's messages.
- Shell view: after 3 minutes without a touch, key or scroll on the Lead page, the shell comes to the front by itself. Never while you write, record, listen, select text or have something open, while the lead is working or asks for permission, or with a message you have not read. Back to chat, Esc or just typing brings the chat back.
- Shell view: Back to chat says "1 new" (or how many) when the lead writes while the shell is in front.

### Changed

- Shell view on desktop: the projects sidebar is hidden while it is open, as the marks show the same projects. The drawing and marks use the full width; a Decision card keeps its width, centred. Back to chat, Esc or any other way out brings the sidebar back as it was, open or folded, with anything half typed in it.

### Removed

- The progress ring in the top bar and the project's Progress tab. The shell view shows each project's progress, with the tab's content in its project panel, and an old Progress link opens the project's messages. Unskip, and moving steps up or down, went with it, on the server too; the lead can still change the plan.

### Fixed

- Shell view: Back to chat keeps your place in the chat when you had scrolled up with a Decision card open, instead of jumping to the end.
- Phone: a long second or later option on a Decision card wraps inside the card instead of running off its edge, in the chat and in the shell view.
- The lead is told, once, when a plan step starts waiting for your OK, and its status lists the step under "Needs the owner" until you answer.
- Model picker: the picked effort shows a full outline, first and last segments too.
- Model picker: an agent or the lead on a model the list no longer shows (an older one it was started on) now shows that model, marked as picked. The "its own pick" and "now" notes stay close to the model's name on wide screens.
- Model picker: an agent that isn't installed now shows under "Where it runs", dimmed and marked "Not installed", instead of being left out. Tapping it points to Setup.
- Page previews: mockup pages with a contents line of jump links no longer show as "Held". A small link that only jumps within the page is now a warning, and a link that wraps onto two lines no longer counts as overlapping. A page that is held says why in plain words ("Held: text overlaps on a phone") and has an Open anyway button. Pages held under the old rules are checked again.
- Phone: opening the + menu in the lead's chat puts its tools on their own row above the text, so the message field keeps its width and nothing wraps.

## v0.18.0

### New

- One chip per agent, in the project header and the agents list, opens a model picker: where it runs (Claude login, Codex, OpenRouter, your own API key, Local, Kimi), then model, then effort. A model or effort change applies at once in the same session and can be undone. Moving to another place asks first, then starts a fresh session with a handover note; the old session is kept, and moving back resumes it. Mid-turn, the switch waits for the turn to end. OpenRouter shows its live list with search and prices, and greys out models your key can't use. A place that isn't ready says why, with Sign in or Set up. The same picker sets a new agent's "Runs on", a project's "New agents start on", and the lead's model and effort from Settings › What runs the lead › Model and effort….
- Bedrock is hidden from the pickers, the lead's choices and Add in the providers list until it is tried on a real install. A Bedrock entry already saved stays in the list and keeps working for agents already on it.
- The Claude model picker and the lead's model choices now come from Anthropic's published model list, checked once a day, so new models such as Opus 5.6 and Sonnet 5.6 show up without an update. "opus", "sonnet" and the other short names point at the newest of each. If the list can't be read, the built-in list is used. Agents saved with an exact model keep that model. Cost estimates now include Opus 5.6 and Sonnet 5.6.
- Spaces are now called projects everywhere you read them. New project, New group, Rename project, Move to group and Rename group now send a short line to the lead's chat and open Lead; the lead asks what it needs and does it. Change emoji and Delete group keep their own dialogs.
- Delete project (was Close space) removes the project from Got6. Its folder and chat history stay on disk.
- Got6 now watches the PRs an agent is tasked with or shows a chip for, not only the ones it opened, and sends their news to that agent as well as the lead. They sit in a watch list, up to 10 per space; merged or closed ones drop out first.
- A handover of an agent that is only waiting (on CI, a run it started, or an answer) no longer asks it to write its notebook. Got6 writes it from the plan, git, the PR's state and checks, the comments it already answered, and the last message it got, which costs fewer tokens. An agent in the middle of work still writes its own, and so does any agent whose state Got6 can't read.
- When an agent's turn changes a Markdown or HTML file that a chip showed earlier in the chat, its reply shows that chip again, marked Updated, even if the reply doesn't name the file. This works over the whole chat, also when the earlier chip is on an older page not loaded. Files with no earlier chip get none. Known gap: only the agents' own file tools count (Claude's Write and Edit, Codex's file changes), so a file changed by a shell command, such as sed or a script, is not marked.

### Fixed

- Your own replies on a PR are no longer dropped when you and the agents use the same GitHub login. Got6 now skips only bots and the comments its agents posted.
- Desktop: the "Where we stand?" chip keeps a small gap from the Send button.

## v0.17.1

### New

- `got6 restart` and the lead's `restart_got6` tool restart Got6 once every other agent and helper is idle, holding new messages meanwhile. After 10 minutes they name who is still busy and don't restart; `got6 restart --force` restarts anyway; the lead can't force, it asks you on Decisions.
- After any stop, crashes included, agents that were working are told once to check and continue, and the lead tells you who was cut off. A message on its way is sent again only if it surely never arrived; if unsure, the lead is told instead, so nothing runs twice.

### Changed

- Lead replies: the bar that shows when you point at a reply, and the long-press menu on a phone, no longer repeat Read aloud and Copy when their icons already sit under it. Other replies keep both, and the phone menu keeps Select text.
- When a follow-up or scheduled job goes to the lead, the Lead chat shows a small grey line, such as "Follow-up: ci: red #212 (52/55 checks)", instead of a message that looks like you sent it. Tap the line to see the full text the lead got. Older ones in the chat stay as they were.

### Fixed

- Got6 no longer crashes at start when a message to an agent is due right away (the start waited on itself past its 10 second limit). The lead's restart note is now kept until it is sent.
- Desktop: the mouse shows the normal arrow, and the hand only on things you can press.
- Desktop: the message box and other fields are back to their normal text size. Phones and touch screens keep the larger text, so iOS does not zoom in.
- Desktop: dialogs such as What's new, How Got6 works and Report a bug are centred boxes again, not full-width sheets. Phones and touch screens keep the sheets.
- Desktop: the account usage rings are back in the top bar, before your profile picture. A click opens Usage. Phones stay as they were.
- Desktop: the projects sidebar has no tint and no line at its edge; it is one surface with the chat.
- When the lead has nothing to say but types 👍, 👀 or ✅ next to its hidden quiet mark, you no longer get an odd "✅ (quiet)" message. The emoji shows as a reaction on your message instead.

## v0.17.0

### New

- Lead checks the record: before the lead says whether something shipped, how Got6 works or what was decided, it looks it up. A new `search_record` tool searches every space's decisions, notes and designs, its notebook and memory, and the repos at the latest release. When you ask a "didn't we...?" or "is it shipped?" question, Got6 also looks it up itself and gives the lead the top lines. A reply that checked shows a small line, such as "checked: decisions, notes, v0.16.0", or "not checked" if the search did not run.
- Live words while you speak: with the mic button, the words heard so far show in the message box, underlined, as you talk. When you stop, the final words replace them.
- Waiting decision cards show in the full-screen shell view: the top card sits under a smaller drawing, with the deck's "1 of N" pager. Swipe on a phone to page. After the last answer, "All answered" fades after a few seconds.
- Under a lead reply: a speaker icon reads it aloud and a Copy icon copies it as plain text. On a phone, a long press opens a clean menu with Copy and Select text.

### Changed

- After time away, the Lead chat shows a "New since 14:05" line above the first message you have not seen, and scrolls to it. The calm view after idle time and its away-time setting are gone.
- Progress tab: running jobs and steps that need you open by themselves; done and later steps stay one line. Agents with no step list yet start folded. A row you open or close stays that way while the tab is open.

### Fixed

- Voice on iPhone no longer sits at 100%. The phone downloads the voice model once and keeps it, so a restart or update does not download it again. The note shows the real progress, and a failed load shows Try again.
- Settings › Providers: Test works for OpenRouter. Types that need an address show a short hint instead of a greyed-out button, and long model lists (up to 2 MB) no longer fail as too large.
- Got6 run as a service no longer opens a browser tab at start, and neither does a start with no screen. The sign-in link is still printed.
- An agent resumed while Got6 starts now waits for Got6's tools to be ready, so the lead no longer starts without them.
- A reply's Details show only your own words, not the instructions and space notes Got6 sends with an agent's first message.

## v0.16.0

### New

- Data safety: the data folder has one data version (`data-version.json`). At start, an older folder is copied to `backups/` (the last 3 stay) and then upgraded. If the upgrade fails, Got6 puts your files back, says so and does not start. A folder from before 0.12 is left as it is, with a start-fresh message. Every state file now has a version, and a write keeps fields it does not know, so going back to an older Got6 loses nothing. Left-over `*.tmp` files and old `providers.json.before-list-*` copies are removed.
- Card sets: the lead or an agent can ask related questions as one set. The deck shows it as one item with "4 of 11", Back and Next. Answers are kept as drafts, a summary lists them all (tap one to change it), and one Send sends them, so each asking agent and the lead get one recap. Send can also send early. A question that repeats one in an open set is refused and the match is shown; `distinct: true` asks it anyway. The phone shows the same sets, summary and Send; a set can be started on one device and finished on another, and an open set counts as one in the Lead dot.
- New repo: a plain space's Repos list (Settings, desktop and phone) can make an empty git repo with one empty first commit in the space's repos folder and attach it. It needs git; without git it says so and changes nothing. It never writes into an existing folder, and offers to attach one that is already a repo. The lead can do the same with `attach_repo` and `new: true`. A repo space's Extra repos has the same button.

### Changed

- Codex is fully supported (tried with 0.179.0): commits work in a worktree with no Allow, repos work in a plain space folder, and a turn's usage counts every model call. Each Codex agent writes only to its own branches (`got6/<agent>/...`), never to `main` or another agent's branches.
- git and the GitHub CLI (`gh`) are needed only for repo spaces. A plain space works with no git installed, and Setup no longer counts a missing git as a problem; its card says "For repo spaces".
- CI: every PR into main runs the tests on Linux, Windows and macOS.
- README screenshots show the new lead shell and the desktop sidebar.

### Fixed

- Windows: the visual page check no longer leaves its browser profile folder in the temp folder.

## v0.15.0

### Changed

- Desktop (900 px and wider): the projects panel is back as a full-height sidebar flush to the right edge of the Lead page. It has one row per project with its state, an "Add a project" link, the space groups (fold, menu), New space / New group, the space menus, and Scheduled with what agents left running. Hide projects folds it to a slim strip; there a clock opens it and shows a dot when a missed or failed job waits. Each device remembers the choice. The top-left menu button and its drawer are gone on desktop. The phone is unchanged.
- Desktop: the top bar spans the full width again, and Ask / Auto sits beside attach in the message box, also on the empty and first-run pages.
- Sidebar › Scheduled lists only what still matters: upcoming and paused jobs, missed runs, waiting follow-ups, and jobs or follow-ups whose message could not be handed over. Jobs that ran and follow-ups that were sent or dropped no longer show. With none, only "Scheduled +" stays.

### Fixed

- Haptics tick again on iPhone (iOS 26.5 and later): the tap now lands on an invisible switch inside each button, since iOS no longer ticks for a switch clicked from script.

## v0.14.0

### New

- New lead shell, on phone and desktop. The Lead chat floats over a blurred, living Shell; the small shell button in the top bar brings it forward, a tap opens it into one ring per space with its name and status, and a tap on a name shows that space's agents, with an Open button. There are no Lead/Spaces tabs and no bottom bar: off Lead, the Back buttons go to Lead and carry its waiting dot. Back to chat, Esc and the button return. Lead replies sit in a light glass bubble, and while the lead works a bubble of three breathing dots shows and the Shell speeds up a little. Talk, voice input and Read aloud keep working.
- Sidebar: a "Scheduled" section under the spaces lists your scheduled jobs, one row each with its next run; "+" adds one, and a row's menu runs, pauses, skips, cancels or deletes it. What agents left running shows under it.
- The lead stays free to answer: its foreground chores (heavy commands, gh writes, gh or push loops, long sleeps) are refused with a hint to run them in the background or hand them to a helper (Settings: "Lead keeps chores off its shell", on by default). If the owner waits more than 30 s (Settings: "Ask a busy lead to answer after"), Got6 asks the lead once to hand off and answer. Nothing new shows on screen.

### Changed

- Desktop now has the phone's design: one structure at every width, with the same Lead page, sidebar drawer and controls, only centred on a wide screen. The list column, the Spaces toggle, the projects rail, the Progress strip, the top-bar usage rings and devices pill, the selection bar and the Alt+1/Alt+2 and Alt+Left/Right shortcuts are removed.
- A restart in the middle of a handover no longer leaves the agent stuck: at start Got6 finishes a handover it was cut off in (the notebook came, the new session never began) and starts the fresh session from the saved notebook; a message to an agent that has no session yet now starts a fresh one instead of showing "Not sent".
- The new lead shell is the only one. The old Lead/Spaces tabs, the Spaces page and the shell glide into a reply's avatar are removed.
- Sidebar: no Lead desk or Activity rows. Usage is in Settings and scheduled jobs are in the sidebar.
- The Activity page (agent feed, unread filter, mark all read, what the lead did) and its Alt+A shortcut are gone. So are the Lead desk's Decisions tab, the decision log page (with the phone Decisions and Log pages), the desk's done feed and the `/api/lead-desk/decisions-log` route. Open cards stay in the Lead deck; agents still record decisions in each space's decisions file.
- Search is gone: no search box in the top bar, no Ctrl+K, no search API.
- Lead no longer dims the chat after 3 minutes without input.
- Settings › Lead has a "Paused" switch to pause or resume the lead.
- Desktop message box: no formatting bar at rest. A small bar (bold, italic, strikethrough, code, link) floats over selected text, like on the phone; Tab reaches it and Esc goes back to the box. The shortcuts work as before. On the Lead, Ask / Auto and "Where we stand?" sit beside the attach button.
- A picture, video or page a reply names outside the space and agent folders (for example under ~/.cache) now shows a chip that says "Not in a space folder". Before, its chip showed "Checking…" and then vanished.
- Attachments can be up to 25 MB each (images were 10 MB, HTML pages 5 MB). You can also attach PDF and text files (.txt, .md, .json, .csv); the type is checked by the file's content, and a tap on the file chip opens it in a new tab. A sent file shows as "name · size" on one line (long names cut in the middle). The file stays on disk and the agent gets its path. A file that is still too big says the limit in one line. The HTML preview opens pages up to 25 MB; a page over 5 MB asks "Open anyway" first so it cannot stall a phone.

## v0.13.0

### New

- Spend cap (off by default): set a daily token cap per agent and for the whole space in the space settings. An agent at a cap starts no new turn (the one running finishes) and a card on the Lead page asks: raise the cap, allow once, or stop.
- Space settings: model and effort per role (lead, builder, reviewer, quiet pass). A start's own choice still wins, then the space's choice for the role, then the agent kind's default.
- Lead: `pr_brief`, `ci_status` and `wait_for` give one coded line for a PR, its checks, comments and reviews. `follow_up_job` can wait on a PR (merged, green, red, conflicting, a new comment or review) or on a timer, and wakes the lead once.
- Lead: `scheduled_jobs` lists, pauses, resumes and deletes the lead's own jobs and follow-ups. Your own jobs are never shown or touched.
- `got6 service on|off|status` (Linux with systemd): starts Got6 on login as a user service. Each agent runs in its own systemd scope, bound to the service, so systemd-oomd stops one agent instead of all of Got6, and a hard stop leaves no orphans.
- Chat: a bare `#N` and real commit hashes link to the space's GitHub repo, taken from the home folder's origin first, then attached repos and links.
- Decisions deck: a PR card shows the PR's files and CI line, before and after thumbs from the agent's report, and what it spent (proof). A decision card shows the pick with the other options as small links.
- Lead replies carry a quiet "spent · saved" tag (spent in tokens; saved shows "—" until a baseline exists). Tap it for a receipt sheet.
- Jira (beta, read-only): search by JQL, open an issue, your open issues and comments, as tools on Got6's MCP server. It stays off and unlisted until a site, email and API token are pasted in Settings. The token is kept in a private file and cut from logs, agent output and bug-report drafts.
- Spaces shell: a layer with agents working takes a soft green tint that breathes with the shell; orange still wins.
- Haptics: a light tap on your phone when you allow or deny, answer a deck card, send, or open a reply's receipt. iPhone (iOS 18+) and Android. On by default on touch devices; Settings > Notifications & sound > Haptics turns it off. Nothing on a computer.
- About you: a small profile (name, reply length and tone, main projects, timezone) in Settings > Profile. Your lead reads it at its next start and can save it when you tell it in chat.
- First run: an empty Lead chat opens with a short greeting from Got6 that asks for those few facts. It costs no tokens and goes away once you write or dismiss it.
- API providers (beta): a list of named entries. Add OpenRouter, Bedrock, an Anthropic-compatible address or a local server (Ollama, LM Studio, llama.cpp), several of each. Paste a key in a password box (kept in a private file in the data folder, never shown again, only its last 4 characters), or name an environment variable instead. One Save per entry saves its fields and a pasted key together. A Test button asks a local or custom address for its models. Plain http works for this computer and home networks (private ranges, Tailscale, .local), with a one-line warning when a key would go over it to another machine. Space and new-agent pickers list every entry that is on, by name.

### Changed

- Fresh agent per task: the lead starts a new agent for new work. A task to an agent that finished needs `follow_up: true` (each use is logged), and a finished agent is freed at the cap at once. The new agent is pointed to the old one's notes, and its name follows the plan title.
- Ending an agent always saves its worktree (with uncommitted and untracked work) to `refs/got6/kept/<name>` (or `-2`, `-3` if taken, never overwritten) and then removes the folder, in the background; the branch stays. Only a failed save keeps it, and the space says so. A start can use `from_kept`. Worktrees left by agents that are gone are saved and removed at startup. Agents marked mine and shared tabs keep today's rules. The end dialog no longer offers "Remove anyway" for the others.
- Chat: compactions and handovers are one dim line that opens the notebook, and back-to-back ones fold ("compacted 2×"). Routine Got6 notes are dim one-liners; a run of them folds to the newest with +N. "(running)" and "(quiet)" are left out of shown replies. "Worked for" moved into Details.
- Chat: "Blocked, waiting for you" taps through to the ask, handover choice or open question. Once the ask is answered, or the agent's run ends, it is a dim "was blocked" line.
- A space that is a plain folder with no repo, nothing attached, cloning or linked shows no branch or PR line, no PR checks button, no sign-in hint and no PR chip on Lead cards.
- Compaction notes no longer show a size. A third compaction within ten minutes becomes a handover.
- Claude runs deny built-in tools Got6 never uses (Workflow, AskUserQuestion, ScheduleWakeup, ReportFindings, ShareOnboardingGuide).
- Lead: PRs, CI watching, version bumps and releases go to a project agent; the lead reviews and merges.
- The three fixed providers moved into the list with their ids, so pins keep working. OpenRouter and Your own API are always kept, even empty; only an empty Bedrock that nothing uses is dropped. A fresh start begins with those two, off. A removed entry stays removed. A broken file is kept once, not at every start. Removing or adding an entry handles its key first, and a key with no entry is cleaned up.

### Fixed

- A helper's compaction is no longer counted as its agent's, and its summary no longer replaces the agent's notebook.
- Usage and activity for a reply could miss its turn's last lines when the reply showed before they were written; reads now wait for queued writes.
- An agent stopped while it waited on an ask no longer stays "blocked".

## v0.12.0

### New

- Lead chat: while the lead works, the tiny shell breathes centred at the end of the chat; when a reply arrives live it glides left and becomes that reply's avatar, then the bubble fades in. Only for live replies; with reduced motion it fades instead.

### Changed

- The Spaces tab opens the shell view. The top bar's shell button is gone; the old list is behind "All spaces".
- Spaces: "All spaces" is a clear pill under the shell in every state. A picked layer shows an "Open <space>" hint, and a second tap on it opens the space.
- The idle shell and the Spaces shell turn orange when an ask waits, the lead's own Allow / Deny or a blocked agent's too.
- Lead tone Natural: replies are 2 to 4 short sentences, point first. In every tone the lead names an agent once, when work starts, and does not explain staffing.

### Fixed

- A plain "Got6" in text is never linked as a mention (it is the product name); `@Got6` still links to a live lead. Got6's own notes are left out of the mention roster.

## v0.11.0

### New

- Sending a message from the message box lifts the text into its new bubble (about 0.3s, soft ease-out). It is skipped with reduced motion and for sends from cards.
- Lead tone Natural replaces Relaxed: the lead texts like a human tech lead, short, with no status labels or bullet reports. A saved Relaxed or Chatty reads as Natural.
- The Shell: a drawing of fine layers, one per space, replaces the Live graph on Lead. It is tiny (about 32px) at the end of the chat while the lead works, above any cards, where the dots and the "working" text were (screen readers still get the text). It is big in an empty chat and centred on the calm landing, which now has one "↑ Chat · N open · time" line in place of the preview and the Earlier bar. Nothing is drawn behind a chat in use. After 3 minutes without input it comes to the middle, bright; any input sends it away. Click it to open it into one labelled layer per space. Reduced motion shows it still.
- The top bar's graph button is now a plain shell icon named Spaces, and the old Live graph is gone. It opens the whole shell in place of the chat, with what needs you listed under it in orange. Press the shell to open it into one layer per space, press a layer to see its agents, and press beside it or Back to close it again. Press a space to open it. On Activity the Live tab is gone. The Live background settings are gone.
- Structured artifacts: an agent sends JSON for a report, comparison, decision or plan with `show_artifact`, and Got6 checks it and draws it with its own components (never agent HTML), in both themes and on the phone. A bad payload comes back with its exact errors (`stats[2].value: required`) for one retry; a second bad one gives up. A decision puts a card on the Decisions list and its buttons answer that card. In chat the `artifact:<id>` line becomes a chip that opens it; `#/artifact/<id>` is a page of its own. A Lead-only phone opens the lead's own artifacts, and no others.
- Kit: Got6 serves a small style kit for agents' HTML pages (`/kit/kit.css` with Lato, plus page templates), with the same type scale as Got6's artifact pages, so free HTML and JSON artifacts look like one family.
- Visual check: place words in the text ("on the right", "above", "below") are a warning, since the layout stacks on a phone.
- Kit: a mockup board (`meta got6-board=mockup`) lays its frames side by side with `.board` and `.frame`, stacked on a phone; the kit rule for agents names it and stays under 95 words.
- A page an agent links is checked first in a browser (contrast, sideways scroll, overlaps, tap size, reading load). The page is read once it has loaded, so the kit is always applied; a slow first browser start gets its own wait; and the browser's throwaway profile is always removed. With errors the agent gets one request to fix it and the link shows as "Held: 3 issues · fixing" until a version passes; a page that passes shows "Checked · 0.6 min read". Warnings never hold a link. The browser is Chromium, Chrome or Edge, on PATH or in its usual install place on Windows and macOS; with none the page is "not checked". Mockup boards (`<meta name="got6-board" content="mockup">`) are checked per frame width.
- After a handover or a New session the lead's first message carries a status snapshot (agents, PRs, who needs you, open cards, queued messages, scheduled jobs), marked "status at restart" with the time, so it needs no `status` call before it can answer you. Its next `status` call shows only what changed since. `status` now lists scheduled jobs too.
- An Ask / Auto switch in the lead's own chat, beside "Where we stand?". It is the same setting as Settings, Lead, and the running lead takes it from its next turn, without a restart (Claude and Codex).
- On a phone, the same switch is a small Ask / Auto label in the lead's top bar; a tap opens the two choices.
- The lead in Auto gets the same Allow / Deny card as agents when Claude Code's own check blocks a call.
- When the lead already has the most agents it may start (the cap in Settings, default 6), `start_agent` ends its most idle one that is safe to end (idle 30 minutes, nothing waiting on you or the lead, worktree clean and pushed) and says which. If none is safe it refuses as before, with why each was kept. `status` marks such agents "can be freed".
- The lead has a `follow_up_job` tool: send a message to an agent or to itself once an agent or a GitHub run finishes, on success, failure or either. An agent counts as finished at its first reply with a done or failed digest after the follow-up was set, also one that came while Got6 was closed; a run is checked about once a minute with `gh`. It fires once; while the lead is paused it is held and goes after the resume; one still waiting after 7 days is dropped and the lead is told. At most 10 waiting. It shows in the Scheduler list with Cancel.
- Setup's "Your projects" shows one short line per source (herdr, Orca, tmux, Git folders, Agent history): Searching…, Found N, Nothing found, or "herdr is installed but not running. Start it, then Retry". A source that is not installed is left out, except herdr, which says Not installed. Rows appear as each source finishes.
- A Usage page: click the rings in the top bar (on a phone, Usage in the profile menu). It shows your accounts' limits, tokens for Today or 7 days (with the lead's share, an estimated cost and cache reads), tokens and a small chart per space with its agents under it, and memory, CPU and processes per space. Agents of a closed space show under "Closed agents".
- A setting "Agents the lead may start" (Settings, Lead): 1 to 12, default 6. A line under it says when this computer is low on memory or busy; it only warns.
- Each agent's activity log now records its space.
- The Usage page draws each account's 5-hour windows over the last 7 days as thin bars, one per window, as high as its peak. It starts empty ("Collecting since…") and fills as agents report; Got6 keeps the readings in `limits-history.jsonl` (one line per account every 5 minutes and at each reset, 8 days at most).

### Changed

- The Claude lead can save to its own Claude Code auto-memory folder and nowhere else: its other file edits stay refused in every mode.
- The GitHub CLI is optional in Setup: not installed, it shows as "Optional: adds PR and CI status" and Setup is ready without it. Only git is needed.
- After Skip setup, the note says a tool is missing only when it is not installed. A rate limit, a network error or a slow `gh` no longer reads as a missing or signed-out GitHub CLI: Setup and Settings > Connections say it couldn't be checked, and the note leaves it out.
- The lead's `ask_review` is blind by default: the reviewer gets the code, its diff and the goal, and checks it on its own, without the author's report. `goal` is optional; left out, the reviewer takes it from the PR title and description or the branch's commits and says in one line what it took. The lead can pass the author's report with `author_report`; the reviewer reads it only after its own check and says where it differs.

### Removed

- Activity's Usage tab no longer repeats the tokens and resources; it links to the Usage page.

### Fixed

- A bug report's temp folder and the macOS sign-in script are removed also when writing them fails.
- Got6's own background git (clone fetches every 5 minutes, update checks, updates, the lead's commands) no longer opens Git Credential Manager's "Sign in with your browser" window on Windows: it runs with `GCM_INTERACTIVE=never` as well as `GIT_TERMINAL_PROMPT=0`. A fetch refused for sign-in shows one line in the space's Repos panel, "Couldn't fetch: sign in to GitHub", until a fetch works.
- Phone message box: once full, it ends on a whole line and scrolls to keep the line you are typing in view, also with the keyboard open.
- Finding projects in Setup is faster: all sources start at once with a short time limit, herdr's two reads run together, and git is asked about several folders at a time. It takes about half as long, and the first rows show sooner.
- The test suite no longer leaves temp folders behind: each run uses a folder of its own, cleans it after each test file, and fails if one is left. A macOS sign-in script that can't open Terminal is removed too.

## v0.10.0

### New

- In Auto, when Claude Code's own check blocks a call, you get an Allow / Deny card with the exact call and the reason. Allow lets that one call run; Deny or no answer in time keeps it blocked, as before. The chat line says Claude Code blocked it and whether you said no or nobody answered. It never allows on its own. Claude only (Codex already asks on a card).
- "Don't ask again" on an Allow / Deny card, for Claude agents: a simple test, build or type check command (such as `npm test`) shows the exact rule, e.g. `Bash(npm test:*)`. It is saved for that space and listed in its Settings with Remove; agents use it from their next message. Risky or unknown commands (push, delete, merge, release, publish, force, reset, secrets, shell syntax) are Allow once only. Not for Codex: its "always" lasts one session, and a lasting rule would mean writing your own Codex settings.
- The lead can write HTML pages under `previews/` with `write_note`.
- While the lead works, its short update shows faintly in its chat.
- Codex accounts: add more Codex sign-ins in Settings > Accounts. A new one starts clean (nothing is copied or linked from your Codex folder). An agent's restart stays on its account; if that login was deleted, the restart is refused and you can start a fresh session instead.
- When a plan's usage limit stops an agent or the lead, it goes on by itself a minute after the limit resets, also if Got6 was closed meanwhile. The chat says when, with a Cancel, and messages held for it go first. Claude and Codex only; agents on an API provider don't. Settings, Agents has the switch, on by default.
- The lead's messages waiting for a busy agent are kept over a restart.
- A Codex agent or Codex lead saves its notebook before Codex compacts in a long turn. Got6 asks once, mid-turn, with a new `save_notebook` tool and the agent works on; after the compaction the agent gets its notebook back once, and the chat says whether it was saved first. Codex's own limit is only read, never changed. Off with the auto handover switches.
- Pictures you attach to a Codex agent now really reach it, as image inputs beside the text (on a new turn and in a mid-turn message), not as a path in the text. A picture whose file is gone is refused with a plain note. Held messages keep their pictures. Tried signed in on Linux.
- A message you send to a Codex agent while it works now reaches it at once, as a steer into the running turn, and gets its ✓✓ when Codex accepts it. If Codex refuses it, it waits and goes as its own turn, in order. Slash commands still wait for their own turn. Tried signed in on Linux.
- Setup asks which agents you use: Antigravity, Claude Code, Codex, Grok, OpenRouter or your own API. One that works is enough, and Claude Code is no longer needed to finish. Each row says what it still needs, and the page says what the lead will run on, or that none of your agents can run it yet. Under Codex it says what a Codex lead can't do yet.
- Settings, Lead has a "What runs the lead" row: pick Automatic, an agent's own login or an API provider. It shows from the computer's own data what each can do now (signed in, no key, turned off, can't lead yet; a held lead such as Codex's is marked "asks before most commands, no edits"), says plainly why a chosen one won't start, says a chosen agent that is not installed won't start, keeps the row with a retry when it can't be loaded, and says a change applies at the lead's next fresh start. It is read-only on a paired device.
- Codex agents now have Got6's own tools, as Claude agents do: `ask_owner`, `attach_repo`, `record_decision`, `report_steps` and `report_gate`. The first four run without asking; `report_gate` asks with Allow / Deny. Your own MCP servers in Codex now ask on the same card, with the server's and the tool's name. Codex agents you already have get the tools but not the text about them.
- A setting for what runs the lead: an agent kind and, for Claude, an optional API provider (OpenRouter, Amazon Bedrock or your own API) with a model. Automatic is the default and never picks an API provider: it takes the first agent whose own login is not known to be missing, as before, so a key is used only when the owner chooses it (a computer with only an OpenRouter key saves that choice in Setup). A saved file that cannot be used refuses the start; it is never read as automatic. A change takes effect at the lead's next fresh start, and a chosen provider that cannot start refuses; it never falls back to another login. Only the owner on this computer changes it. (Beta, not tried on a real install.)
- A lead on a provider no longer shows Claude plan limits, is not told to add claude.ai connectors, and keeps the provider's model instead of a saved Claude model id, on a first start and on a resume (its effort and a model alias still apply; your own API with no model set keeps the id).
- Codex can now be the lead (beta; tried signed in on Linux with one small model; its sub-agents keep the same limits). It is held: no shell, no file edits, every ask declined with no card, and project files only through a new `read_file` tool (text files in your approved folders, never hidden files or folders). It does not start unless Codex confirms its shell is off. Your own MCP servers are off for the lead only. Choose it in the lead setting; automatic still picks Claude first.
- A Codex lead can now run a program (gh, git) with a new `run_command` tool. A command shows a card with the exact command and folder, and does not run until you press Allow; no answer means no, and there is no "always". Plain git and gh reads run with no card. With the lead on Auto, everyday git and gh changes in a repo you trust do too: add, commit, fetch, a new branch, switching branch, a push to `origin`, and creating, editing or commenting on a pull request or issue. A repo that sets its own hooks folder (husky) still gets a card for those changes. Force pushes, merges, deletes, releases, deploy-like branches, files that look like secrets, tests and builds, and anything Got6 does not surely recognise still get a card. "What it did" shows the command that really ran. It runs one program with its arguments, no shell, in one of your approved folders, one at a time, for 2 minutes at most, with no input, no Got6 variables or API keys and its output cut at 30,000 characters. If Codex gives up or you stop the lead, the card goes away and the command does not run. The folder is where it starts, not a sandbox. A Codex lead started before this keeps its old instructions until a fresh session. Tried signed in on Linux; not on macOS or Windows.
- A Codex lead can now find files: `list_files` (what is in a folder, or by name below it) and `search_files` (plain text, answered with path and line number). Same folders and rules as `read_file`, no card: never hidden files, links are not followed, `node_modules` and similar folders are skipped, and a long answer is cut and says so. No regular expressions. A Codex lead started before this keeps its old instructions until a fresh session.
- A Codex lead can now search the web, as a Claude lead can. With the lead on Auto it searches by itself, over OpenAI's index. With the lead on Ask, every search shows a card with the exact query, and nothing is searched until you press Allow; no answer means no, and there is no "always". Allow starts one short Codex run of its own, on your Codex login, that gets only that query. That run also reads the AGENTS.md in your Codex folder, if you keep one, as every Codex run does. A Codex lead you already have is told about it at its next fresh session.
- "What it did" shows a Codex agent's web searches: what it searched for and the pages it found.

### Changed

- Fewer wake-ups of the lead. An agent's reply that only says its work is still running (marked `(running)` on its last line) doesn't wake it; the next wake carries it as one line, and it wakes the lead after about 10 minutes if the agent sits idle with nothing running. After a handover, an agent with nothing open and nothing new replies `(quiet)`, which never wakes it. A question, a failure, an Allow / Deny or a digest still wakes it. Claude and Codex agents.
- A space's permission mode change (Ask, Edits, Auto) and the lead's mode now reach running Claude and Codex agents from their next turn, with no restart. If an agent can't take it while running, Got6 restarts it on the same chat when idle, before your next message. Other kinds switch at their next start.
- A Codex lead now keeps your own MCP servers from your Codex config when "Lead uses my connectors" is on (the same switch as for Claude). In Ask, every call of those servers asks you on a card, also a sub-agent's. In Auto, a call a server marks read-only (and not destructive) runs, and the rest ask. Off keeps today's behaviour. claude.ai connectors stay Claude-only.
- Settings is shorter. Agents & providers, Lead and a space's settings show the few settings most people need; the rest sit under a closed "Advanced", which says when something in it is changed or set by company policy. Search and links open it for you. Each agent shows only settings it really has; what an agent can't do is now in `docs/engines.md`. "Trimmed lead" and "Lead uses my connectors" moved from General to Lead. No setting was removed and no saved value changes.
- When a tool call is denied, the chat says who blocked it and, when that is certain, that nothing ran: "Claude Code blocked the lead from pushing to main on origin. Nothing ran." instead of "Denied: a tool call (Bash)." Claude Code's own block, Got6's rules, a hook, your Deny and no answer in time read differently. Only a plain push or PR merge is named; anything else names the tool, and the command itself is never shown.
- The API provider with your own address is called "Your own API" everywhere; Settings called it "Custom endpoint".
- New Codex agents are told Got6's working rules at the start, as Claude agents are: short reports to the lead and carrying on until the work is done. Your own `developer_instructions` in Codex's config are kept. Codex agents you already have keep going without them.
- The lead puts 👀 on your message before it starts on longer work, and still replies after; it can also react to an earlier message it hasn't answered.
- The top bar shows Claude's plan usage and its sign-in note only when you use Claude's own login: you picked it in Setup, or the lead or an agent runs on it.

### Fixed

- Sending a bug report from a GitHub account managed by a company (Enterprise Managed User) now says the account can't post here and to copy the report and send it to the owner.
- A lead message queued while an agent handed over could be typed into the agent's first turn after the restart, so the agent's reply to the restart looked like the answer to the lead's job. It now waits for that turn to end.
- The lead's chat on a phone: the start page shows its message box without scrolling, lines with buttons (such as a scheduled message) show their whole text with the buttons below (on a desktop, a long one stays one line with its buttons beside it), and times follow your device's format everywhere.
- With an added Claude account as the default, the usage menu showed that account's numbers for the usual login too, and new agents did not move to the usual login when the default was full. The usual login is now always read from its own folder, and its numbers saved by an older version are dropped once.
- With an added Claude account as the default, starting an agent on a saved session in a space that uses the usual login said the session was not found. Got6 now looks in the usual login's own folder; on an added account it still looks in that account's.
- A Codex agent whose sub-agents run no longer looks finished. Codex 0.178.0 reports sub-agents as `subAgentActivity`, which Got6 did not read; it now shows each one and counts it as running until it completes, is interrupted or its own thread ends, or the process ends. One sub-agent counts once, and it keeps counting after the agent's turn if Codex says it still runs. (Tried signed in on Linux with a small model: one agent.)
- A Codex session opened from its reply shows its messages again. Codex 0.178.0 writes them in a new way, so only tool names were shown.
- A 👍 on the last reply you can see now works while Got6 hands the agent over to a fresh session, and after it. During a handover it waits and goes once to the new session, with the reply it answers. Got6's own handover messages no longer count as newer. A newer message from you or the agent, or a session replaced any other way, still refuses it.
- The double check mark (Read) now appears when the agent has really taken your message in, also in the middle of its work (Claude) or when your message's turn starts (Codex, Kimi and Grok); Antigravity can't tell, so nothing changes there.
- Leaving Setup with "Not now" no longer sometimes loses which agents you picked.
- A Codex agent in Auto or Edits no longer makes Codex save the repo as trusted in your own Codex config. A repo's own `.codex` settings and hooks load only if you trusted it in Codex yourself. Repos saved by earlier agents stay in your config: look for `[projects…]` in `~/.codex/config.toml` and remove the ones you did not choose.

## v0.9.2

### Changed

- The lead's chat no longer shows a line when its notebook was cut at a restart. Agents are asked for a shorter notebook, so it should be cut less often.

### Fixed

- On Windows, Setup's "Your projects" now finds your herdr workspaces. It used to skip every folder with a drive path, such as `C:\Work\app`. The same folder written with another case or slash shows as one row and is matched to the space it already has.
- On a phone, the progress ring in the top bar is smaller, and the ring, search, graph and avatar are evenly spaced on one line.
- iPhone home screen app: Got6 now gives iOS a solid colour for the status bar, which may stop the top bar from looking blurred. The blur comes from iOS; Apple lists it as fixed in iOS 27.3.
- In Settings, "Back to chat", the title, Search and Ctrl K sit on one line.

## v0.9.1

### New

- A full path to a png, jpg, webp or gif in a lead or agent reply shows as a small picture under it that opens large. It works only for files in the folders HTML previews allow, never dotfiles or dot folders, and never svg. Anywhere else the path stays plain text. It works on paired devices with Full access too.

### Changed

- On a phone, the Progress strip above the lead's chat is now a small ring in the top bar. One space shows its percentage and opens its Progress tab; several show how many, with the ring at their average, and open Spaces.
- When the lead restarts from its notebook and all went well, its chat shows nothing: no line, and no "I've caught up" message. It writes only when something changed, something needs you, or you asked something it hasn't answered. A line shows if the handover failed or the notebook was cut. Its notebook is in the menu on its avatar.

### Fixed

- HTML and Markdown previews give the same answer for a path outside the allowed folders whether or not the file exists.
- A notebook that was too long lost its last sections (current state, preferences, links). Agents are now told the limit, and a notebook that is still too long keeps those sections and shortens the others, with a mark where text was cut.

## v0.9.0

### New

- Use Got6 from a phone or another computer (beta, off by default). Turn it on in Settings > Devices, pair with a QR code and give the device Lead only or Full access. It works on your home network, or from anywhere over Tailscale HTTPS. A Full access device can run commands on your PC, as you, so only give it to a device you own and keep locked.
- Some things stay on the PC only, even with Full access: approving or checking folders, searching for your projects, account sign-in and login folders, installing agent CLIs from Setup, and pairing devices.
- A Full access phone gets the whole app in a phone layout, with a one-line message box that grows as you type and your projects in a drawer.
- Use the PC and several Full access devices at once: each updates live and shows when you are typing on another one. Talk runs on one device at a time, and you can move it.
- Setup is one page. Tools shows a card only for what needs you, and "Your projects" is open from the start.
- Setup can install a missing Claude Code, Codex or Antigravity CLI: one click per tool, with the command shown. It never uses sudo and never installs over a tool that is already there. If Got6 can't run the install, it shows the command to copy or a link.
- "Your projects" also finds your projects in Stably's Orca, on Linux and macOS. Orca must be running, with its command registered in its settings. Windows and AUR installs are not supported. Importing alone never approves a folder outside Got6's; resuming a session there does.
- Settings > About shows the Got6 version, licences and logo credits.
- The lead's status shows each space's repo, where it is on disk, which spaces share it and whether it is untrusted. A repo on disk with no record is shown too, but never trusted.
- Each lead message shows small chips for the spaces it was about; click one to open the space.
- Reply on a lead message tells the lead which message you are answering.
- The Usage tab shows which Claude account each agent and the lead run on, and warns when it is not the one set for the space.
- Setup's "Your projects": a row with a Claude session has a "Resume it" box in its details, on by default. With it on, making the space uses your own folder, where it is (that approves the folder; each agent still works in its own worktree), and resumes that session once. With it off, a GitHub repo is cloned into Got6's folder instead. A failed resume keeps the space and says why. "Add a folder…" takes a git folder you type; other folders are refused. Resume is for Claude only, and the start route refuses it in a space that is not on an outside folder.
- Setup's "Your projects" now also reads herdr workspaces, tmux sessions and git repos in folders like ~/Work, next to Claude and Codex history. Worktrees and clones of one repo are one row, each row has an editable space name in its details, and up to five projects from the last 14 days show first. "Let the lead import from herdr" hands the herdr workspaces to the lead.
- The start route takes `resume: { sessionId }` to start an agent on an existing Claude session, only in a space on an outside folder (Setup uses it). Got6 checks the id is well-formed, that no agent already holds it and that it is in the agent's account folder, and refuses otherwise. Other agents refuse with `no_resume_support`.
- A space can be made on a git folder outside Got6's folder once you approve it. Its agents each work in their own worktree inside that repo, never in your checkout, and the space starts with the repo's own settings off. Folders that are not git, your home folder and Got6's own folders are refused.

### Changed

- The HTML preview opens any .html page in a space or agent folder, not only `.superpowers/design` pages. A page loads files from its own folder and below, never from parent folders and never dotfiles such as `.env` or `.git`.
- A space's settings moved from About to a new Settings tab, grouped as Agents, Repo, and Limits and lead. About now shows only the topic.
- Spaces on a repo that is already in Got6's folder share that clone, with no new clone card. A clone card can name the space it is for.
- When the lead restarts from its notes, its chat shows one line, "Lead restarted from its notes at HH:MM", instead of the handover messages.
- A 👍 on a lead message shows as a chip on that message, not as your own message. If the message asked more than one question, the lead is told the 👍 may be unclear.
- A 👍 on a lead message tells the lead which message it answers.
- "Where we stand?" sits at the right end of the lead box's formatting row; a narrow box shows only its icon.
- The Live background is on by default and runs at about 24 frames a second. Your choice is now saved in Got6's settings, not per browser; an earlier choice is kept.
- The Lead home's Projects panel has no box: it fades in from the right edge and shows each space's emoji or letters, name and a status dot. It folds to a slim rail, which is remembered.

### Fixed

- The Live graph is a list on phones, where the graph was too small to read: spaces that need you first, each agent with its status. Tap an agent for its details in a sheet, or a space to open it; Back closes the sheet, then the list. The graph button keeps its icon when pressed. Tablets and desktops keep the graph.
- Setup no longer reopens after every restart when it opened by itself to show something new. Closing it any way ("Not now", Esc, a click outside) now skips what was new.
- If you left Setup with "Not now" and later finish only what an update added, you still get the small note when a tool Got6 needs is missing.
- On a phone, Spaces is a list first, then one space with a single row on top: back, its name, and "..." for its tabs and actions. Back, the back swipe and reload keep to these levels.
- On a phone, a code block's copy button has its own place at the right, so it no longer covers the code or sticks out of the box.
- On touch screens a message has a small "..." button with its actions in a sheet, instead of the hover toolbar over the chat.
- Two clone cards for the same repo each count as their own approval.
- A space can use the usual login even when another account is the default.
- Setup, the Settings check and the Default login's usage, commands, skills and recent projects read the default account's Claude folder, else `CLAUDE_CONFIG_DIR`, else `~/.claude`.
- A lead reply that is only "(quiet)" is never shown.
- The lead can write its own notes folder without being blocked by auto mode.
- Building from source keeps the `got6` command executable.

## v0.8.0

### New

- Settings > Accounts: a "Make default" button on each account, and a Default badge on the current one. New agents and the lead's next session start on the default account when neither the agent nor its space picks one; running agents keep theirs. The old "Default" row is now "Usual login".
- The lead can set a space's account when it creates or edits a space, by name or by place in the list. Its status lists your accounts with the default marked, and each space's own account.
- Setup has a new "Your projects" step: it lists the folders you worked in with Claude Code or Codex in the last 90 days and makes the ones you tick into spaces. GitHub repos are cloned into Got6's folder, or an existing clone is reused. Got6 reads only folder names, git remotes and dates, never your chats. If you finished setup before, it opens once with only this step.
- A space's Progress tab shows each running job's steps as a checklist: a tick when done, a spinner on the current step and an open circle for the rest, with "Show N more" past six rows.

### Changed

- Agents are asked to report concrete steps, not generic ones like "Implement changes".
- The top bar shows an added account's own name instead of initials, cut at 12 characters.

### Fixed

- Renaming a space no longer drops the account it was set to use.
- Windows: Claude Code installed with npm now starts. Got6 used to fail with "could not run (ENOENT)" because it can't start a `claude.cmd` without a shell; it now runs the program the shim points to.
- The Lead page's idle view no longer hides a waiting permission: it opens the chat at the oldest waiting ask, with Allow / Deny.
- Setup's claude check passes only when Got6 can start claude, and a failed start says what is missing (the folder or claude) and how to install it.

## v0.7.0

### New

- The lead can react to your message instead of answering it: a 👍 (got it), 👀 (on it) or ✅ (done) shows as a small pill under your bubble. When the reaction says it all, the lead sends no "Got it" message. It never reacts to Talk messages, which get a spoken answer.
- A lead that was already running before reactions existed now learns about them too: the reminder it gets after Got6 restarts says when to react. The role text also asks for a reaction, not a one-line reply, when you settle a choice in chat, and says style notes against emojis don't rule reactions out.

- Talk mode (beta), off by default: turn it on in Settings > Voice (voice input must be on too). A Talk button on the Lead page listens; when you pause, it sends what you said to the lead and reads the answer aloud with your chosen voice, then listens again. English only. Tap Talk or press Esc to stop; words not sent yet stay in the message box.
- Talk messages are normal lead messages: stored, searchable, shown as text with a small "Talk" mark. They ask the lead for a short spoken answer (1-3 sentences, no lists, code or links).
- Talk reads only the answer to what you just said, even when the lead was still busy with an earlier message. On a new Lead page with no messages yet, you can start the first conversation by talking.
- With a Claude lead, Talk starts speaking the first sentence while the lead is still writing. This starts with the lead's next run (after it rests, or when Got6 restarts). Other leads are read when their answer is done.
- Settings > Voice shows how fast your last 10 talk turns were, from the end of your speech to the first sound (median and p90). Kept in your browser only.
- Settings > Accounts (beta): a Sign in button per account opens a terminal on this computer (PowerShell on Windows, Terminal on macOS, your terminal on Linux) with the account's folder set, running the agent's own login. Got6 never sees the login. When no terminal can be opened, the line to copy shows instead.
- Settings > Accounts: Sign in now signs in through the browser. Got6 runs Claude Code's own `claude auth login` in the background for that account, and the page shows "Waiting for you in the browser…" with a link to open the sign-in page again. Got6 never types into it and keeps none of its output. If it fails or takes over 5 minutes, use "Sign in in a terminal".
- Settings > Accounts shows who is signed in to each account, the default one too: "Signed in as you@example.com · Pro" or "Not signed in", from `claude auth status`. Only the email, plan and expiry are kept, in memory. Two accounts on the same email get a note that they are the same login.
- Settings > Accounts: "Add an existing login folder" lists `~/.claude-*` folders in your home folder (found by name; nothing inside is opened), with a name filled in from the folder name.
- On macOS, Claude Code may keep a login in the Keychain, where Got6 cannot read plan usage. Such an account shows "Usage not available on this Mac yet" instead of signed out.
- Settings > Accounts: "Add an existing login folder" adds a login you already keep in its own folder (for example `~/.claude-work`, used with its own `CLAUDE_CONFIG_DIR`). Give a name and the full path. Its plan usage shows like other accounts', and it takes part in fallback. Got6 reads only its login file, read-only, for that; it never writes, refreshes or deletes anything in the folder, and removing the account only forgets it.

### Changed

- The lead's character mode starts as Straight shooter (blunt, no padding). If you never picked a mode, your lead switches to it; a mode you picked, Default included, stays.
- The Lead and Spaces switch in the top bar drops its icons; a small soft dot marks the current tab. The phone bottom bar keeps its icons.
- A lighter top bar: no line under it, the Lead and Spaces tabs are a pill switch, search sits in the middle, and a usage ring shows its reset time only when that limit is close (hover a ring for the figures).
- The top bar no longer repeats the Got6 logo under the window title. On Spaces, the button that shows or hides the spaces list now sits at its left edge, above the list.
- Chats have a softer look: messages sit in rounded glass bubbles on both sides, asks glow warm instead of carrying a hard bar, notes are quiet centred lines, and the message box floats. With reduced transparency turned on, bubbles are solid.
- The lead stays quiet while its agents work. It asks what it needs at the start of a job, says in one line what it is assuming, and then writes only when something needs you or the job is done, with any assumptions in a short line each. Turns where it had nothing for you show on the Activity page as "Kept quiet"; click one to see what it heard.
- The Live graph is a calm constellation: agents are dots with a name and one status line, joined to the lead by fading hairlines, and each space is a soft mist of its colour. The faint graph behind the Lead chat shows a little more.
- Trimmed lead (Settings, on by default): the lead starts without your skills, commands and project settings, so each turn costs less. A new setting, "Lead uses my connectors" (on by default), keeps your claude.ai connectors and MCP servers for it and its helpers; turn it off and the lead hands connector work to agents.
- Agents in repos you haven't trusted now get your own claude.ai connectors and MCP servers. The repo's own hooks, settings and `.mcp.json` still stay out. Agents in Ask mode still ask before each connector action.
- The sign-in line in Settings > Accounts is written for your computer's shell: `$env:CLAUDE_CONFIG_DIR="..."; claude` in PowerShell on Windows, `CLAUDE_CONFIG_DIR="..." claude` elsewhere. It has a copy button.

### Fixed

- Gallery and custom themes now get their own light or dark colours everywhere; before, some colours followed your computer's light or dark setting instead.
- A 👍 on the lead's last message works even after the lead quietly handled an agent's report.
- Connectors that were still connecting when a Claude Code agent started now show as connected once they finish: Got6 asks the agent again after 15 seconds, up to 3 times. If Got6 was started with ENABLE_CLAUDEAI_MCP_SERVERS turned off, the lead is told why its agents have no claude.ai connectors.
- Settings > Accounts: the accounts sit in one card under the Multiple accounts switch, and the add-account field has its own line below the list instead of floating beside it.

## v0.6.0

### New

- Each lead reply has a Read aloud button. It reads that reply with the voice chosen in Settings > Voice; Stop or Esc ends the speech only, and the lead keeps working. Nothing loads or plays until you click it. Reading replies by itself comes later, with Talk mode.
- By default the voice is one of your computer's own voices, so the text stays on your computer. Online browser voices (Google's in Chrome, Microsoft's in Edge) are offered only after you turn on "Allow online voices", which says they send the text to Google or Microsoft.
- A more natural voice, Kokoro, is offered when your browser has WebGPU: one download (about 164 MB, or 327 MB on GPUs without half-precision), English only, two voices. Got6 checks its speed after loading; if it can't keep up with speech on your computer, the computer's voice reads instead and Settings says why. "Use Kokoro anyway" keeps Kokoro on that browser all the same (it may pause between sentences); "Check again" or switching voices undoes it.
- Tool words such as git, npm, pnpm, PR, CI, repo, Claude Code, Codex and Kubernetes are pronounced as people say them.

### Changed

- Settings' "Voice input" section is now "Voice", with reading aloud next to voice input.
- The package is about 1.6 MB larger to download (about 6 MB unpacked): it now includes the English pronunciation dictionaries for the Kokoro voice (misaki, Apache-2.0) and the code that runs it.
- The "Latest" update channel is now called Preview. On an npm install it gets preview builds of the next release (`npm i -g @got6/cli@preview`); Stable gets only releases. Before, both channels followed the newest npm version.
- An npm update installs the exact version it found, and never an older one than is running.
- The space panel's "What agents are told" is now "What Got6 adds for agents", and says agents also read the repo's own instruction files and their settings.
- The lead hands over to a fresh session once its context reaches your Handover mark of the Handover threshold (120k tokens by default), instead of at 85% of its window. On a large window this used to be over 800k tokens, re-read on every wake.
- The lead's context meter no longer shows a guessed compaction mark.
- The lead can pick a model and effort level when it starts an agent (`start_agent`), for example a cheaper model for small work. Without one the agent starts on its usual default, as before.
- Removed the "Lead relay model" setting. It only took effect when the lead's run started after a pause, then kept the cheaper model for your own messages too, and each switch lost the lead's prompt cache.

### Fixed

- Setup says "not installed" for a `codex` mise shim whose tool is not installed, instead of "not signed in". It asks `mise which` and never runs the shim.

## v0.5.6

### Changed

- New per-space "Workflow pack" switch (space panel). On, agents are also told the sub-agent model rules (haiku, sonnet, opus, at most 3) and to add screenshots for UI changes, and the PR card checks for them. Off, they get only Got6's base rules and no screenshot check; a repo's own CI check still counts. Applies when an agent next starts or resumes.
- Existing spaces whose folder has a `.superpowers` folder start with the pack on; others start off. A new space starts on when its folder has `.superpowers/sdd` or `.superpowers/design/reports`.
- The space panel shows what agents are told, per agent kind. Only Claude agents get it today; Codex, Kimi, Grok and Antigravity are shown as not delivered.
- The lead is no longer given the agents' guidance.

### Fixed

- When Got6 stops, every `!command` run is ended even if ending one of them fails.

## v0.5.5

### Fixed

- Compaction help reaches the agent again: the session gate refused the compact hook (403), so before a compaction the agent never got Got6's instructions and decisions, and after it never got the notebook pointer.

## v0.5.4

### New

- The lead can write notes and docs with a new `write_note` tool: `.md` and `.txt` files under `notes/` or `docs/` in a plain space folder (the Lead desk by default). Got6 checks each write (no paths or links out, no hidden or instruction files, no repos, text only, size caps) and logs it on Done. Its own file-writing tools stay off, so it no longer writes files through shell commands. Follows the "Let the lead write its own notes" switch.
- `got6 status --json` prints the version, whether Got6 is running and on which port, the data folder and old setup entries. The lead is told to use it instead of looking at Got6's process or port.
- The Tokens list shows each agent's cache hit rate ("cache 92%") for engines that report cached input.

### Changed

- Fewer tokens: the lead's wake note carries each reply's digest, so it no longer needs read_reply to see it.
- Sub-agents use a 5 minute prompt cache; the conversation keeps your Cache TTL setting.
- Agents update their step list only when a step is done; Progress shows the next open step as in progress.
- After a handover the fresh session gets each decision once, not twice.

## v0.5.3

### New

- An npm install updates itself: Update in the app (or Auto update) runs `npm i -g @got6/cli@latest` once no agent is working, then restarts. `got6 update` does the same with Got6 stopped. It only touches a Got6 in npm's own global folder, and a failure leaves the old version.

## v0.5.2

### New

- Setup asks how your lead works: Ask first or Auto. Before, the lead always started in Ask and the switch was only in Settings.
- `got6 --version` (or `-v`) prints the version, and `got6 status` starts with it.
- Website: https://got6.dev.

### Fixed

- Markdown preview: nested and ordered sub-lists show as lists, headings have clear sizes, and long lines and code wrap instead of scrolling sideways.
- Code never draws `--` as a dash.
- A Decision card pick that needs a second OK, such as deleting a space, now outlines the picked option and shows the question in a marked box with Yes focused.

## v0.5.1

### New

- Install with npm: `npm i -g @got6/cli`. An npm install checks npm for updates and says to run `npm i -g @got6/cli@latest`.

### Changed

- The build keeps one copy of the voice runtime instead of two, which halves the download.

## 0.5.0

First public release.

- A local, chat-style desk for managing coding agents: Claude Code, Codex, Antigravity, Kimi and Grok.
- Spaces, a lead desk with decisions, a decisions log, and "Where we stand".
- Managed workspace in `~/Got6`: one shared clone per repo, a worktree per agent.
- Permission cards, plan and spending limits, notes and handovers across compaction.
- Extensions (beta), with a code-health example.
- Terminal command `got6`.
