# The lead stays free to answer

Status: design, not built. Mockup: `docs/design/lead-stays-free-mockup.html`, shot `docs/design/lead-stays-free-390.png`.

## The problem

The owner writes to the lead while it works. Got6 already passes that line in mid-turn (Claude's stream-json input),
but the lead reads it only after its current step. One shell call that loops over 25 PRs is one step of several minutes,
so the owner waits. And even between steps, nothing makes the lead answer before it finishes its own plan.

So two things must be true, in code: every lead step is short, and a waiting owner gets an answer soon.

## What we build (two parts)

**1. Shell guard, lead only.** Before the lead runs a shell command in the foreground, Got6 checks it. Chores are
refused with one line that says what to do instead:

> Got6: the lead keeps its shell free. Run this with run_in_background, or hand it to a helper with start_agent.

- Chores: what `heavySegment` already finds (tests, builds, typecheck, installs); `gh` writes (`pr create/edit/merge/
  close/comment/review`, `issue create/edit/close`, `label`, `release`, `workflow run`, `run watch/rerun`); loops
  (`for`, `while`, `xargs`, `parallel`) around `gh` or `git push`; `sleep` over 5 s.
- Still allowed: reads (`gh pr view/list`, `git status/log/diff`, `cat`, `rg`), and any chore with `run_in_background`.
- A pure helper `src/server/lead/leadChore.ts` decides, with tests. It is engine-neutral: it gets the command text and
  a "background" flag.
- Delivery reuses the queue hook (`src/hook/queue-hook.mjs`, PreToolUse on Bash/PowerShell, which already sends pane
  and command and can deny). The lead's run always gets it; the queue's own "wait for a slot" part still follows its
  Settings switch. The hook also sends `run_in_background`. Other engines get the same rule once they have a hook.
- A Settings switch under the lead, "Lead keeps chores off its shell", on by default.

This also covers idea 3: a build or test the lead starts can only run in the background (or in a helper).

**2. Busy guard.** Got6 knows when the lead's turn runs and when an owner message came in. If an owner message waits
45 s with no lead reply since, Got6 sends the lead one system line mid-turn (the same path as the step-list nudge):

> Got6: the owner has waited 45 s. After this step, hand the rest to a helper (start_agent) and answer the owner.

Once per owner message. Engine-neutral: lives next to `stepNudge.ts`, only for kinds with `takesMidTurn`. With part 1,
"after this step" is at most a few seconds away.

## What the owner sees on the phone

While the lead works and an owner message waits, a strip sits above the composer:
**Lead is busy · gh pr edit 212 --add-label … · 0:38**. It shows the step the lead is on, from the tool calls Got6 already
reads. At 45 s it changes to **Got6 asked the lead to hand this off and answer**. When the lead replies, the strip goes.
A refused chore shows in the lead's step log as one muted line ("Kept off the lead's shell: gh pr edit …").

## Left out on purpose

- A tool-call count limit: time is what the owner feels; 45 s covers both.
- Killing a running command: unsafe halfway through a loop; part 1 stops it from starting in the foreground.
- Claude's `BASH_MAX_TIMEOUT_MS` for the lead: a possible later backstop, Claude-only, needs a check of what Claude
  does at the limit.

## Questions for the owner

- 45 s right, or shorter (30 s)?
- Chore list above right? Anything the lead must still run itself in the foreground?
