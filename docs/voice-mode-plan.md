# Voice mode for the lead: plan (#20, 0.6.0)

Numbers marked "est." are estimates to check in phase 0. Phase 0 (a spike, no UI), phase 1 (read replies aloud) and phase 2 (Talk, beta) are done: see "Phase 0 results", "Phase 1 notes" and "Phase 2 notes" at the end. Later phases are not built.

## What Got6 has today

**Voice input** (Settings > Voice input), off by default.

- Runtime: `@huggingface/transformers` 4.3.2 (transformers.js, Apache-2.0) on `onnxruntime-web` (MIT), in the **browser**, in a Web Worker (`web/src/voiceWorker.ts`, page side `web/src/voiceEngine.ts`). WebGPU when there is a GPU, else WASM. It is a devDependency: Vite bundles it into `dist/web`; the server has no ML dependency (its only runtime deps are fastify and @fastify/static).
- "One copy of the runtime": `vite.config.ts` (`ortAssets`) serves the two `ort-wasm-simd-threaded.asyncify.*` files from `/ort/` and deletes the hashed copy onnxruntime-web bundles as a fallback. The worker points `env.backends.onnx.wasm.wasmPaths` at `/ort/`.
- Model: Whisper base or tiny (`onnx-community/whisper-*`), four variants pinned to a Hugging Face commit with sha256 and size per file (`src/shared/voiceManifest.ts`).
- Download: on first use, by the **server** into `<data>/voice-models/<repo>/<revision>/`, checked, then served only as exact manifest entries at `/voice-models/...` (`src/server/settings/voiceModels.ts`, `src/server/settings/voiceRoutes.ts`). The worker sets `allowRemoteModels = false`, so the page never fetches from the network. Owner-only routes refuse the lead.
- Page policy: `'wasm-unsafe-eval'` only while `voiceOn` is set (`src/server/core/pageCsp.ts`). `connect-src 'self'`, no `media-src`.
- Recording: press or click the mic, `MediaRecorder`, decode to 16 kHz mono (`web/src/voiceRecorder.ts`). Transcript goes into the box, never sent (`web/src/useVoice.ts`). No pause detection.
- Prefs: on/off is the Got6 setting `voiceOn`; model and language are per browser in localStorage (`web/src/voicePrefs.ts`).
- The phone page has no voice (`web/src/PhoneApp.tsx`).

**How a lead reply reaches the page**: whole, not streamed.

- The lead is a `claude -p --input-format stream-json --output-format stream-json` run that lives across turns (`src/server/engine/claude/claudeHeadless.ts`, `processEngine.ts`). Got6 does not pass `--include-partial-messages`.
- The reply is the `result` line's text at turn end (`turnEnd`), stored as one message (`src/server/engine/engineReplies.ts`). Interim assistant text only sets `lastText` and status "working" (`src/server/engine/headless.ts`).
- The page polls `/api/state` every 2 s (`web/src/useServerState.ts`). So a reply shows 0 to 2 s after the turn ends.

**How a lead turn starts**: `messageRoutes.ts` → `sendPath.ts`. The send path already adds extra parts to the typed text on the wire only: space context, the tone reminder (`leadReminder.ts`), the reply instruction. The stored message keeps the owner's words. A "talk" note fits there as one more part.

**Per-turn model**: a run's model is fixed when it **starts** (`modelArgsOf` in `main.ts`, `processEngine.ts`); a run that is already up keeps its model. So a "fast model for talk" needs either a new run (resume cost, cache miss) or switching the model inside the live run. (The old `leadRelayModel` setting tried the first and was removed: it lost the lead's cache and kept the cheaper model for the owner's own messages too.)

**Lead tools**: `start_agent`, `end_agent`, `send_task`, `ask_review` are on Got6's MCP endpoint (`leadTools.ts`, `leadAgents.ts`, `leadSend.ts`). Got6 can refuse them server-side, which is a real guard, not only a prompt.

## Engine options for speech out

