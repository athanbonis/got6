# Invariants

What must always be true in Got6, and the tests that check it. Test names are quoted exactly; files are under `tests/`. "No test" means nothing checks it today; see Proposed tests at the end.

## 1. Only the owner answers a permission request

Allow / Deny takes only the owner's page session. The hook token, a run's MCP token, another page and the lead's in-process calls are refused, and the lead has no tool that approves. On a phone, Allow stays off until the end of the command has been on screen (`web/src/AskCall.tsx`); Deny never waits.

- `server/permissionRoutes.test.ts`: "answering needs the session: no cookie, a foreign page or the run's token are refused"; "Allow / Deny never takes the hook token or a run token, and refuses the lead's in-process calls"
- `server/leadTools.test.ts`: "the lead's tools, the space tools last; nothing that approves or merges"
- `web/phoneLayout.test.ts`: "Allow is off in both places until the whole command was on screen; Deny never waits"

## 2. A request nobody answers is a deny

A timeout, a stopped agent, a closed run and Got6 exiting all deny what waits. A late answer is refused.

- `server/permissions.test.ts`: "no answer in time is a deny, and a late answer is refused"; "a stopped agent's requests are denied quietly; other agents' stay"; "too many waiting for one agent: the next is denied at once"
- `server/permissionHost.test.ts`: "closing a channel denies what waits, removes the file and refuses the token"
- `server/processEngine.test.ts`: "when Got6 exits every running agent stops at once; waits are denied, sessions stay and a later message resumes"

## 3. The session key and the hook token never leave Got6

The long-lived session key is never printed, stored, logged or put in a URL (the dev-only demo, `pnpm dev:demo`, prints its own throwaway key). Neither it nor the hook token is in an agent's or a shell run's environment, in the activity log, or in a reply. The hook token never yields a sign-in key. Only the startup one-time link is printed (on the terminal that started Got6).

- `server/ownedProcess.test.ts`: "a run never inherits a variable holding Got6's session key or hook token"
- `server/shellCommand.test.ts`: "the environment keeps everything but values holding Got6's secrets"
- `server/activityRoutes.test.ts`: "a reply's log comes page by page; Got6's own tokens never show"
- `server/app.test.ts`: "the hook token never yields a sign-in key: the open request answers without one"
- `server/cli.test.ts`: "got6 open asks the server with the hook token and never gets a key back"
- `server/signIn.test.ts`: "a request opens the link in the browser and logs it without the key"
- `server/startOutput.test.ts`: "the start line's link holds only a one-time key, never the session key or the hook token"; "sign-in, already-running and supervisor lines never hold the session key or the hook token"; "no console call in the server passes the session key or the hook token"

## 4. The desktop listener takes only local, same-origin requests

A Host other than `127.0.0.1` / `localhost` is refused, even with a valid cookie. API calls need the session cookie and the app header; only `GET /api/events` may come without the header, and then only with `Sec-Fetch-Site: same-origin`. A state-changing request needs a matching Origin or `Sec-Fetch-Site: same-origin`; another local port or a same-site page is refused. (A GET with neither header is allowed, for first loads and reloads.)

- `server/app.test.ts`: "a non-local Host header is refused even with a valid cookie"; "a request from another local port is refused even with the right cookie"; "a state-changing request with neither Origin nor Sec-Fetch-Site is refused"; "api requests without the app header are refused"; `server/stateEvents.test.ts`: "the stream is refused without the cookie, on another Host, or from another site", "the header is waived for the stream only"; "localhost and 127.0.0.1 both work when Origin matches the Host used"; "encoded, cased and doubled api paths never skip the session check"; "the page and static files can never be framed"

## 5. The phone listener is opt-in, private and narrow

It binds only a private address on this machine, or 127.0.0.1 only in Tailscale Serve mode; never every address. It runs only while on and a device is paired, a code is open or a setup check ran in the last minute. It takes only its own Host (in Tailscale Serve mode the saved `.ts.net` name, alone or with `:443`, with Origin `https://<name>` and a Secure cookie; a request that came through Tailscale Funnel is refused), checks Origin and Fetch Metadata, refuses the desktop cookie and keys. A Lead-only device gets only its allowlist: the lead's chat and cards. A Full access device gets the whole app, route by route from a list: a new route is closed to devices until it is added. Hook and token routes, pairing, scope changes, the phone setting, account sign-in and login folders, and the Claude Code settings clean-up stay off it; hook and token routes never answer on this listener. Only the desktop pairs devices, changes their access, reads Tailscale or runs the setup check. Got6 never runs `tailscale serve`, an install or a firewall change; Setup shows the commands, and only reads `tailscale status --json`, `/etc/os-release` and `/etc/ufw/ufw.conf`. Pairing codes and device tokens never reach its log.

Actions that open something on the PC are never run for a device request, whatever its scope: 403 `host_only`. A device never gets an HTML preview from the app's origin or from loopback; only from a public preview origin the owner set. A Full access device gets a local picture from `/api/local-image` on the app's own origin, with the same checks as the PC (same folders as HTML previews, no dot names, links resolved, 10 MB at most); that is safe because the bytes are only png, jpg, webp or gif by content, never svg, sent `nosniff` and `no-store`. A Lead-only device is refused.

A Full access device may open `/api/events` like the desk; a Lead-only one may not. Removing a device or lowering it to Lead only ends its streams in the same call; turning phone access off ends them too, and a stream whose sign-in has run out ends at the next event or heartbeat. Devices can't use up the desk's streams, nor one device all the others'. Two pages sending to one agent at once each store their message once. A card answered twice is answered once; the other gets 409 `answered` with the device it was answered on.

An HTML or Markdown preview, or a local picture, answers the same for a path outside the allowed folders whether or not the file exists, on the PC and on devices, also when a link inside leads there. Only a file missing from an allowed folder is reported as missing.

