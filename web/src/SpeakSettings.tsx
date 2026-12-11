import { useEffect, useState } from "react"
import { KOKORO_MODELS, KOKORO_VOICES, kokoroModelIdFor, voiceModelById, voiceModelMegabytes } from "../../src/shared/voiceManifest.js"
import { ensureKokoro, gpuInfo, speakReply, stopAllSpeech, stopKokoro, stopSpeech, useSpeechStatus } from "./speech.js"
import { kokoroDtype, kokoroNote, onlineVoiceNote, usableVoices, type BrowserVoice, type GpuInfo } from "./speechChoice.js"
import { KOKORO_VOICE_LABELS, readSpeakPrefs, saveSpeakPrefs, useSpeakPrefs } from "./speakPrefs.js"
import { VoiceModelDownload } from "./VoiceModelDownload.js"
import { deleteDownload, fetchDownloadStatus } from "./voiceDownload.js"
import { saveVoiceServer, useVoiceServer } from "./voiceServer.js"

const SAMPLE = "Hi, I'm your lead. I started two agents on the login bug; the first PR is ready for review."
const SAMPLE_ID = "settings-sample"

function useBrowserVoices(on: boolean): BrowserVoice[] {
  const [voices, setVoices] = useState<BrowserVoice[]>([])
  useEffect(() => {
    if (!on || typeof speechSynthesis === "undefined") return
    const read = (): void => setVoices(speechSynthesis.getVoices().map((voice) => ({ name: voice.name, lang: voice.lang, voiceURI: voice.voiceURI, localService: voice.localService, default: voice.default })))
    read()
    speechSynthesis.addEventListener("voiceschanged", read)
    return () => speechSynthesis.removeEventListener("voiceschanged", read)
  }, [on])
  return voices
}