| Option | Where | Size | License | Notes |
|---|---|---|---|---|
| Kokoro-82M v1.0 ONNX | browser, same transformers.js | q8f16 86 MB, quantized 92 MB, fp16 163 MB, fp32 326 MB; voices ~0.5 MB each | model Apache-2.0 | Best quality for size. English (US/UK) plus a few others. |
| kokoro-js 1.2.1 (npm) | wrapper | 2 MB code + 28 MB voices | Apache-2.0 | Depends on transformers **^3.5** (second runtime copy) and `phonemizer`. |
| phonemizer 1.2.1 (npm) | G2P | 1.3 MB | says Apache-2.0 | Embeds eSpeak NG compiled to WASM. eSpeak NG is **GPL-3.0**. |
| misaki dictionaries | G2P data | us_gold 3.0 MB + us_silver 3.1 MB (gb same) | Apache-2.0 | Kokoro's own phoneme set. No GPL. |
| Piper | Node or browser | 20-60 MB per voice | MIT code, voices vary | Also needs eSpeak NG phonemes. |
| Supertonic | browser/Node | several ONNX files | OpenRAIL | No phonemizer (characters in), but not Apache, and less tested. |
| Browser `speechSynthesis` | browser | 0 | n/a | Free, instant. Some voices are online (see below). |

Transformers.js 4.3.2 still exports `StyleTextToSpeech2Model`, which is all kokoro-js uses from it (with `AutoTokenizer`, `Tensor`, `RawAudio`). So the Kokoro glue (text clean-up, split, phonemes to ids, voice style lookup) can be ported onto our copy in about 200 lines, without kokoro-js or a second runtime.

**Browser voices and the cloud**: `SpeechSynthesisVoice.localService` says it. In Chrome the "Google ..." voices are remote (text goes to Google). In Edge the "Microsoft ... Online (Natural)" voices are remote (text goes to Microsoft). System voices (Windows SAPI/OneCore, macOS, most Linux speech-dispatcher) are local. Got6 should list only local voices by default and mark the others "sends text to Google/Microsoft".

**Speed** (HeadTTS on an M2 MacBook Air, Kokoro, real-time factor; lower is faster):

- Chrome/Edge WebGPU fp32: 0.28-0.30, first audio ~0.9 s.
- Chrome WASM q4: 2.9; Edge WASM q4: 1.5. Slower than speech.
- Node CPU fp32 (onnxruntime-node): 0.22.

WASM q8 should beat q4 on CPU (est. 0.5-1.5); phase 0 measures it. Without WebGPU, Kokoro in the browser may not keep up with speech on slower machines; then the browser voice is the better default.

## Recommended architecture

1. **Speak in the browser, on the runtime we ship.** A second worker, `ttsWorker.ts`, loads Kokoro through our transformers.js 4.x and the same `/ort/` files. No new npm runtime dependency; the server stays ML-free. WebGPU: fp16 if the adapter has `shader-f16`, else fp32. WASM: q8f16 (86 MB).
2. **Same download story as Whisper.** Add Kokoro (pinned commit, sha256 per file) and one or two voices to `voiceManifest.ts`; the server downloads on first use into `<data>/voice-models/`, serves exact entries only. Nothing bundled in the npm package.
3. **No eSpeak NG.** English G2P from misaki's Apache-2.0 dictionaries (downloaded with the model, also pinned), plus a small rule fallback for unknown words (spell out or a letter-to-sound table). Non-English replies: browser voice for that language, local voices only unless the owner allows online ones.
4. **Browser voice fallback**, chosen automatically when Kokoro is not downloaded, fails, or is too slow (measured RTF > 1 on first use).
5. **Speak per sentence.** A pure `spokenText()` turns a reply into speech: drop code blocks and tables ("I put code in the chat"), links to their text, ids shortened, cards as "I put up a card: <question>". `splitSentences()` feeds the worker; sentence 1 plays while sentence 2 is made. Play through Web Audio (`AudioBufferSourceNode`), so no `media-src blob:` change to the page policy.
6. **Talk loop in the page.** A small state machine (`talkLoop.ts`, pure): listening → heard pause → transcribing → sending → waiting → speaking → listening. Pause detection by RMS energy on an `AnalyserNode` (no model; Silero VAD later if needed). Half-duplex: the mic is not listened to while Got6 speaks; `echoCancellation: true`. One tap (or Esc) stops everything: playback, listening, pending send of an unsent transcript (the transcript stays in the box, never lost).
7. **Talk style per turn.** A talk send is a normal send with `talk: true`. The send path adds one short part on the wire, like the tone reminder: "Talk mode, from Got6: answer in 1-3 short spoken sentences. No lists, code or links. Do not start or task agents; say what you would do." Server-side, while the last owner message was a talk message, `start_agent`, `send_task`, `ask_review` and `end_agent` refuse with "Talk mode: say what you would do; the owner can say 'turn this into a plan'." Reading tools (status, spaces) stay.
8. **"Turn this into a plan"** is a button (and a recognized phrase) that sends a normal, non-talk turn: "Write what we just discussed as a plan: goal, steps, open questions. Text, not speech. Do not start anything yet." The reply is text in the chat, not spoken past its first sentence.
9. **Faster replies in talk.** Poll every 500 ms while a talk turn is waiting (or a small long-poll for the next lead message). A faster model is phase 4, behind a setting (see below).