- `server/hostOnly.test.ts`: "each PC-only route is refused on the device listener"; "each still works on the desk"; "a full device's state says it is not on the PC"; "PC-only routes are refused for a %s device and still work on the desk"; "the device page may frame the public preview origin only when one is set"
- `server/htmlPreview.test.ts`: "without a public preview origin: previews open on the PC only"; "with one: the link is on that origin, and the preview listener answers its Host"
- `server/localImage.test.ts`: "%s: a Full access device gets the picture with no preview origin set, under the same checks; a Lead-only one is refused"; "only the Full access route list holds it"; "needs the session"; "a path outside the folders is refused, and says the same whether or not the file exists"; "refuses dotfiles and dot folders, also below a design folder"; "refuses a symlinked file or folder that leads out"; "refuses svg, other extensions and names that are not an image"; "html or svg bytes named .png, and an empty file, are 415"; "refuses a file over 10 MB, with its size"
- `server/liveDevices.test.ts`: "a Full access device opens the event stream without the app header; a Lead-only one can't"; "lowering a device to Lead only ends its streams at once; removing one or all does too"; "the desk and a device send to one agent at once: each message stored once, in the order the agent got them"; "two answers to one card: one wins, the other is told where it was answered"; "a stream ends when the device's sign-in runs out"; "turning phone access off ends device streams"; `server/stateEvents.test.ts`: "one device can't use up the streams of the desk or of other devices"
- `server/phoneAccess.test.ts`: "public, wildcard, loopback and link-local addresses are refused; a missing one too"; "the listener itself never binds every address"; "the phone listener takes only its own Host: loopback names and rebinding names are refused"; "Origin, Fetch Metadata and the app header are checked on the phone listener"; "the desktop's session cookie and sign-in keys are refused on the phone listener"; "every route not on the phone allowlist is 403 on the phone listener, even signed in"; "a phone messages the lead and reads its chat, never another agent's"; "pairing codes and tokens never reach the log"; "every deny-list route is 403 for a Full access device, and hook routes never answer on the phone listener"; "a Full access device reaches the whole app and messages any agent; a Lead-only one does not"; "scope changes from the desktop only; a full device lists and removes devices"; "failed sign-ins from an address don't lock out a paired device on the same address"; "loopback only in Tailscale Serve mode: address mode refuses it, serve mode binds 127.0.0.1 alone"
- `server/phoneServe.test.ts`: "Host: the name alone or with :443; never the IP, loopback or another name"; "Origin must be the https name; the device cookie is Secure"; "a request from the public internet through Tailscale Funnel is refused"; "moving while on: a refused move keeps devices working; a real one closes the old address and its code"; "a code starts it on 127.0.0.1 with an https pairing link; it stops when nothing needs it"; "Tailscale detection is desktop-only and read-only"
- `server/deviceHost.test.ts`: "serve mode takes the name alone or with :443, over https, and binds loopback"
- `server/previewMissing.test.ts`: "an outside path gets one answer, whether or not the file exists"; "a link that leads outside gets one answer, also when it leads to nothing"; "a missing file in an allowed folder still says it is missing"; "a Full access device still gets no HTML preview, and a Lead-only one no preview or picture"
- `server/phoneTogether.test.ts`: the same rules over Tailscale HTTPS with live updates and PC-only actions on
- `server/deviceScope.test.ts`: "every /api/ route is sorted: Lead only, Full access or this computer only"; "a route on no list is closed to every device"; "account sign-in and login folders stay on this computer"; "looking for, checking and approving folders stay on this computer"

## 6. Agent runs and shell runs die when Got6 stops

SIGINT, SIGTERM, SIGHUP (SIGINT, SIGBREAK, SIGHUP on Windows) end in `process.exit`, whose handlers stop every agent run and every shell run, each with its whole process tree (`taskkill /T /F` on Windows, the process group elsewhere). One failing kill does not stop the rest.

- `server/processEngine.test.ts`: "when Got6 exits every running agent stops at once; waits are denied, sessions stay and a later message resumes"; "stopping on exit goes on when one process throws"
- `server/ownedProcess.test.ts`: "killNow ends a running child synchronously; after it exited it does nothing"
- `server/treeKill.test.ts`: "on Windows the tree is ended with taskkill /T /F and an argument array"; "elsewhere the process group gets SIGTERM; the pid alone only when that fails"; "runAll runs every step even when one throws"
- `server/supervisor.test.ts`: "Ctrl+C: no restart, waits for the child, and ends it only after the grace"
- `server/exitSignals.test.ts`: "SIGINT, SIGTERM and SIGHUP stop Got6; on Windows SIGINT, SIGBREAK and SIGHUP"; "each signal ends in exit, which stops every agent run and every shell run, past one that throws"; "main.ts wires the signals and runs engine stopAll, requests cancelAll and shell killAll on exit"
- `server/shellRuns.test.ts`: "killAll ends every run and carries on past one that throws"

## 7. An agent writes only inside its own worktree

A Claude Code agent's guard hook denies edits and writing commands in any main checkout (the space's extra repos too) and in other agents' worktrees; in the main checkout it may only read until it enters its own worktree. Codex and Antigravity start in a worktree Got6 made and never in the main checkout. `SPACE.md` is the owner's. Known limit: when Got6 cannot be reached the hook allows, except for an agent in a plain space folder.

- `server/writeGuard.test.ts`: "in the main checkout, edits are denied until the agent enters its worktree"; "only this agent's own worktree counts as entered: not the worktrees folder, not another agent's"; "main checkouts stay off limits after entering, the extra repos' included"; "commands: read-only ones run in the main checkout, the rest wait for the worktree"
- `server/folderGuard.test.ts`: "edits in a repo's main checkout or another agent's worktree are denied, naming the repo"; "writing commands that name a main checkout by path are denied, also in Git Bash form"; "a link in the space folder to a main checkout is followed before deciding"; "SPACE.md is the owner's: edits and writing commands that name it are denied"
- `hook/worktree-hooks.test.ts`: "guard: denies with Got6's reason, sending the path but never the content"; "guard: an agent in a plain space folder is denied writes in its repos when Got6 cannot answer"
- `server/codexWorktree.test.ts`: "when Got6 cannot make the worktree, Codex does not start in the main checkout"
- `server/antigravityWorktree.test.ts`: "when Got6 can't make the worktree, Antigravity does not start in the main checkout"

## 8. Typed text is never lost or duplicated

A failed send puts the text back in its box, in front of anything typed since; a send that worked leaves no draft to send again. Prompts held during an update or a wake are saved first and typed once, in order, with their pictures (Codex takes them as `localImage` inputs). On a device page, a sign-out or a scope change keeps unsent text for the tab: the pair page shows it to copy, and pairing again puts it back in its boxes.