// Settings > Voice, "Speak": off by default. While off, only this switch shows and nothing else runs.
export function SpeakSettings() {
  const server = useVoiceServer()
  const prefs = useSpeakPrefs()
  const speech = useSpeechStatus()
  const on = server.speakOn
  const kokoro = server.speakEngine === "kokoro"
  const [gpu, setGpu] = useState<GpuInfo | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [files, setFiles] = useState(false)
  const voices = useBrowserVoices(on)

  useEffect(() => {
    if (on) void gpuInfo().then(setGpu)
  }, [on])
  const dtype = gpu === null ? null : kokoroDtype(gpu)
  const modelId = kokoroModelIdFor(dtype ?? "fp16")
  const entry = voiceModelById(modelId)
  const megabytes = entry === null ? 0 : voiceModelMegabytes(entry)
  useEffect(() => {
    if (on && kokoro) void fetchDownloadStatus(modelId).then((found) => setFiles(found?.phase === "ready"))
  }, [on, kokoro, modelId, speech.kokoro.phase])

  const save = (id: "speakOn" | "speakEngine", value: boolean | "browser" | "kokoro"): void => {
    setNote(null)
    if (id === "speakOn" && value === false) stopAllSpeech()
    if (id === "speakEngine") {
      stopKokoro()
      setAnyway(false)
    }
    void saveVoiceServer(id, value).then((ok) => {
      if (!ok) setNote("Could not save. Try again.")
      else if (id !== "speakOn" || value === true) void ensureKokoro()
    })
  }
  const removeKokoro = async (): Promise<void> => {
    stopKokoro()
    const done = (await Promise.all(KOKORO_MODELS.map((model) => deleteDownload(model.id)))).every(Boolean)
    setFiles(!done)
    setNote(done ? "The Kokoro voice files are deleted." : "Could not delete the Kokoro files. Try again.")
  }
  const setAnyway = (on: boolean): void => saveSpeakPrefs({ ...readSpeakPrefs(), kokoroAnyway: on })
  const slow = speech.kokoro.phase === "slow"
  const shown = usableVoices(voices, prefs.allowOnline)
  const sampling = speech.speakingId === SAMPLE_ID

  return (
    <div className="card" id="settings-row-speakOn">
      <div className="row">
        <div>
          <span className="name">Speak the lead's replies</span>
        </div>
        <div className="ctl">
          <span className="seg" role="group" aria-label="Speak the lead's replies">
            <button type="button" aria-pressed={!on} onClick={() => save("speakOn", false)}>
              Off
            </button>
            <button type="button" aria-pressed={on} onClick={() => save("speakOn", true)}>
              On
            </button>
          </span>
        </div>
        <div className="desc">Reads each new reply from the lead aloud, and adds a Read aloud button to its replies. Esc stops the speech. With this computer's voices, text and audio stay on this computer.</div>
      </div>
      {on && (
        <>
          <div className="row">
            <div>
              <span className="name">Voice engine</span>
            </div>
            <div className="ctl">
              <span className="seg" role="group" aria-label="Voice engine">
                <button type="button" aria-pressed={!kokoro} onClick={() => save("speakEngine", "browser")}>
                  Browser voice
                </button>
                <button type="button" aria-pressed={kokoro} disabled={!kokoro && gpu !== null && dtype === null} onClick={() => save("speakEngine", "kokoro")}>
                  Kokoro
                </button>
              </span>
            </div>
            <div className="desc">
              Browser voice: this computer's own voices, instant. Kokoro: a more natural voice that runs on this computer's graphics card (WebGPU), English only; other languages use the browser voice. One download, about {megabytes} MB.
              {gpu !== null && dtype === null && " This browser has no WebGPU, so Kokoro is not offered."}
            </div>
          </div>
          {kokoro && (
            <>
              <div className="row">
                <div className="desc">
                  <VoiceModelDownload modelId={modelId} megabytes={megabytes} onReady={() => void ensureKokoro().then(() => setFiles(true))} />
                  {kokoroNote(speech.kokoro, prefs.kokoroAnyway) !== null && <p className="muted small">{kokoroNote(speech.kokoro, prefs.kokoroAnyway)}</p>}
                  {slow && !prefs.kokoroAnyway && <p className="muted small">"Use Kokoro anyway" reads with Kokoro all the same; it may pause between sentences on this computer.</p>}
                </div>
                <div className="ctl">
                  {(speech.kokoro.phase === "slow" || speech.kokoro.phase === "failed") && (
                    <button
                      type="button"
                      className="reset"
                      onClick={() => {
                        setAnyway(false)
                        stopKokoro()
                        void ensureKokoro()
                      }}
                    >
                      Check again
                    </button>
                  )}{" "}
                  {slow && !prefs.kokoroAnyway && (
                    <button type="button" className="reset" onClick={() => setAnyway(true)}>
                      Use Kokoro anyway
                    </button>
                  )}
                  {slow && prefs.kokoroAnyway && (
                    <button type="button" className="reset" onClick={() => setAnyway(false)}>
                      Use the browser voice instead
                    </button>
                  )}{" "}
                  {files && (
                    <button type="button" className="reset" onClick={() => void removeKokoro()}>
                      Delete files
                    </button>
                  )}
                </div>
              </div>
              <div className="row">
                <div>
                  <span className="name">Kokoro voice</span>
                </div>
                <div className="ctl">
                  <span className="seg" role="group" aria-label="Kokoro voice">
                    {KOKORO_VOICES.map((voice) => (
                      <button key={voice} type="button" aria-pressed={prefs.kokoroVoice === voice} onClick={() => saveSpeakPrefs({ ...readSpeakPrefs(), kokoroVoice: voice })}>
                        {KOKORO_VOICE_LABELS[voice]}
                      </button>
                    ))}
                  </span>
                </div>
              </div>
            </>
          )}
          <div className="row">
            <div>
              <span className="name">Browser voice</span>
            </div>
            <div className="ctl">
              <select aria-label="Browser voice" value={prefs.browserVoice ?? ""} onChange={(event) => saveSpeakPrefs({ ...readSpeakPrefs(), browserVoice: event.target.value === "" ? null : event.target.value })}>
                <option value="">Automatic</option>
                {shown.map((voice) => (
                  <option key={voice.voiceURI} value={voice.voiceURI}>
                    {voice.name} ({voice.lang}){onlineVoiceNote(voice) === null ? "" : `, ${onlineVoiceNote(voice)}`}
                  </option>
                ))}
              </select>
            </div>
            <div className="desc">{kokoro ? "Reads when Kokoro can't, and replies in other languages." : "Automatic picks a voice on this computer in the reply's language."}{shown.length === 0 && voices.length > 0 && " This browser has no voices on this computer; allow online voices or use Kokoro."}</div>
          </div>
          <div className="row">
            <div>
              <span className="name">Allow online voices</span>
            </div>
            <div className="ctl">
              <span className="seg" role="group" aria-label="Allow online voices">
                <button type="button" aria-pressed={!prefs.allowOnline} onClick={() => saveSpeakPrefs({ ...readSpeakPrefs(), allowOnline: false })}>
                  Off
                </button>
                <button type="button" aria-pressed={prefs.allowOnline} onClick={() => saveSpeakPrefs({ ...readSpeakPrefs(), allowOnline: true })}>
                  On
                </button>
              </span>
            </div>
            <div className="desc">Off by default. Online browser voices send the text they read to Google (Chrome) or Microsoft (Edge).</div>
          </div>
          <div className="row">
            <div className="ctl">
              <button type="button" className="btn" onClick={() => (sampling ? stopSpeech() : void speakReply(SAMPLE_ID, SAMPLE))}>
                {sampling ? "Stop" : "Play a sample"}
              </button>
            </div>
            {speech.problem !== null && <div className="desc">{speech.problem}</div>}
          </div>
        </>
      )}
      {note !== null && (
        <p className="muted small" role="status">
          {note}
        </p>
      )}
    </div>
  )
}