### Latency of one talk turn (est., warm lead run)

| Step | Time |
|---|---|
| Pause detection | 0.8-1.2 s (the silence window) |
| Whisper (base WebGPU / tiny WASM, 5 s of speech) | 0.3-1.5 s |
| Send, lead turn to first token (Opus/Sonnet, cached prefix) | 1.5-4 s |
| Short reply (40-60 tokens) and `result` | 0.5-1.5 s |
| Page sees it (2 s poll / 0.5 s poll) | 0-2 s / 0-0.5 s |
| First sentence spoken (Kokoro WebGPU / WASM / browser voice) | 0.3-1 s / 1-3 s / ~0.1 s |
| **Total, end of speech to first sound** | **~4-8 s**, worse with tool calls |

A hibernated lead (60 idle minutes) adds a process start and resume, est. 2-5 s. Each lead tool call adds a round trip. Where a faster model helps: only the "first token" and "reply" rows, the biggest share. Ways, in order of preference:

- Haiku for talk turns by switching the live run's model. The Claude Agent SDK has `setModel()` on streaming-input sessions (a `control_request` on stdin); Got6 would need to send it from `claudeHeadless.ts` as an adapter capability. To verify for `claude -p`. Cost: the prompt cache is per model, so the first Haiku turn reads the lead's whole context uncached (cheap on Haiku, but slower first turn).
- Restart the run with relay-style model args. Simple, but resume plus cache miss eats most of the gain.
- Other engines: no model switch; talk runs at the lead's own model.

## Phases (each a preview build)

0. **Spike, no UI** (S, 2-3 days). Port the Kokoro glue onto transformers.js 4.3.2 in a dev-only page; misaki G2P; measure RTF and first-audio time on WebGPU and WASM, on Windows and macOS. Confirm that `claude -p` accepts `set_model`. Output: numbers in this doc and a go/no-go for Kokoro on WASM.
1. **Read replies aloud** (M, ~1 week). Done, see "Phase 1 notes". A Read aloud button on each lead reply; Settings > Voice picks the voice. Kokoro download in the manifest; `ttsWorker.ts`; `spokenText()`, `splitSentences()`; browser voice fallback with local-only filter. Docs: architecture (worker, files in `voice-models/`), invariants (audio and text stay on the computer unless an online voice is chosen).
2. **Talk loop** (M, ~1 week). Done as a beta, see "Phase 2 notes". "Talk" button on the Lead page; `talkLoop.ts` state machine; energy pause detection; half-duplex; tap/Esc stop; faster polling while waiting. Reading each new reply aloud by itself belongs here, in Talk mode (phase 1 had an auto-speak switch; the owner removed it). Messages sent this way are normal lead messages (stored, searchable).
3. **Think it through** (S-M, 3-5 days). `talk: true` on sends; the wire note; server refusal of agent tools during talk; "Turn this into a plan" button and phrase. Tests on the send path and lead tools.
4. **Faster talk** (S-M, est.). Setting "Talk model: same as lead / Haiku" (Claude leads only), via the live model switch if phase 0 confirms it; back to the lead's model on the first non-talk turn.
5. **Later**: barge-in (interrupt speech by talking), Silero VAD, streamed replies (`--include-partial-messages`, Claude only), phone voice.

