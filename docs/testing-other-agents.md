# Try Codex or Antigravity in Got6 (beta)

Both were built from their docs and have never run against the real CLI. One short run tells us what works. Takes about 10 minutes. You need Got6, git, and one of the two CLIs signed in.

## Setup

1. Install Got6's latest `main` (`got6 update`, with Got6 closed).
2. Install and sign in to the agent:
   - Codex: `npm install -g @openai/codex`, then `codex login`.
   - Antigravity: `irm https://antigravity.google/cli/install.ps1 | iex` (Windows), then run `agy` once to sign in.
3. Start Got6. The agent should appear as a kind in **New agent** (Codex or Antigravity).

## Steps

Use a throwaway space with a small repo.

1. **Start.** New agent, kind Codex or Antigravity, space permission mode **Ask**. Does it start? If not, copy the note it shows.
2. **Reply.** Send "Say hello and list the files in this folder." Does a reply come back?
3. **Resume.** Send a second message, "What did you just do?" Does it remember?
4. **Permission.**
   - Codex: ask it to create a file `hello.txt`. An Allow/Deny card should appear. Press Deny, then ask again and press Allow.
   - Antigravity: ask it to create `hello.txt`. In Ask mode it should refuse and Got6 should show a "refused" note.
5. **Worktree.** Check the agent's branch in the sidebar: it should be `worktree-<name>`, not your main checkout.
6. **Restart.** Close Got6, start it again, send another message to the same agent. Does it pick up where it left off?
7. **Codex only.** Do the usage bars at the top move after a message?

## What to send back

For each step: works / doesn't / looks odd, plus any note text Got6 showed. A screenshot of anything odd helps. Got6's activity log for the space is under "What it did" on a reply.
