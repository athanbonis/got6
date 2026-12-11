# Voice mode for the lead: plan (#20, 0.6.0)

Design only. Nothing here is built yet. Numbers marked "est." are estimates to check in phase 0.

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
1. **Read replies aloud** (M, ~1 week). Settings > Voice: "Speak the lead's replies" (off). Kokoro download in the manifest; `ttsWorker.ts`; `spokenText()`, `splitSentences()`; a speaker button on each lead reply and an auto-speak switch; browser voice fallback with local-only filter. Docs: architecture (worker, files in `voice-models/`), invariants (audio and text stay on the computer unless an online voice is chosen).
2. **Talk loop** (M, ~1 week). "Talk" button on the Lead page; `talkLoop.ts` state machine; energy pause detection; half-duplex; tap/Esc stop; faster polling while waiting. Messages sent this way are normal lead messages (stored, searchable).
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
  - Speak: "Speak the lead's replies" (off by default). Voice: "Got6 voice (Kokoro, on this computer, 86 MB)" with Download, or "This computer's voices" (local list). An "Allow online voices (they send text to Google or Microsoft)" switch, off by default. A voice picker with a Play sample button. Speed slider (0.8-1.4x).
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