## Risks

- **GPL via eSpeak NG.** kokoro-js and Piper both pull it in. Shipping it in an Apache-2.0 package is a licensing problem. Plan avoids it; the cost is English-only Kokoro and our own G2P, with worse pronunciation of rare words.
- **WASM too slow.** Without WebGPU, Kokoro may be slower than speech. Mitigation: measure on first use, fall back to a local browser voice, say so in Settings.
- **Download size.** Kokoro 86-326 MB on top of Whisper 40-210 MB. Show sizes before download, one shared Remove button.
- **Memory.** Two models in the page (Whisper and Kokoro), est. 0.5-1 GB on WebGPU fp32. Load Kokoro only while speaking is on; stop both workers when voice is off.
- **Echo and false sends.** The mic hearing the speaker, or a cough, sends noise. Half-duplex, a minimum speech length, and a visible transcript with a short "sending in 1 s, tap to keep editing" window.
- **Talk mode leaking.** A talk note that the lead ignores still cannot start agents (server refusal). The stored message stays the owner's words.
- **Typed text never lost.** A transcript that is not sent stays in the box; stop never discards it.
- **Online voices.** Easy to pick by accident. Off by default, labeled, and reported in Settings' privacy line.
- **Cost.** Many short talk turns each re-read the lead's context (cached). A cheaper talk model helps; the token readout already shows it.

## Settings and UI, in words

- **Settings > Voice** (renamed from Voice input): three groups.
  - Listen: today's switch, model and language.
  - Read aloud (no switch: each lead reply has a play button). Voice: "Got6 voice (Kokoro, on this computer, 86 MB)" with Download, or "This computer's voices" (local list). An "Allow online voices (they send text to Google or Microsoft)" switch, off by default. A voice picker with a Play sample button. Speed slider (0.8-1.4x).
  - Talk: "Talk model: same as the lead / Haiku (Claude only)". "Pause before sending: short / normal / long".
- **Lead page**: a speaker icon on each lead reply (play/stop). A "Talk" button by the mic. In talk, the composer shows a large ring: listening (pulsing), thinking, speaking; the live transcript under it; "Turn this into a plan" and "Stop" buttons. Esc or a tap on the ring stops.
- **Status**: a small "Talking" chip in the header while the loop runs, so the owner knows the mic is live.

## Test strategy (no real engines or models)

- Pure modules with Vitest: `spokenText()` (markdown, code, links, cards), `splitSentences()`, `talkLoop.ts` transitions (every event from every state, stop from each), pause detection on synthetic RMS arrays, voice choice (local-only filter, fallbacks), G2P lookups on a tiny fixture dictionary, manifest entries (sizes, safe paths) like `voiceModels.test.ts`.
- Worker protocol with a fake worker, as `voiceProtocol.test.ts` does: `speak` requests, cancel, failure.
- Server: send path adds the talk note on the wire and stores only the owner's text; lead tools refuse agent tools while talk is on and allow them after a non-talk turn; owner-only routes refuse the lead. Use the fake engine (`tests/server/fakes.ts`); never a real `claude`.
- Model switch: `fake-claude.mjs` learns to answer a `set_model` control request; test the adapter sends it once and falls back when refused.
- Page policy test: no new sources; `wasm-unsafe-eval` still only with voice on.
- Manual check per preview: a real Kokoro download and a talk session on Windows and macOS, WebGPU and WASM.

## Open questions for the owner

1. English-only Kokoro (no GPL) with browser voices for other languages: OK? Or accept eSpeak NG as a separate, optional download with its own license notice?
2. Default voice when Kokoro is not downloaded: a local browser voice, or nothing until the owner downloads Kokoro?
3. Should talk replies also show as text in the chat (stored like any reply)? Plan says yes.
4. Talk model: is Haiku for talk turns wanted, accepting a cache miss on each switch? Or keep the lead's model and only cut reply length?
5. In talk mode, may the lead still use reading tools (status, PR lookup), which add seconds per call?
6. "Turn this into a plan": text in the chat only, or also saved as a file in the space (`PLAN.md`)?
7. Phone voice: in scope for 0.6.0, or later?
8. Tap to stop: should it also stop the lead's running turn, or only speech and listening?