- `web/drafts.test.ts`: "success after switching away leaves no draft, so coming back cannot send it twice"; "failure keeps text typed meanwhile and puts the sent text back in front of new text"; "a failed send reopens the box with its draft only when that box was remounted"
- `server/heldPrompts.test.ts`: "held prompts are saved before they count and typed once, in order"; "a refusal holds it again; any other failure never types it twice"; "held prompts survive a restart on disk; a broken file holds nothing"
- `server/heldPrompts.test.ts`: "a held prompt keeps its pictures through the file and types them with the text"; `server/codexImagesSend.test.ts`: "a held prompt keeps its pictures"
- `server/appUpdate.test.ts`: "held while waiting; after a failed update they are typed once and the error shows"
- `server/hibernateApp.test.ts`: "a wake that cannot start answers an error and stores nothing, so the composer keeps the text; the retry delivers it once"
- `server/leadQueue.test.ts`: "at most 10 held per agent; more is refused and nothing is lost"
- `web/talkLoop.test.ts` (Talk mode): "words that come after a stop go into the box once, never sent"; "stop from each phase: everything stops, and only what runs there is stopped"
- `web/talkPieces.test.ts`: "unsent talk words go after what is in the box, never in place of it"
- `web/useKeptBox.test.ts`: "a typed card answer is there again when the card or the whole app comes back"; "a sent text is gone from its box, and is not shown as unsent"
- `web/keptText.test.ts`: "unsent text lists each text once and leaves blank boxes out"

## 9. A send or change to an agent is decided once, fresh, under the shared guard

Anything that sends to an agent or changes one takes the shared guard, decides on a fresh snapshot, checks it is still the same agent (name and session), and never sends twice, even when the store fails after the engine took it.

- `server/app.test.ts`: "decisions are taken under the guard: a second rename or close while the first waits for its tick is busy"; "creating a space or an agent decides on a fresh snapshot inside the guard"; "ending checks the name the dialog showed: a changed agent is 409 changed and nothing closes"; "a 👍 decides on a fresh snapshot: a session changed since the last poll is agent_changed"; "a second 👍 is 409 already_reacted and sends nothing, also when both arrive at once"; "once the engine took the go-ahead, a failed store answers accepted and cannot lead to a second send"
- Starting an agent on an existing session (`resume`) follows the same rule: the id is checked on the fresh snapshot under the guard, a session another agent holds is `409 session_in_use` (two runs would both write it), and a kind without a resume hook is `422 no_resume_support`. `claude --resume` finds an id in any project folder of the account's config folder (claude 2.1.347), so only that folder is read, nothing is copied.
- `server/app.test.ts`: "start with resume: the id goes to the engine once, under the guard"; "start with resume: no support is 422, a bad id 400, an id another agent holds 409, a missing id 422; nothing starts"
- `server/leadSend.test.ts`: "send_task sends once, under the guard, marked as from the lead, with a line in the desk"; "paused or replaced between the call and the guard, nothing is sent"
- `server/heldPrompts.test.ts`: "a guard held elsewhere waits for a later tick"

## 10. The lead leaves the owner's agents alone

The lead never changes an agent the owner marked mine, and never sends a task to one, to a busy agent or to itself.

- `server/app.test.ts`: "the lead's calls never change an agent marked mine; the owner's still do"
- `server/leadSend.test.ts`: "send_task never goes to the desk, the lead itself, a mine agent or a busy one"

## 11. The Claude Code settings file is only cleaned, never added to

Only `got6 setup`, `got6 uninstall` and the Setup page's confirmed "Yes, remove" change it, and they only remove entries older versions added, with a backup. Start and status only read it. Per-run hooks go in on the command line (`--settings`), never into the file. Reading is limited to the code named in `CLAUDE.md`. The one other file Got6 merges into is the Lead desk folder's own `.claude/settings.json` (the notes permission, `engine/claude/claudeLeadFolder.ts`): the desk's project settings, not the user's.

- `server/cli.test.ts`: "start only says when old entries are there, and never changes the settings"; "setup lists the old entries and removes nothing without a yes"; "setup never asks when there is nothing to remove, and never adds anything"; "status shows the server, any old entries and the data directory without changing anything"
- `server/setupRoutes.test.ts`: "old entries are listed, and removed only on an explicit confirm, through the same code as got6 setup"
- `server/installHook.test.ts`: "removal takes out exactly the old entries, puts the status line back and keeps the user's own"; "nothing to remove writes nothing, and a missing file stays missing"; "worktreeHookSettings: the guard and enter entries, as settings for one run, with an absolute Node path"
- `server/settingsBoundary.test.ts`: "only the allowed modules name the Claude Code settings path"; "claudeSettingsRead.ts imports no file-writing function"

## 12. The lead's write_note writes only notes

