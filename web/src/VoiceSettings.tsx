import { useEffect, useState } from "react"
import { ensureVoiceModel, hasWebGpu, onPhone, removeVoiceModel, stopVoice, useVoiceStatus } from "./voiceEngine.js"
import { VoiceModelDownload } from "./VoiceModelDownload.js"
import { deleteQuestion, downloadNote, fetchDownloadStatus } from "./voiceDownload.js"
import { chooseModel } from "./voiceModel.js"
import { LANGUAGES, useVoicePrefs, type ModelPref, type VoicePrefs } from "./voicePrefs.js"

const MODELS: readonly { value: ModelPref; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "large", label: "Larger" },
  { value: "small", label: "Smaller" },
]

// Voice input: off by default, runs in this browser, audio never leaves the computer.
export function VoiceSettings() {
  const [prefs, save] = useVoicePrefs()
  const status = useVoiceStatus()
  const [gpu, setGpu] = useState(false)
  // The chosen model is downloaded on this computer.
  const [files, setFiles] = useState(false)
  // Asked once voice is turned off and model files are still there.
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  const model = chooseModel(prefs.model, gpu, onPhone())
  const refreshFiles = (): Promise<boolean> => fetchDownloadStatus(model.manifestId).then((found) => found?.phase === "ready")
  useEffect(() => {
    void hasWebGpu().then(setGpu)
  }, [])
  useEffect(() => {
    void fetchDownloadStatus(model.manifestId).then((found) => setFiles(found?.phase === "ready"))
  }, [model.manifestId, status.phase])
  // Voice on, back from the reload and the model already downloaded: load it now, so the first press is not slow.
  useEffect(() => {
    if (prefs.on && status.phase === "idle") void ensureVoiceModel(prefs)
  }, [prefs, status.phase])

  const choose = (next: VoicePrefs): void => {
    void save(next)
    setNote(null)
    // A different model that is already downloaded loads now, so the first press is not slow.
    if (next.on && next.model !== prefs.model) void ensureVoiceModel(next)
  }
  // Saved as a Got6 setting; the page reloads to get the policy the speech runtime needs. The download is a button.
  const turnOn = (): void => {
    setNote(null)
    void save({ ...prefs, on: true }).then((ok) => {
      if (!ok) setNote("Could not turn voice on. Try again.")
    })
  }
  const turnOff = (): void => {
    void save({ ...prefs, on: false }).then((ok) => {
      if (!ok) setNote("Could not turn voice off. Try again.")
    })
    stopVoice()
    void refreshFiles().then((exist) => {
      setFiles(exist)
      setAsking(exist)
    })
  }
  const remove = async (): Promise<void> => {
    const done = await removeVoiceModel()
    setAsking(false)
    setFiles(!done && files)
    setNote(done ? "The voice model files are deleted." : "Could not delete the model files. Try again.")
  }

  return (
    <div className="card" id="settings-row-voice">
      <div className="row">
        <div>
          <span className="name">Voice input</span>
        </div>
        <div className="ctl">
          <span className="seg" role="group" aria-label="Voice input">
            <button type="button" aria-pressed={!prefs.on} onClick={turnOff}>
              Off
            </button>
            <button type="button" aria-pressed={prefs.on} onClick={turnOn}>
              On
            </button>
          </span>
        </div>
        <div className="desc">Hold the mic, or click it, to talk. The text lands in the box; you press Send. {downloadNote(model.megabytes)}</div>
      </div>
      {prefs.on && (
        <>
          <div className="row">
            <div>
              <span className="name">Model</span>
            </div>
            <div className="ctl">
              <span className="seg" role="group" aria-label="Voice model">
                {MODELS.map((choice) => (
                  <button key={choice.value} type="button" aria-pressed={prefs.model === choice.value} onClick={() => choose({ ...prefs, model: choice.value })}>
                    {choice.label}
                  </button>
                ))}
              </span>
            </div>
            <div className="desc">
              Auto uses the smaller model on phones; on a computer, the larger one with WebGPU. Pick Larger to use it anyway. Now: {model.size === "large" ? "larger" : "smaller"} ({model.id.split("/")[1]}, {model.device === "webgpu" ? "WebGPU" : "no WebGPU"}), about {model.megabytes} MB, stored on this computer.
            </div>
          </div>
          <div className="row">
            <div>
              <span className="name">Language</span>
            </div>
            <div className="ctl">
              <select aria-label="Voice language" value={prefs.language} onChange={(event) => choose({ ...prefs, language: event.target.value })}>
                {LANGUAGES.map((language) => (
                  <option key={language.code} value={language.code}>
                    {language.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="desc">Automatic works for most speech. Pick one if it guesses wrong.</div>
          </div>
          <div className="row">
            <div className="desc">
              <VoiceModelDownload
                modelId={model.manifestId}
                megabytes={model.megabytes}
                onReady={() => {
                  setFiles(true)
                  void ensureVoiceModel(prefs)
                }}
              />
            </div>
          </div>
        </>
      )}
      {asking && (
        <div className="row" role="alertdialog" aria-label="Delete the voice model">
          <div className="desc">{deleteQuestion(model.megabytes)}</div>
          <div className="ctl">
            <button type="button" className="reset" onClick={() => void remove()}>
              Delete files
            </button>{" "}
            <button type="button" className="reset" onClick={() => setAsking(false)}>
              Keep them
            </button>
          </div>
        </div>
      )}
      {!prefs.on && !asking && files && (
        <div className="row">
          <div className="desc">The voice model files are still stored on this computer ({model.megabytes} MB).</div>
          <div className="ctl">
            <button type="button" className="reset" onClick={() => setAsking(true)}>
              Delete files
            </button>
          </div>
        </div>
      )}
      {note !== null && (
        <p className="muted small" role="status">
          {note}
        </p>
      )}
    </div>
  )
}