## Sources

npm metadata for kokoro-js, phonemizer, @huggingface/transformers, onnxruntime-web; Hugging Face API for `onnx-community/Kokoro-82M-v1.0-ONNX` (license, file sizes) and `Supertone/supertonic`; GitHub `hexgrad/misaki` (license, data sizes); HeadTTS README (latency, no-GPL G2P): https://unpkg.com/@met4citizen/headtts@0.2.0/README.md ; eSpeak NG GPL discussion: https://huggingface.co/hexgrad/Kokoro-82M/discussions/50 .

## Decisions (owner, 2026-12-11)

1. Kokoro is English-only for now (misaki dictionaries, no eSpeak NG). Other languages use browser voices.
2. Before Kokoro is downloaded, a local browser voice speaks. Cloud voices only behind a switch.
3. Haiku for talk turns: decide after phase 0 measures it.
4. Stop ends speech and listening only, not the lead's turn.
5. Talk replies are also shown as text in the chat. The lead may still use lookup tools in talk; agent tools are refused.
6. "Turn this into a plan" replies in the chat and offers to save it as a note.
7. Phone voice comes after 0.6.0.

## Phase 0 results (2026-12-11)

Measured on one Windows 11 laptop: Intel Core i7-8550U (4 cores, 2017), Intel UHD 620 (WebGPU "gen-9", has `shader-f16`), headless Chrome 158 over CDP. WebGPU worked headless. A slow machine: treat these as a floor, not typical. Text: a 4-sentence lead reply, 17.5 s of speech, voice `af_heart`. "Warm RTF" leaves out the first sentence. "First audio" is the first sentence ("Sure.", 1.3 s of speech), cold (first run after load) and warm (the same sentence again).

### Measured