`write_note` writes only `.md` or `.txt` files under `notes/` or `docs/` of a plain space folder (or the lead's desk): no git checkout, no hidden or instruction files, no links out, size caps, and only while the setting is on.

- `server/leadNotes.test.ts`: "paths: only notes/ or docs/, .md or .txt, plain names"; "instruction files, hidden files and git checkouts are refused"; "a docs folder linked out of the space, or back to its top, is refused"; "a file link out of the space is refused"; "big or non-text files and folders are refused"; "the lead's write goes to a plain space's folder, is logged, and obeys the switch"

## 13. An npm self-update runs only on a plain npm global install

Got6 runs `npm install --global` only when it sits in npm's own global package folder. Under nvm, Volta, pnpm, or when npm will not say its prefix, it changes nothing and says the command to run by hand. From the terminal it refuses while Got6 runs.

- `server/npmUpdate.test.ts`: "a Got6 outside npm's global folder (nvm, Volta, pnpm) is left alone"; "a missing folder or an npm that won't say its prefix changes nothing"; "from the terminal it refuses while Got6 is running"
- `server/update.test.ts`: "an install that is neither a checkout nor npm is not updated here and runs nothing"

## 14. A failed update keeps the old version

A failed pull stops before install; a failed build puts the kept `dist/` back; Got6 does not restart and lets held prompts go. For npm installs Got6 does not restart on failure; the package folder itself is left to npm.

- `server/selfUpdate.test.ts`: "a failed update stays on the old version, shows the error and lets held prompts go"
- `server/update.test.ts`: "a failed build puts the kept build back; a good one drops the copy"; "a failed pull stops before install"; "refuses before pulling when Got6 is running or the tree is dirty"
- `server/distBackup.test.ts`: "a failed build gets the old dist back; a good one drops the copy"
- `server/npmUpdate.test.ts`: "a failed install ends on npm's own reason, with the by-hand command only in the terminal"

## 15. Voice audio and text stay on the computer

Voice input and reading replies aloud run in the page, on files Got6 serves itself: the speech models it downloaded and checked (exact manifest entries only), the misaki dictionaries shipped in the package, and the runtime under `/ort/`. Audio is never sent anywhere. Reply text leaves the computer only if the owner turns on "Allow online voices" and picks one of the browser's online voices (Google's, Microsoft's); that switch is off by default. With voice input off and the browser voice chosen (the defaults), the page policy runs no wasm; until a Read aloud button is clicked no speech worker starts, nothing is downloaded and nothing plays. Talk mode (beta) is off by default: then there is no Talk button, nothing listens, no talk note is sent and the lead's runs start as before. Talk turn times stay in the browser.

- `server/pageCsp.test.ts`: "voice off (the default): the page loads only its own files and runs no wasm"; "voice on: the model may come from Hugging Face only, and nothing else opens up"
- `server/voiceModels.test.ts`: "every model pins a 40-char revision and checksums, with safe plain paths"; "a Kokoro download needs the Kokoro voice chosen, not voice input"
- `web/speakReplies.test.ts`: "by default reading aloud uses the browser voice and the page policy is unchanged; only Kokoro loosens it"
- `web/playButton.test.ts`: "the Read aloud button is always there, and nothing starts until it is clicked"; "clicking play reads with the chosen voice (browser by default), and Esc stops it"
- `web/speechChoice.test.ts`: "online voices are hidden unless allowed, and say where the text goes"; "pickBrowserVoice: the owner's pick, else a local voice in the language, never online unless allowed"
- `shared/voiceWords.test.ts`: "the shipped dictionaries are the pinned, compacted misaki files"
- `web/talkButton.test.ts`: "Talk off (the default): no button, no mic, no request, no worker, no audio; the page policy is unchanged"
- `server/talkMode.test.ts`: "Talk off (the default): a talk message is a plain message, and there is nothing to poll"
- `server/fakeClaude.test.ts`: "Talk off, or not the lead: no partial messages are asked for and there is never a draft"

## 16. Talk mode changes what the lead is told only by its note

A talk message is stored with the owner's words; only the wire carries the talk note. Streaming the lead's text as it is written (Claude: `--include-partial-messages`) is output only: the stored reply, its usage and the "What it did" log are the same as without it.

- `server/talkMode.test.ts`: "Talk on: the note goes on the wire only, the stored message keeps the owner's words and is marked talk"
- `server/claudeHeadless.test.ts`: "Talk: partial messages add drafts only; the recorded turn's events, steps and reply stay as they were"
- `server/headless.test.ts`: "Talk: a draft grows within a message, starts over with the next, and goes on send, turn end and exit; it says nothing"
- `server/fakeClaude.test.ts`: "Talk on: the lead's run streams its reply as it writes it, and the reply is still stored once, whole"

Talk reads aloud only the answer to the talk message just sent: when the lead was busy with an earlier message, or folded the message into a running turn, it never reads another message's draft or reply. When it cannot tell, it reads nothing.

- `server/headless.test.ts`: "Talk, counted: a send while the lead is busy is answered by a later turn; the busy turn's draft and reply are never its"; "Talk, counted: a send folded into the running turn never gets a later message's reply; quiet after the turn settles the count"; "Talk, by id: each message gets the reply of the turn that answered it, folded or queued; never another's"
- `server/talkMode.test.ts`: "the talk poll: a busy lead's earlier answer is never read; only the turn that answers the talk message"
- `server/fakeClaude.test.ts`: "Talk on, lead busy: a message sent mid-turn waits for its own turn; the earlier turn's draft and reply are never its"
- `server/fakeClaude.test.ts`: "Talk, lead folds a message into its running turn: by message id, that message gets that turn's answer and the next message its own"; "Talk, lead folds a message into its running turn, counted (no ids): it says nothing for it, never a later reply, and the count heals"

## 17. Account sign-in stays the owner's

Settings > Accounts' "Sign in" runs only the agent's own login command (`claude auth login`) in the background with the account's env: no window, input closed. Got6 never writes to it, never logs or keeps its output, and never stores the sign-in link: it reads the output only for an https link on the agent's own hosts (claude.ai, anthropic.com) and hands that once to the page. Exit 0 is signed in; anything else, or 5 minutes, is a failure (the process tree is stopped), and the terminal stays as the fallback. One login per account; removing the account stops it. "Sign in in a terminal" opens a terminal on this computer running the agent's own command with the account's env; Got6 never sees that login. "Who is signed in" runs only the agent's read-only status command (`claude auth status --json`) and keeps, in memory only, loggedIn, email, plan and expiry (never the org or the raw output). Found login folders are found by the home folder's entry names only; nothing inside them is opened. Setup's checks show the same for the default account's folder, and the GitHub name from `gh config get -h github.com user`, which prints only that. Only the owner's desktop page can ask (not the lead, not a phone; Setup's checks answer them without the account and never ask for it), the folder comes only from Got6's account records or, for a found folder, from the home folder's list by name, and the env goes in the child's environment, never into a command line (macOS terminal: a one-time script, single-quoted). The terminal window is the owner's and is not stopped with Got6. A login folder added by path: Got6 reads only its login file, read-only, for plan usage; never writes or deletes there (a token is never refreshed or saved back); removing it only forgets it. The lead may set only a space's home account (`create_space` and `set_space_about`, through the owner's route); the default and every other account change stay the owner's.

