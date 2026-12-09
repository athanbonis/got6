# Got6 promo video

A ~88 s promo, built from code: captions, no voiceover, music made in code. All data is invented; no real agent or shell command runs.

## Rebuild

From this folder, with the repo's own `pnpm install` done:

    npm install
    npm run build

Output, git-ignored, in `out/`:

- `got6-promo.mp4` (1920x1080, 30 fps, AAC music)
- `poster.png` (end card) and `teaser.gif` (5 s, for chat)
- `stills/*.png`: three clean 1920x1080 stills (Today with chat windows, a space with a reply, 👍 and Allow card, "See its screen"), from `node record.mjs stills`

The first build downloads Playwright's Chromium into `promo/.browsers` (about 750 MB, nothing system-wide). The `ffmpeg-static` install script downloads its ffmpeg binary; npm asks you to allow it (`allowScripts` in package.json).

## How it works

- `server.ts`: a demo server like `src/server/demo.ts`, plus scripted replies, "What it did", leads with sub-agents named by task, five invented people, a job agent for `$invite`, one invented extension (installed on camera), extra repos and fake `!` runs. Paths typed in the page as `C:\Got6\...` map back to the temp folder. The `/` list reads a temp Claude config, never `~/.claude`; the server also gets its own home and PATH, so Codex and Antigravity always show as "Not installed". Temp paths show as `C:\Got6\...`.
- `record.mjs`: starts that server, films each scene with Playwright (screencast frames to a clip per scene) and renders the captions. It notes when replies, dialogs and panels appear (`out/clips/<scene>.json`), so captions and scene ends follow the real timing. `node record.mjs today job` films only those scenes; scenes after a state change (Allow, a sent message) expect the ones before them.
- `music.mjs`: writes `out/music.wav` from sine waves (pad, pluck, soft pulse), as long as the cut.
- `edit.mjs`: trims, crossfades, adds captions and music with ffmpeg.
- `scenes.mjs`: the cut: order, trims, lengths and caption text and times. Change timing here, then `npm run edit`.
- `pages/`: the opening terminal wall, the end card and the caption style.

## Dependencies (promo only)

| Package | Why | Licence |
| --- | --- | --- |
| playwright | drives Chromium to film the app | Apache-2.0 |
| ffmpeg-static | an ffmpeg binary for encoding and editing | package GPL-3.0-or-later; the binary is an ffmpeg GPL build. Used as a tool only, never shipped |
| @fontsource/lato | Lato, the app's own font, for captions and end card | OFL-1.1 |
