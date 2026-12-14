# Security note: owner sign-in

## Threat model

1. Agents run as the owner's OS user, so they can read `server.json`, the data folder and most of the owner's files; anything stored there is theirs.
2. Owner auth is the session cookie (HttpOnly, SameSite=Strict, this server's page only). The session key lives only in Got6's memory: never printed, stored, logged or put in a URL.
3. Sign-in is a one-time key (works once, 60 s, at most 8 pending), handed only to the process that started Got6 (its stdout) or, for `got6 open`, opened in the browser (one tab per 3 s). A `got6 open` key is never printed: agents can read Got6's console. Newer keys never push out the startup key. Every request and use is logged on Got6's console.
4. The hook token (in `server.json`) and each run's MCP token only reach their own routes. Neither returns a key or a cookie, and Allow / Deny takes only an owner session: the page's, or a Full access device's (never those tokens, never the lead's in-process calls). Run tokens are never on disk: the engine-runs config file holds only a `${GOT6_MCP_TOKEN}` reference, and the token is in memory and the run's own environment. Residual: that agent's own commands inherit the variable (Codex excludes it), so it can read its own run's token, which cannot approve anything and dies with the run. Other Got6 secrets are never inherited.
5. Paired devices (opt-in phone listener, private address only) sign in with their own cookie, kept only as a SHA-256 hash. A Lead-only device reaches a short allow-list: the lead's chat, jobs and cards (4 h idle, 7 days at most). A Full access device's cookie is an owner session for the whole app (7 days idle, 30 days at most), except: the hook and run-token routes and `got6 open`'s route, pairing a new device, changing a device's access, the phone access setting, and removing entries from the Claude Code settings. Those stay on the desktop. A full device may list and remove devices, so a lost one can be removed from another. Host, Origin, the app header and the rate limit are checked on every device request; the desktop cookie and keys are never accepted there.
6. Not covered: a same-user process that works around the OS rather than Got6. It can read Got6's memory (Windows; Linux only with ptrace allowed), the browser's cookie store or a launched URL in the process list, read Got6's console (the terminal it runs in, `/proc/<pid>/fd` on Linux), drive the desktop UI, or edit Got6's own files. Only running agents as another OS user or in a sandbox closes that.

## Live updates stream

`GET /api/events` is the one `/api/` route that may come without the `x-standup` header, because a browser's EventSource cannot send custom headers. It still needs the session cookie and a local Host, and in place of the header it needs `Sec-Fetch-Site: same-origin`, which the browser sets and a page cannot forge; a request without it is refused. Another local port is `same-site`, so it is refused too. The stream is read-only and carries only a version number, never state.

On the phone listener the same waiver holds for a Full access device only: its device cookie, its own Host, and `Sec-Fetch-Site: same-origin`. A Lead-only device is refused and keeps polling its own route. Removing a device or lowering it to Lead only ends its open streams at once, in the same call.

## Presence and Talk

The server keeps, in memory only, which pages are in use: the device name, a random tab id the page makes, last use and the agent it types to. Other pages see only device names and agent ids they can already see. Only the desk's own signed-in calls and a Full access device's calls count; an unpaired phone call, a hook-token call or a Lead-only device never adds a page. Talk runs on one page at a time; another page gets 409 `talk_elsewhere` with the device name and may take it over. A removed or lowered device loses its pages and its hold on Talk.

## Per platform

- Windows: same-user processes can open each other's memory and read command lines, and named-pipe ACLs can't tell two processes of one user apart. Nothing stronger than the above is practical without a separate user.
- macOS: reading another process's memory needs root or a debug entitlement; command lines are visible with `ps`. Same limits otherwise.
- Linux: with Yama `ptrace_scope` 1 (the usual default), agents (Got6's descendants) can't attach to Got6; `/proc/<pid>/cmdline` and `/proc/<pid>/fd` of other processes are still readable.