- `server/accountRoutes.test.ts`: "the default is set by the owner only, to a live account or back to the usual login"; "the lead may set a space's account, and nothing else about accounts"; "the list carries this computer's sign-in line; Sign in opens a window with the folder from the records only"; "Sign in is refused for the lead, unknown or removed accounts, and while the setting is off"; "Sign in runs the login with the folder from the records only and hands back the link; one at a time"; "browser sign-in and status are refused for the lead, unknown or removed accounts, while off, and never reach a phone"; "removing an account stops its running sign-in"; "found folders: listed, their status by name only (never a path from the request), gone once added"
- `server/accountLogin.test.ts`: "a login runs the agent's command with the account env and closed input; the link comes back; exit 0 is signed in"; "a non-zero exit is a failure, and so is no end after five minutes: the process tree is stopped"; "a login that cannot start fails; cancel stops a running one and forgets it; stopAll kills what runs"
- `server/liveDevices.test.ts`: "Setup's checks say who is signed in on this computer only, never to a Full access device"; `server/setupRoutes.test.ts`: "the lead gets the checks without who is signed in, and it is not asked for"
Setup's agent choices (`/api/setup/choices`) carry no account name at all (a login is only true, false or null: can't be told), and say only a provider's key variable NAME and whether it has a value now, never the value or that it was tried. Saving picks (`PUT /api/setup/picks`, never the lead) stores ids only and changes nothing else. The page takes only the variable's name: text that is not a variable name is refused before it is sent and the box is cleared, so a pasted key is never sent, stored or shown.

- `server/agentChoices.test.ts`: "no answer contains a key value, only its variable name"; `server/setupChoicesRoutes.test.ts`: "the lead can read the choices, never change the picks, and no account name is anywhere"
- `server/signInUrl.test.ts`: "hostile links are refused"
- `server/claudeAuth.test.ts`: "only loggedIn, email, the plan and the expiry are kept; the organization never is"; "keepStatusFields drops anything a parser let through"
- `server/foundFolders.test.ts`: "only the home folder's own entry list is read: nothing inside a found folder is opened"
- `server/terminalWindow.test.ts`: "Windows: a new PowerShell window through cmd's start, full paths, the folder only in the child's env"; "macOS: Terminal opens a one-time script that sets the env single-quoted and removes itself"; "a command that is not a plain program name, or an odd env name, opens nothing"
- `server/accountsStore.test.ts`: "an existing login folder: checked to be a folder, used as is, never deleted, only forgotten"
- `server/accountUsage.test.ts`: "an existing login folder: usage reads only its login file, and nothing in the folder is written, also with an expired or refused token"; "an existing-folder account takes part in fallback like Got6's own"; "the plan-usage sources import no file-writing function"

## 18. The lead's quiet turns are kept, never pushed at the owner

A lead reply that is the marker `(quiet)` alone (any case, any whitespace around it), whatever it answers, is stored marked quiet; a stored reply with that text and the flag unset counts as quiet too. It is never shown in the Lead chat or on the phone, never unread, notified, chimed, counted in a badge, found by search or read aloud; the Activity page shows it muted and opens it in place to what the lead heard (`heard`). It never makes the owner's last shown reply stale for a 👍. The lead reacts (`react`) to the owner's message when it goes quiet, so that message does not look unanswered; a 👀 only says it is on it, so a message with 👀 alone still counts as unanswered. The lead's reactions are their own line kind and never count as the owner's 👍 or ✅.

The lead's notebook reply during a handover is kept quiet the same way, but only a full reply with at least one of the notebook's headings: an error or an answer stays visible. A lead restart that went well shows no line in its chat; nor does one whose notebook was cut (the note keeps that); one that failed, or whose notebook was missing, old or odd, always does. An owner message that had no answer before the handover is in the new session's first message, and one typed during it goes once, after that message.