Browser, one WASM thread (Got6's page is not cross-origin isolated, so the product gets one thread):

| Run | Load (model only) | First audio cold / warm | Warm RTF |
|---|---|---|---|
| WASM q8 (`model_quantized`, 92 MB) | 12.3 s (9.7 s) | 11.8 s / 9.4 s | 7.9 |
| WASM q8f16 (86 MB) | 12.3 s (11.1 s) | 9.5 s / 11.6 s | 3.9 |
| WASM fp32 (326 MB) | 20.9 s (19.3 s) | 10.8 s / 8.1 s | 7.1 |
| WebGPU fp32 | 20.1 s (17.2 s) | 3.0 s / 2.4 s | 1.60 |
| WebGPU fp16 (163 MB), run 1 | 12.4 s (10.8 s) | 2.2 s / 1.6 s | 1.08 |
| WebGPU fp16, run 2 | 7.7 s (6.4 s) | 11.0 s / 1.3 s | 0.86 |
| WebGPU q8f16 | 8.5 s | broken: "Sure." came out as 4.0 s of audio in 16.9 s; the run did not finish in 10 min | - |

Native CPU for comparison (Node, onnxruntime-node, all cores; not a plan option, the server stays ML-free): q8 load 6.2 s, warm RTF 3.06; fp32 load 5.5 s, "Sure." in 1.3 s, warm RTF 1.04.

Loading the two misaki dictionaries (6 MB of JSON, fetch and parse) took 0.6-2.3 s of the load times above.

Not measured: multi-threaded WASM (with COOP/COEP headers the page hung at model load; not looked into, and the product would need those headers anyway); headless Edge (hung at the first run); macOS. Nobody has listened to the output yet: audio lengths match the text, but the owner should play a few sentences on the page.

### What it means

- **Kokoro on WASM: no-go.** RTF 4-8 here; the plan's estimate (0.5-1.5) was far off. Even native CPU only reaches real time on this laptop.
- **Kokoro on WebGPU fp16: go, with a check.** Real time or a little better on a weak integrated GPU, so likely much better on newer GPUs (HeadTTS: 0.3 on an M2). fp16 beats fp32 on load and speed. q8f16 must not be used on WebGPU.
- **Cold start is the risk.** The first inference after load once took 11 s (shader compile), once 2.2 s. Phase 1 should speak a short throwaway sentence right after load.
- **Default stays the browser voice** (decision 2). Offer the Kokoro download only when WebGPU is there; measure the warm RTF on first use and fall back to the browser voice above about 0.9.

### G2P and code

- English phonemes come from misaki's US dictionaries through a port of misaki's lexicon code (`src/shared/kokoroG2p.ts`): stems (-s, -ed, -ing), stress, "the/to/a" by the next sound, number words. Text clean-up (money, times, years, decimals) is ported from kokoro-js (`src/shared/kokoroText.ts`). No eSpeak NG, nothing GPL. The phonemes for the test reply look right.
- Without spaCy there are no part-of-speech tags: "read" is always "reed", "I" is always the pronoun. Words not in the dictionaries are spelled letter by letter and listed by the page ("Kubernetes" was the one miss in a short test). Phase 1 should add a small Got6 word list for tool names (Kubernetes, kubectl, pnpm, ...).
- Token ids come from the model's own `tokenizer.json` vocabulary (`src/shared/kokoroTokens.ts`); no transformers.js tokenizer is used. `spokenText()` and `splitSentences()` are in `src/shared/spokenText.ts`. All have tests.
- transformers.js 4.3.2 runs Kokoro as is. It has no `q8f16` dtype; the spike loads that file with `model_file_name`. No new npm dependency.

### Pinned files (for `voiceManifest.ts`)

Hugging Face `onnx-community/Kokoro-82M-v1.0-ONNX` at `1939ad2a8e416c0acfeecc08a694d14ef25f2231` (Apache-2.0):

| File | Size | sha256 |
|---|---|---|
| `config.json` | 44 | `df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f` |
| `tokenizer.json` | 3497 | `77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34` |
| `tokenizer_config.json` | 113 | `be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20` |
| `onnx/model.onnx` (fp32) | 325532232 | `8fbea51ea711f2af382e88c833d9e288c6dc82ce5e98421ea61c058ce21a34cb` |
| `onnx/model_fp16.onnx` | 163234740 | `ba4527a874b42b21e35f468c10d326fdff3c7fc8cac1f85e9eb6c0dfc35c334a` |
| `onnx/model_quantized.onnx` (q8) | 92361116 | `fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478` |
| `onnx/model_q8f16.onnx` | 86033585 | `04c658aec1b6008857c2ad10f8c589d4180d0ec427e7e6118ceb487e215c3cd0` |
| `voices/af_heart.bin` | 522240 | `d583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b` |
| `voices/am_michael.bin` | 522240 | `1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1` |

`hexgrad/misaki` on GitHub at `fba1236595f2d2bf21d414ba6e57d25256afada3` (Apache-2.0), `misaki/data/`:

| File | Size | sha256 |
|---|---|---|
| `us_gold.json` | 3000469 | `dc414872a49a28ae6c141463d502fd945f3b2fde040484fdc47d00cc4612686f` |
| `us_silver.json` | 3099517 | `de8f67be911bb6c659187b4a65fd966b6a30e56350e0f790d763210b053ac475` |

The dictionaries come from raw.githubusercontent.com, a second download host for `voiceModels.ts`. Another option: ship them compacted (one line each, about 5 MB) in the package; they are Apache-2.0.

### Live model switch (`set_model`)

Not run; checked by reading only. The installed `claude` 2.1.345 binary carries the control-protocol schema, which says: set_model "Sets the model to use for subsequent conversation turns ... Omitted, null, or 'default' resets to the session default model"; "Success payload answering set_model. Hosts other than `claude -p` acknowledge with no payload" (so `claude -p` answers with the model now in use); a model-change source "sdk: headless set_model (SDK, Remote Control, IDE)"; and refusal codes (`invalid_request`, `catalog_unknown`, `not_found`, `restricted_by_org`, `unavailable_for_account`, `not_offered`). The Agent SDK's `setModel()` sends it as a `control_request` on stdin in streaming-input mode, which is how Got6 runs the lead. `claude --help` does not mention it. So a live `claude -p --input-format stream-json` run very likely accepts it. Phase 4: teach `fake-claude.mjs` to answer `set_model`, handle a refusal, and check once by hand with a real lead.

### How to run it

```bash
npx tsx scripts/kokoroSpike/download.ts <folder outside the repo>   # about 680 MB, checked by sha256
npx tsx scripts/kokoroSpike/serve.ts <folder>                       # then open http://localhost:5199/dev/kokoro-spike.html
npx tsx scripts/kokoroSpike/measure.ts <folder> --browser <path to chrome.exe> [--runs webgpu:fp16,wasm:q8] [--headed]
npx tsx scripts/kokoroSpike/measureNode.ts <folder> fp32            # native CPU, for comparison
```

The page takes runs as `device:dtype` (`webgpu` or `wasm`; `fp32`, `fp16`, `q8`, `q8f16`), can play the audio, and lists words that were spelled out. Only the spike's Vite server serves it; the app never loads it and the build leaves it out.

## Phase 1 notes (2026-12-11)

Built as decided: English Kokoro without eSpeak NG, browser voice by default, Kokoro only on WebGPU.

- **Changed after trying it (owner, 2026-12-12):** the "Speak the lead's replies" switch (`speakOn`) and auto-speaking each new reply are gone. Each lead reply has a Read aloud button, always; auto-speak moves to phase 2 Talk mode. A saved `speakOn` is an unknown setting now and is skipped on load. The notes below are as changed.
- **Settings > Voice** (was Voice input): a "Read aloud" section, always shown: voice engine Browser voice (default) / Kokoro (setting `speakEngine`), Kokoro download with its size, Kokoro voice (`af_heart`, `am_michael`), browser voice (local voices only), "Allow online voices" (off), Play a sample. Voice picks and the online switch are per browser (`web/src/speakPrefs.ts`).
- **Nothing runs until play.** Until a Read aloud button is clicked the page starts no worker, downloads nothing, plays nothing and makes no new request (it learns the chosen voice from settings it fetched anyway, `web/src/settingsFeed.ts`; a click asks once if it does not know yet). Kokoro loads on the first click. `wasm-unsafe-eval` is added only for voice input or when Kokoro is the chosen voice (`speechRuntimeOn` in `src/shared/got6Settings.ts`); choosing it reloads the page. With the browser voice (the default) the page keeps the strict policy.
- **Lead page**: a Read aloud button on each lead reply (Stop while it reads). It uses the chosen voice. Esc or Stop ends speech only.
- **Kokoro**: `KOKORO_MODELS` in `voiceManifest.ts` (fp16 164 MB, fp32 327 MB; both voices), downloaded by the server like Whisper, only while Kokoro is the chosen voice. `web/src/ttsWorker.ts` runs it on WebGPU only (fp16 with `shader-f16`, else fp32), via the same transformers.js and `/ort/` files. After loading it says a short sentence unplayed, then times two typical sentences; above 0.9 seconds of work per second of speech the browser voice reads and Settings says why, with "Check again" and "Use Kokoro anyway" (a per-browser override, `kokoroAnyway` in `speakPrefs.ts`, never on by default; "Check again" and switching engines clear it, and Settings shows it with a way back). Long sentences are cut at a comma near the middle for Kokoro (`kokoroPieces`), and two pieces are made ahead while one plays. Replies mostly in another script (Greek, Cyrillic, ...) go to a browser voice of that language.
- **Dictionaries** ship in the package: `web/public/voice/us_gold.json` and `us_silver.json`, compacted by `scripts/misakiData.ts` from the pinned commit (5.4 MB, about 1.4 MB in the npm tarball), with misaki's licence and a NOTICE next to them.
- **Word list** (`src/shared/voiceWords.ts`): respellings for every voice (npm, pnpm, PR, CI, kubectl, stdout, README, Node.js) and Kokoro phonemes for words the dictionaries miss or spell (Kubernetes, config, worktree, JSON, YAML, ...).
- **Checked by hand** on the phase 0 laptop (Intel UHD 620, Chrome 158, headed, over CDP), with a stand-in `claude` that gives a canned reply: off by default shows nothing and keeps the strict policy; on with the browser voice, a new reply was read by a local Microsoft voice sentence by sentence, the button and Esc stopped it; Kokoro chosen reloaded the page with `wasm-unsafe-eval`, downloaded through the server from Hugging Face (fp16, checked), loaded, and measured 0.93 to 1.02, so it fell back to the browser voice with the reason in Settings. With "Use Kokoro anyway", Kokoro read a new reply (five pieces, 24 kHz): one 3.8 s pause after the first short sentence, then none; before cutting and making two ahead the same reply had pauses of 6.8 s and 1.8 s. Turning the switch off removed the buttons and the looser policy.
- **Not done**: no speed slider; no voice-per-language picker beyond Automatic; Kokoro voices are US only; the Settings sample is English. The Kokoro worker bundles its own copy of the transformers.js glue (about 0.5 MB more JS in `dist/web`; the wasm runtime is still one copy).

## Phase 2 notes (2026-12-12)

- **Built, as a beta**: Settings > Voice > Talk mode (beta), off by default, needs voice input on. The Talk button is in the lead's message box and on the empty Lead page. The loop is `talkLoop.ts`; pause detection is loudness on an `AnalyserNode` that follows the room's noise (`pauseDetect.ts`); half-duplex with echoCancellation on; one tap or Esc stops it; unsent words go into the box.
- **Which answer**: the engine's `prompt` returns which turn answers the message. Claude leads match it by message id (each message goes with a uuid that Claude Code echoes on the turn that answers it, also when it picks the message up mid-turn). Other kinds, and Claude versions that echo nothing, count turns; if the run stays quiet for 8 s after a turn while a message still waits (the agent folded it into that turn), Talk reads nothing for it and the count is right again. Known gap in counting only: a second message sent within those 8 s can still be one turn off. The last 5 ended turns are kept, so a late poll still finds its reply.
- **First sentence early**: Claude leads stream their text with `--include-partial-messages` (only while Talk is on, from the lead's next run start). Other kinds are read at turn end. The page polls `GET /api/lead/talk` every 300 ms.
- **Measured** (headless Chrome, fake mic, stand-in `claude` with 1.5 s to first token, tiny Whisper on WebGPU): warm turn about 4.1 s from end of speech to first sound (transcribe 1.2 s, lead first sentence 2.8 s, voice under 0.1 s with no real audio); the first turn adds about 6 s to load Whisper. A real lead adds its own time to first token.
- **Not done**: phase 3 (tool refusal, "Turn this into a plan"), non-English talk, the Talking chip in the header, the large ring.

## Talk overlay (owner, 2026-12-14)

The owner wants Talk to feel like a phone-app voice mode: one switch, a full overlay, live words, a faster reply. Four steps, each its own PR.

1. **Settings keeps its section across the voice reload** (`web/src/settingsSection.ts`). Turning voice on still reloads the page for the speech runtime's policy; it used to land on General.
2. **One switch.** Settings > Voice shows one Talk mode switch (`TalkSetup.tsx`, logic in `talkSetupView.ts`). On saves `talkOn`, then `voiceOn` (that save reloads), then downloads the speech model by itself. Voice input, Read aloud and the talk timings are under Advanced.
3. **The overlay** (`TalkOverlay.tsx`, logic in `talkOverlayView.ts`). While Talk runs, a full overlay covers the chat: the state as a large orb, the owner's words, the lead's answer as it is handed to the voice, and End. Esc and End stop it as before; unsent words still go into the box.
4. **Live words, a quicker send, barge-in.** While listening, Whisper writes down the audio so far about once a second (`peek()` on the recorder keeps raw samples through a `ScriptProcessorNode`, so the page policy is unchanged; `pcm.ts` brings them to 16 kHz) and the overlay shows the words. The pause that sends is 0.7 s (was 0.9 s). While the voice plays, a second mic watch (`bargeIn.ts`) learns how loud the voice is on the mic for 0.6 s, then speech well above that, held 0.35 s, stops the voice and Talk listens again. Not checked yet on real speakers: echo on loud laptop speakers may still interrupt; headphones are safe. Not done: a voice detector model (Silero VAD), pushing replies instead of polling, a cloud voice.
- **Talk button** (owner, 2026-12-14): a round icon button just left of Send, in the lead's chat and on the empty Lead page, since talking is another way to message the lead.
