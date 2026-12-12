# Got6 desktop (beta)

A Tauri v2 app: Got6 in a window of its own, with a tray icon. It ships its own Node and Got6 build, so it needs neither Node nor the `got6` command.

Beta: not code-signed yet (unless the signing secrets below are set). It updates itself once the updater key is set up (see Updates); until then, install a newer one over it.

## Install

Each GitHub release (and preview build) has the installers attached, under Assets on the [releases page](https://github.com/athanbonis/got6/releases):

- Windows: `Got6_<version>_x64-setup.exe`. Installs for your user only (no admin). Windows SmartScreen warns about an unknown publisher: More info > Run anyway.
- macOS (Apple Silicon): `Got6_<version>_aarch64.dmg`. Unsigned, macOS refuses it the first time: open System Settings > Privacy & Security and press Open Anyway. The `.app.tar.gz` is the same app without the disk image.
- Linux (x64): the `.AppImage` (`chmod +x`, then run it), or the `.deb` / `.rpm`.

To update by hand, install the newer one over it.

## What it does

- On launch it starts the bundled server (`<bundled node> <resources>/got6/dist/server/main.js --no-open --exit-with-stdin`, with `GOT6_BUNDLED=1`), reads the URL it prints and loads it. Quitting the app stops this server (and only this one); so does the app crashing.
- If a Got6 it did not start is already running (say, from a terminal), it can't sign in to it (see [docs/security.md](../docs/security.md)). The window says so: use that one in the browser with `got6 open`, or quit it and press Try again.
- If that server stops on its own, the window says "Got6 stopped." with a Restart button.
- Web links open in the default browser. The window only loads its own page and the Got6 server.
- Closing the window keeps it in the tray. The tray menu has Open Got6, Start at login (off by default), Check for updates, Open logs and Quit.
- Logs: `got6.log` in the app's log folder (sign-in keys are hidden). Tray > Open logs.
- If `claude` is not on PATH, a notice says how to install it, once.
- A second launch focuses the open window.
- Updates: on start and from Check for updates, on Got6's own update channel (see Updates).
- `GOT6_BUNDLED=1` makes the server's install source "other": it neither checks for nor runs updates, and `got6 update` says to update the way it was installed. The server takes the variable out of its environment, so agents don't inherit it.

On macOS and Linux the server gets your login shell's PATH, so `claude`, `git` and `gh` are found as in a terminal.

In a dev build without the bundle (no `got6-node` next to the executable or no `got6/` resources), it falls back to the `got6` command on PATH.

Notifications are the page's own web notifications; there are no native ones yet.

## Version

One version for the app and the npm package: `src-tauri/tauri.conf.json` reads it from the root `package.json` (`"version": "../../package.json"`). The versions in `Cargo.toml` and this folder's `package.json` are not used. For a preview build the workflow sets `package.json` from the tag first, as the npm publish does.

## Build in CI

`.github/workflows/desktop.yml` builds Windows (NSIS `-setup.exe`, per user), macOS on Apple Silicon (`.dmg`, and the `.app` as `.app.tar.gz`) and Linux x64 (`.AppImage`, `.deb`, `.rpm`), then runs the Rust tests.

- By hand: Actions > Desktop > Run workflow (any branch). The installers are artifacts on the run's page: `got6-desktop-windows-x64`, `got6-desktop-macos-arm64`, `got6-desktop-linux-x64`.
- On a published release or preview build (the same ones the npm publish takes): the same build, then a read-only job writes `latest.json` (when the update bundles are signed), and a separate job, the only one with write access, attaches the installers, their `.sig` files and `latest.json` to that release.
- A run by hand also writes `latest.json` (artifact `got6-desktop-latest-json`, for the version in `package.json`) when the key is set, to check it; it is never attached.

## Signing

### macOS

Signing and notarization run when these repository secrets are set (Settings > Secrets and variables > Actions); without them the app is signed ad hoc and is not notarized.

| Secret | What |
| --- | --- |
| `APPLE_CERTIFICATE` | Your "Developer ID Application" certificate with its private key, exported from Keychain Access as `.p12`, base64-encoded (`base64 -i cert.p12 \| pbcopy`). |
| `APPLE_CERTIFICATE_PASSWORD` | The password you gave the `.p12` export. |
| `APPLE_SIGNING_IDENTITY` | The certificate's name, like `Developer ID Application: Your Name (TEAMID)` (`security find-identity -v -p codesigning`). |
| `APPLE_ID` | Your Apple ID email, for notarization. |
| `APPLE_PASSWORD` | An app-specific password for that Apple ID (appleid.apple.com > Sign-In and Security > App-Specific Passwords), not your Apple ID password. |
| `APPLE_TEAM_ID` | Your 10-character Team ID (developer.apple.com > Membership). |

The first three sign; all six also notarize. Signed builds use the hardened runtime with `src-tauri/Entitlements.plist`, which allows the JIT memory the bundled Node needs.

### Windows

Not signed yet. The workflow has a marked spot for it before the Build step (say, SignPath Foundation's free signing for open source, or `bundle.windows.signCommand` in `tauri.conf.json`). No secrets are used today.

## Build locally

1. Install Rust: https://rustup.rs (on Windows: `winget install --id Rustlang.Rustup`, then `rustup default stable-msvc`).
2. On Windows, install the Microsoft C++ Build Tools with the "Desktop development with C++" workload. On Linux, see the packages in https://v2.tauri.app/start/prerequisites/.
3. In the repo root: `pnpm install`.
4. From this folder:

       npm ci
       npm run prepare-resources   # once, and after Got6 changes
       npm run tauri dev           # run it
       npm run tauri build         # installers in src-tauri/target/release/bundle

`prepare-resources` downloads the pinned Node 24 LTS for this platform into `src-tauri/binaries/` (checked against the SHA256 from nodejs.org) and builds Got6 into `src-tauri/got6/` (server, web app, hook scripts, the code-health extension, CHANGELOG, licenses, production node_modules). Both are git-ignored. It never writes the repo's `dist/`. `tauri build` runs it first. To move Node, change `NODE_VERSION` and the hashes in `scripts/prepare-resources.mjs`.

The Windows installer is NSIS, per user (no admin). It downloads WebView2 if it is missing.

The icons in `src-tauri/icons` come from `web/public/icon-512.png` (`npm run tauri icon ../web/public/icon-512.png`).

## Updates

The app uses the Tauri updater with a signed `latest.json` on each GitHub release. It is off while `plugins.updater.pubkey` in `src-tauri/tauri.conf.json` is the `SET-AT-RELEASE` placeholder: the updater plugin is not loaded, and Check for updates says to get a newer installer. So a build without the key is safe.

When it is on:

- It checks on start (quietly: only a found update speaks; failures go to the log) and from the tray (every outcome gets an answer).
- It asks first: the new version, the running one and a link to the release notes, then Install and restart or Later. Installing stops the app's Got6 server, runs the installer and restarts the app.
- It never goes back: an update must be newer than the running version.
- The channel is Got6's own Settings > Update channel, read (read only) from `settings.json` in Got6's data folder (`GOT6_HOME`, else `~/.got6`), the file the server keeps; Stable when there is none. The app can't use the server's API for it: the app holds no session (the sign-in key goes to the window).
  - Stable: `https://github.com/athanbonis/got6/releases/latest/download/latest.json` (GitHub's latest release, never a prerelease).
  - Preview: GitHub's release list (`https://api.github.com/repos/athanbonis/got6/releases?per_page=20`, no token), the newest release or preview build by version that has a `latest.json`, as on npm (Preview follows the newer of the two). Drafts and other prereleases are skipped.
- The workflow signs the update bundles when the `TAURI_SIGNING_PRIVATE_KEY` secret is set and `plugins.updater.pubkey` is the real key (`src-tauri/updater-artifacts.json` turns on `bundle.createUpdaterArtifacts`; `tauri build` checks the signatures against the public key, so it needs both). Without either the build still succeeds, the log says "No update bundles" and why, and the release gets no `latest.json`.

### Owner steps: the signing key (once)

1. Make the key pair on your own computer, in a Command Prompt (cmd, where `%USERPROFILE%` works):

       mkdir %USERPROFILE%\.tauri
       npx @tauri-apps/cli signer generate -w %USERPROFILE%\.tauri\got6.key

   Give it a password when asked. This writes `got6.key` (private) and `got6.key.pub` (public).
2. Back up `got6.key` and its password somewhere safe (a password manager). Losing either means installed apps can never update to builds signed with a new key; they would need a reinstall.
3. Add two repository secrets (Settings > Secrets and variables > Actions): `TAURI_SIGNING_PRIVATE_KEY` with the whole contents of `got6.key`, and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` with its password.
4. Send the contents of `got6.key.pub` (the public key only) to go into `plugins.updater.pubkey`. Never commit or send `got6.key`.

The first release built with both in place is the first one that can update; earlier installs (without the key) need one manual install of it.