A 👍 on the last reply the owner sees works during and after a handover Got6 made itself. The ask, the notebook reply and the first message (the handover note's `foldIds`, kept on the agent while it runs) never count as newer. During it the 👍 is held like typed text, with the reply it answers, and goes once to the new session. A message typed during the handover (held, not stored yet) is newer, so the 👍 is `not_latest` then and the web app does not offer it. After it, the reply's old session is accepted only when the session now in the pane is reached from it by Got6 handovers alone: each handover note keeps the session it ended (`sessionId`) and the one it started (`toSessionId`, saved when Got6 first sees it, never guessed). A session replaced any other way, or a link not known yet, is `agent_changed`; during a handover with an unknown old session only a reply with no session is carried. A newer message from the owner or agent is still `not_latest`.

- `shared/quietReply.test.ts`: "a stored reply that is the marker alone is quiet even with the flag unset, whatever surrounds it"; "a quiet reply is kept out of the owner's chat and the phone, never unread and never waits on the owner"
- `shared/quietReply.test.ts`: "the latest for the owner skips quiet turns and their notes, but not a note still being answered"
- `server/engineReplies.test.ts`: "the marker alone is stored marked quiet whatever it answers, with whitespace and case around it"
- `server/engineReplies.test.ts`: "the lead's notebook reply is stored quiet; an interim one is not"
- `server/reactionInHandover.test.ts`: the 👍 during and after a Got6 handover: held once, sent to the new session, refused for a newer message or another session replacement
- `server/leadRestart.test.ts`: the lead's handover through the app: good, cut, odd, late, failed, unsaved, with messages typed before and during it
- `server/notebookFit.test.ts`: what an over-long notebook keeps
- `shared/leadReact.test.ts`: "chips per message in a fixed order; 👀 alone is not an answer"; "a message still waiting for its turn is not the one the lead means"
- `web/notify.test.ts`: "shouldNotify: never for the lead's quiet turn, even on Lead"
- `web/leadChime.test.ts`: "chime: never for the lead's quiet turn"
- `web/derive.test.ts`: "the lead's quiet turn shows on Activity but is never an unread row"

The lead is always read-only and asks first, decided by "is this the lead" and nothing saved per agent. Got6 reads one file of the old People data, `people/<lead id>/memory.md`, for the lead's first message (newest 12,000 characters, a missing or odd file is nothing); it never reads `people.json` and never writes under `people/`.

## 19. Setup's project finder only reads, and makes nothing on its own

"Your projects" reads only folder paths and dates from agents' own history (Claude Code's `projects` folder, Codex's `sessions` folder): the newest session file per folder, only its first lines, and only the working folder is kept, plus that file's name (Claude's session id, so a row can offer to resume it) and only from the space's account folder. Links are not followed, chat text is never kept, and nothing else there is opened. It also asks herdr only for `workspace list` and `pane list`, Orca (Stably's desktop app) only for `repo list --json` and `worktree list --json`, tmux only for `list-panes -a`, and looks one level into the usual folders (~/Work, ~/code and the like) for git repos; each runs with a short timeout and a missing program, no server or bad output is an empty source, never an error. Orca's command is run only after its launcher is proven from the disk without running anything (Linux: `orca-ide` under Orca's own install or AppImage cache folders; macOS: `orca` inside an app with Orca's bundle id); a bare `orca` is never run, because on Linux it is the GNOME screen reader, and Orca's app is never started or its profile database opened. Our own `ORCA_*` variables are left out, so they cannot point the launcher at another program or host. Setup's Tools list never checks them: they show only under "Your projects", and only when found. Nothing is ever sent to herdr, Orca or tmux. git is asked only for a folder's top, its repo's main checkout, its worktree list, its newest commit date and its origin remote. "Let the lead import from herdr" only gives the lead a job, once, through the owner's job route, and names only rows on screen. Nothing is cloned or made until the owner presses "Make N spaces", each ticked project is made once, and a space that exists is never touched. Only rows on screen can start ticked: one behind "Show more" is never made, or its folder approved, before it was shown. When the answer to making a space is lost, a retry first looks for the space that may have been made. A session is resumed only for a row the owner left ticked on a git folder outside Got6's folder (the tick is the approval, with one line saying so), by one start after the space exists, and only in that space: the start route refuses `resume` anywhere else (`resume_needs_folder`). A failed resume leaves the space and shows a short note. "Add a folder..." only reads the typed path (`POST /api/setup/folder-check`) and refuses what outside folders refuse.

- `server/recentFolders.test.ts`: "claude: the newest session per project folder, since the cutoff; links are not followed"; "codex: cwd only from a session_meta first line"
- `server/importSources.test.ts`: "herdr: only the two list commands are run, and a missing herdr gives nothing"; "orca: only the two read commands run, through the proven launcher"; "orca: on Linux a bare orca (the screen reader) is never run and reads as nothing"; `server/orcaIdentity.test.ts` (the screen reader alone, both installed, a link, an unknown binary: never run); "tmux: one list-panes call, nothing when tmux is missing or has no server"; "a program that is not installed reads as nothing, not as an error"; "gathering: each source fails soft on its own; old history and git finds are dropped"
- `server/setupRoutes.test.ts`: "your projects: the found list, asked with every space's home; nothing is made"
- `server/recentFolders.test.ts`: "claude: the newest session per project folder, since the cutoff; links are not followed" (also keeps the file name)
- `server/foundProjects.test.ts`: "a session is kept only when it ran in the project's own folder, not in a worktree or subfolder of it"
- `server/folderCheck.test.ts`: "a missing path, a file-less non-git folder, the home folder and Got6's folder are refused"; "a link into a refused folder is judged by its real path"
- `server/outsideFolders.test.ts`: "resume starts once on an outside space, in a worktree"; "resume: a bad id is 400, a missing id 422, and nothing starts; in a managed space it is resume_needs_folder"
- `web/projectImport.test.ts`: "each ticked project is made once, in order: clone then space; plain folders get a plain space"; "after five taken names it gives up; rows already done are not run again"; "a row with its resume box on is made on its own folder, approved, then one resume; no clone"; "unticking resume keeps today's way: a GitHub repo is cloned, a plain folder gets an empty space"; "a resume that fails leaves the space and says why; a refused approval fails the row"; "a create whose answer was lost: the retry takes the space it finds, then resumes; never a second space"; `web/projectsView.test.ts`: "five recent rows first, then the rest of the recent ones, then the older ones"

## 20. A folder outside the managed root becomes a space only when the owner approved it

Only the owner's page approves a folder (`POST /api/folders/approve`, or `approve` on `POST /api/spaces`); the lead and anything else gets `needs_approval`. A paired device never approves one, whatever its scope: the approve, folder check and project search calls are 403 there, `approve` is ignored, and adding a checkout outside the managed root to a space is refused (`outside_on_pc`). The folder must be a git checkout; the real path is stored and matched exactly, never "inside". The root, the home folder (and its parents), the managed root, the data folder and the agents' settings folders are refused. The space is untrusted with no recorded source, and every agent in it works in a worktree in that repo, never in the owner's own checkout. At each start the folder must still resolve to the stored path and still be approved, else `folder_changed`.

- `server/deviceFolders.test.ts`: "a Full access device never approves a folder outside the managed root"; "a space on a folder approved on the PC can be made from a device"; "a device never adds an outside checkout to a space, even confirmed"
- `server/outsideFolders.test.ts`: "an unapproved folder needs the owner's approval; the lead cannot approve, even with the flag"; "approving and creating in one call stores the real path, marks the space outside and untrusted"; "non-git, missing, refused and root-managed paths are refused and nothing is made"; "every agent starts in a worktree of that repo, whatever the dialog asked"; "a folder swapped for a link elsewhere, or no longer approved, refuses with folder_changed and starts nothing"; "the root, home, its parents, the managed root, the data folder and agent settings folders are refused"

## 21. An agent CLI installs only on the owner's click, from a fixed command, on the PC

Setup can install Claude Code, Codex and the Antigravity CLI (`agy`), nothing else. Each install is one click on that tool: nothing installs by itself, and there is no "install all". The browser sends only a tool id from a fixed list (`claude`, `codex`, `agy`); the commands are a table on the server, one per tool and system, from each vendor's own docs (`src/server/engine/<product>/*Install.ts`), and nothing from a request becomes part of one. The command shown is the command that runs. No command uses `sudo` or asks for a password: when the install needs admin rights, a missing helper program (curl, bash) or the system has no official command, Setup shows the command or the vendor's link and says why. The routes are PC-only (403 `host_only` for every paired device, Full access too) and refused for the lead (403 `owner_only`). One install runs at a time, with a time limit and a Cancel; a tool that is already there, even one that cannot run, is never installed over. Success is the tool being found afterwards, on PATH or in its installer's folder, not the exit code. Got6 looks in that folder by absolute path and never changes its own PATH or any shell file; the text says when a vendor's installer may. A running install is a Got6 child like a shell run: the whole tree ends when Got6 stops, and the next start shows it as interrupted (`install-running.json`). Closing Setup or reloading does not stop it: the server owns the job.

- `server/installRunner.test.ts`: "a click runs the installer and the tool being found is the success"; "no network: exit 0 with the tool missing is a failure, not a success"; "an install that takes too long is stopped, with its whole process"; "cancel stops it and says so"; "one install at a time: a second click while one runs does nothing"; "a tool that is already there is never installed over"; "something there that cannot run is never installed over, and nothing starts"; "only the fixed tool ids start anything"; "Got6 stopping ends the install tree, and a marker left behind shows as interrupted on the next start"; "a tool that lands outside PATH is found by its installer's folder, and agents start with it"
- `server/installTable.test.ts`: "no command in the table uses sudo or asks for a password, and each is a vendor's own https address"; "what runs is what is shown: Codex's quiet switch is in the command, on the shell that reads it"; "no row on a system the vendors do not cover: a link, never a guess"; "a missing helper program makes the command copy-only, with the reason"
- `server/installRoutes.test.ts`: "the lead is refused on every install route, and nothing happens"; "only the fixed ids are accepted, and a body is never read for a command"
- `server/hostOnly.test.ts`: the install routes are in the PC-only list, refused for full and lead devices, and counted as no start; `server/deviceScope.test.ts` lists them
- `server/installLaunch.test.ts`: "the status check, the browser sign-in and the sign-in window use the file in the installer's folder"

## 22. What runs the lead never falls back, and holds no key

The lead's engine is one saved choice (`lead-engine.json`: a kind, a provider id or null, a model id or null: names only, never a key), or automatic. Automatic never picks a provider: a key is used only when the owner chose it. A file that exists but cannot be used refuses the start (never read as automatic), and a save that fails changes nothing. The choice applies only to the lead of the kind it names. A chosen provider that is off, or whose named variable is empty, refuses the start with a plain note; the run never falls back to another login or provider. A change takes effect at a fresh lead start, and a resume keeps what the lead started on. The key is read from the owner's named environment variable at the start of a run, goes only into that run's environment and is redacted like an agent's. Only the owner on this computer changes it: the lead's calls get 403, and a paired device may read it but its change is refused (`PUT /api/lead-desk/engine` is on the PC-only list; the Settings row is read-only there too, and a Lead only or Full access device gets 403 on the call). Replies hold names and flags only.

- `server/leadEngine.test.ts`: "a choice is used as it is: never a quiet fall back to another login or provider"; "the lead cannot change it; a bad value or a provider that is off is refused"; "the owner sets a choice; it is saved as names only and goes back to automatic"; "automatic never picks a provider: a ready provider and a signed-out login still give provider null"; "a file that cannot be used refuses"; "a damaged saved file refuses the start; a failed save changes nothing"; "the view lists every choice ... and never a key"; `server/phoneServe.test.ts`: "what runs the lead can be read but never changed from a paired device"
- `server/providersStore.test.ts`: "a lead on a chosen provider whose key is gone refuses; it never falls back"; "the lead's choice applies only to the kind it names"; "the lead's fresh run follows the owner's choice, with a model, never its space's provider"
- `server/deviceScope.test.ts`, `server/phoneAccess.test.ts`: the change is on the PC-only list, 403 for a Full access device

## 23. ✓✓ is never a guess where the agent can tell

A prompt whose agent reports taking messages in shows ✓✓ only after that report, or after a reply when nothing was ahead of it; never because the agent is working. The report is stored, so it survives a reload and a restart, and is never undone. Kinds that cannot report keep the status and reply rule (`docs/engines.md`, "Check marks").

- `web/derive.test.ts`: "receipt: a tracked prompt is read only once taken in, whatever the agent does or says meanwhile"; "receipt: a tracked prompt with nothing ahead of it is read once taken in or answered, not just because the agent works"
- `web/history.test.ts`: "a known prompt that was taken in since replaces the old one, and only then"
- `server/pickups.test.ts`: "taken in is kept across a restart; only a tracked prompt is marked, and once"; "a sent prompt is tracked only when the engine will report it, and marked when it does"
- `server/fakeClaude.test.ts`: "a message sent to a busy agent is taken in when it picks it up mid-turn, before the turn's reply"
- `server/fakeCodex.test.ts`, `server/fakeKimi.test.ts`, `server/fakeGrok.test.ts`: "a message sent while a turn runs is taken in only when its own turn starts" (Codex: or when Codex accepts it as a steer)
- `server/fakeCodexImages.test.ts`, `server/codexImagesSend.test.ts`: a picture to Codex goes apart from the text, never twice, and a gone file is refused, not sent
- `server/fakeCodexSteer.test.ts`: all of it: a steer is taken in when Codex accepts it; a refused one stays first, goes as its own turn, never twice; order is kept

## 24. A Codex lead is held: no shell, no edits, files only through read_file

A Codex lead starts only after Codex says its `shell_tool` is off (`experimentalFeature/list`); shell on, missing, an error or silence refuses the start, and no thread is made, on resume too. So does another feature that could run code, or the owner's MCP servers when Got6 can't switch them off for the thread. It runs read-only, asks for everything and gets no card: shell commands, patches, permission requests and MCP approvals other than Got6's are declined, and a command stops the run. Its tools, `read_file`, `run_command` (invariant 25) and `record_decision` are given to the lead only. `read_file` reads text files inside the preview folders, never a dotfile or dot folder (real path), never a folder, link out, big or binary file, and says the same for an outside path whether it exists or not. A read-only runs on Codex is still refused. Tried signed in (0.178.0, Linux): no command tool, patches refused, nothing written. With a fake model only: an owner `allow` rule and the owner's MCP servers. Not tried: its sub-agents signed in.

- `server/codexLead.test.ts`: "a lead starts with the shell and picture tools off ..."; "a lead does not start when the shell check says on / missing / error / silent ..."; "a saved lead is refused the same way on resume ..."; "a command, a patch, a permission request and a foreign MCP call are declined without a card"; "a command approval on a lead is declined ..."; "a command item on a lead run stops the run"; "the lead's tools and read_file are shown and pre-approved to the lead only"; "an ordinary Codex agent gets neither ..."; "a read-only run on Codex is still refused when it is not the lead"; "the owner's own MCP servers are off for the lead's thread ..."; "a lead does not start when the owner's MCP servers can't be read or named"; "a lead does not start with ... still on"; "a call to another MCP server stops the lead ..."
- `server/leadReadFile.test.ts`: "dotfiles and dot folders are refused, also through a link"; "a link out of the approved folders is refused"; "a path outside the folders gets the same answer whether it exists or not"; "folders, relative paths, other kinds of path and big or binary files are refused"; "the tool answers only while the lead is on ..."

## 25. A held lead's run_command runs only after the owner's Allow on a card showing the exact command, or when it is surely a read or, in Auto, on a short checked list

`lead/commandRules.ts` alone decides what has no card; what it does not surely recognise is a card. It is judged twice, the second time right before the start.

- Ask and Auto: git and gh commands that surely only read, by exact option lists, with the real git and gh (not inside an approved folder). A key in the repo's own git config that is not known to be harmless, or a submodule, makes it a card. Hooks, fsmonitor and pagers are off, so for a read `core.hooksPath` (husky) is fine; for Auto's changes it is a card, since those hooks are files an agent can write.
- Auto only: add, commit, fetch, a new branch, switch, push to `origin`, and `gh pr create/edit/ready/comment`, `gh issue create/edit/comment`. Auto means the strictest of the lead's mode, its space's mode and the modes of the spaces that own the repo.
- Auto's list needs Got6's records to know the repo the command runs in (symlinks resolved, a linked worktree counts as its main checkout) and nothing recorded to say untrusted. The repo's hooks may then run. For fetch, push and gh, `origin` must be the repo Got6 recorded: the `org/repo` of its repo record and the clone source of a space with it as its home. All that name one must agree; a difference, or none, is a card. The folder's own remote is never the source.
- A push names its whole refspec (`refs/heads/X:refs/heads/X`) and sends no tags or submodules; a mirror, a deploy-like branch, force and delete are a card.
- A switch never overwrites an ignored file; it is a card during a merge or the like, and when it would leave commits on no branch.
- A file that looks like a secret, or a text with a key shape, is a card; so is a gh text a bot may act on.
- The lead's answer and "What it did" show the command that really ran, secrets taken out. A body file is named, not shown; a word over 200 characters is cut.

Every other call asks, for a sub-agent's call too (one token, so they can't be told apart); nothing answers for the owner, and the answer comes only from the owner's page (invariant 1). There is no "always". No answer is a no: the wait ends before Codex's own limit for a tool call (`tool_timeout_sec` is set per run). If Codex gives up (cancel message or dropped connection), or the lead is stopped, paused or replaced, the card goes away and a late Allow finds nothing, so the command never runs. The card shows the program (and the real path of the file that runs), every argument on its own line in quotes, and the real folder; a command with a control, bidi or invisible character, or too long to show in full, is refused with no card. The program is looked up on Got6's PATH, never in the working folder (a relative path is refused); on Windows a .cmd or .bat runs only as an npm shim by its script, never through cmd.exe. The folder's real path must be an approved folder (or below, no dot folder) before the card and again after Allow, with the same program and the same lead. One command at a time; no shell; input closed; no git or gh prompt, no pager; no `GOT6_*` variable and no API key in its environment; 2 minutes; 30,000 characters of output, redacted and marked as data. A timeout, stop, pause or Got6 closing ends the whole process tree (not a program that moved to a session of its own, such as a daemon). The folder is where it starts, not a sandbox. Tried with real Codex (0.178.0, Linux): signed in, one Allow and one Deny; with a fake model, a late Allow after Codex gave up or was killed.

- `server/commandReads.test.ts`, `server/commandRules.test.ts`, `server/repoConfig.test.ts`: the reads, e.g. "git: an unknown subcommand, flag, form or value is a card (deny by default)"; "a program planted in the repo's own config never runs and never gets a no-card run, for every key"; "a hooks folder in the repo's own config (husky): a read runs with no card and no hook ..."; "a git or gh that an agent could have put in a folder it works in is a card"
- `server/autoRules.test.ts`, `server/repoStanding.test.ts`: Auto's list, e.g. "push: remote.origin.push or push.default can't send it to another branch ..."; "push.followTags in the owner's global config sends no tag along"; "switch and checkout never overwrite an ignored local file the other branch tracks"; "trust is judged on the main checkout the command runs in ..."; "fetch, push and gh with the source only on the space: no card; two different sources, none, or another origin: a card"
- `server/leadRunCommand.test.ts`: "Allow runs it ..."; "Deny runs nothing"; "when the agent gives up while the card waits, nothing runs even if Allow comes later"; "a newline in an argument: refused with no card" (and the other hidden characters); "a command too long to show in full is refused with no card, never cut"; "a program that is not on PATH, or a relative one, is refused with no card"; "a program given as a path shows its real path on the card"; "the folder is checked again after Allow: ..."; "the lead must still be the same one after Allow"; "a first turn: the session id that only becomes known while the card waits is still the same lead ..."; "a really new session is not the same lead: ..."; "a lead that was paused, stopped or replaced while the card waits makes the card go away"; "a lead stopped while the command runs ends the command and everything it started"; "only one command at a time ..."; "the command has no Got6 variables or API keys ..."; "secrets and key shapes in the output are taken out"; "output over the limit is cut and says how much"; "half a secret at the cut is not shown, nor an unfinished PEM block"; "Got6's wait for the card and the run always end before Codex's limit for one tool call"
- `server/leadRunCommandCodex.test.ts` (the whole engine, a fake Codex that really calls the tool): "Allow in Auto mode: the card still appears ..."; "Deny: nothing runs and Codex is told"; "Codex gives up (drops the connection): the card goes away and a late Allow runs nothing"; "Codex gives up with a cancel message: the same"; "stopping the lead takes the card away and nothing runs"
- `server/permissionCancel.test.ts`: "a card whose signal aborts goes away, answers no, and a late Allow finds nothing"; "an agent that drops the connection takes the card away ..."; "a cancel notification for the call takes the card away"
- `server/commandRunner.test.ts`: "there is no shell ..."; "the program's input is closed ..."; "a program that runs too long is ended with its whole tree, grandchild included"; "a grandchild that ignores the polite end signal is ended for good"; "a stop ends the tree ..."; "when Got6 exits, killAll ends every running tree"; "when Got6 exits, a child that ignores the polite end signal is ended too"; "output beyond the limit is dropped, counted ..."
- `server/commandProgram.test.ts`, `server/commandCard.test.ts`, `server/commandEnv.test.ts`: the program lookup, the card text and the environment
- `server/leadDeskRoutes.test.ts`: "only a held (Codex) lead is listed run_command ..."
- `server/codexLead.test.ts`, `server/codexAppServer.test.ts`: `run_command` is approved at Codex's side (Got6 alone decides) and `tool_timeout_sec` is set

## Proposed tests

None open.
