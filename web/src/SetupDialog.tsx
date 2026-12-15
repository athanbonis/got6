import { useEffect, useRef, useState } from "react"
import type { AvatarChoice } from "../../src/shared/avatars.js"
import { EMPTY_PROGRESS, newSteps, withOutcome, type HooksView, type SetupProgress, type SetupStep, type StepOutcome } from "../../src/shared/firstRun.js"
import { Dialog } from "./Dialog.js"
import { currentStep, shownSteps, stepAfter, stepBefore, stepLabel, stepsSkippedOnClose } from "./firstRun.js"
import { GuideDialog } from "./GuideDialog.js"
import { fetchHooks, fetchSetup, finishSetup, saveStep, skipAllSetup, skipNewSetup } from "./setupApi.js"
import { ChecksStep, HooksStep, YouStep } from "./SetupSteps.js"
import { ExtrasStep, LookStep } from "./SetupLookExtras.js"
import { ProjectsStep } from "./SetupProjectsStep.js"
import { useSettings } from "./useSettings.js"
import { reloadForVoice, settingNow } from "./welcomeExtras.js"
// The theme and mode pickers share the Settings page styles.
import "./settingsV2.css"

interface SetupDialogProps {
  me: { displayName: string; avatar: AvatarChoice | null }
  // The profile changed; the app reloads its state.
  onChanged: () => void
  // Finishing setup lands here: the Lead page.
  onOpenLead: () => void
  onClose: () => void
  // Opened by itself after an update: only the steps new since the last finish.
  auto?: boolean
}

type HooksFound = { view: HooksView; manual: boolean }

// Every step can be skipped; progress is saved on the server, so closing resumes where it was.
export function SetupDialog({ me, onChanged, onOpenLead, onClose, auto = false }: SetupDialogProps) {
  const [progress, setProgress] = useState<SetupProgress | null>(null)
  // Read once: which steps show does not change while the clean-up runs.
  const [hooks, setHooks] = useState<HooksFound | null>(null)
  const [step, setStep] = useState<SetupStep | "done" | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  const [guide, setGuide] = useState(false)
  const settings = useSettings()
  // Voice as it was when setup opened; turned on here, the page reloads on close for the speech runtime's policy.
  const voiceAtOpen = useRef<boolean | null>(null)
  if (voiceAtOpen.current === null && settings.view !== null) voiceAtOpen.current = settingNow(settings.view, "voiceOn").value === true
  const close = (): void => {
    onClose()
    if (reloadForVoice(voiceAtOpen.current, settingNow(settings.view, "voiceOn").value === true)) window.location.reload()
  }

  useEffect(() => {
    void fetchSetup().then((view) => setProgress(view?.progress ?? EMPTY_PROGRESS))
    void fetchHooks().then((found) => setHooks(found ?? { view: { state: "unknown", items: [] }, manual: true }))
  }, [])

  // Fixed once progress is read: later saves must not change which steps show.
  const [only, setOnly] = useState<SetupStep[] | null>(null)
  useEffect(() => {
    if (progress !== null) setOnly((kept) => kept ?? (auto && progress.finished ? newSteps(progress) : null))
  }, [progress, auto])
  const steps = shownSteps({ hooks: hooks?.view.state ?? "unknown", only })

  // Every way out (Later, Esc, a click outside) unmounts the dialog; an auto-opened one for new steps then skips them.
  // Set once setup is finished or skipped, so nothing more is saved.
  const settled = useRef(false)
  const closeState = useRef({ auto, only, progress })
  closeState.current = { auto, only, progress }
  useEffect(
    () => () => {
      const skip = stepsSkippedOnClose({ ...closeState.current, settled: settled.current })
      if (skip !== null) void skipNewSetup(skip)
    },
    [],
  )
  const shown = hooks === null ? "wait" : currentStep({ progress, chosen: step, shown: steps })
  const current: SetupStep | "done" | null = shown === "wait" ? null : shown

  const record = async (at: SetupStep, outcome: StepOutcome, after: readonly SetupStep[] = steps): Promise<void> => {
    setProgress(withOutcome(progress ?? EMPTY_PROGRESS, at, outcome))
    setStep(stepAfter(at, after))
    setSaveFailed((await saveStep(at, outcome)) === null)
  }

  // After the last step: setup is finished and the owner lands on the Lead page. Runs once.
  const finishing = useRef(false)
  useEffect(() => {
    if (current !== "done" || finishing.current) return
    finishing.current = true
    settled.current = true
    void finishSetup().then(onOpenLead)
  }, [current, onOpenLead])

  const stepProps = (at: SetupStep) => {
    const before = stepBefore(at, steps)
    return { onDone: () => void record(at, "done"), onSkip: () => void record(at, "skipped"), onBack: before === null ? null : () => setStep(before) }
  }
  // Skip setup: every open step is skipped, defaults stay, and checks run quietly (the app shows a note if one fails).
  const skipSetup = async (): Promise<void> => {
    const saved = await skipAllSetup(steps)
    if (saved === null) return setSaveFailed(true)
    settled.current = true
    close()
  }

  return (
    <Dialog label="Set up Got6" size="wide" onClose={close}>
      <div className="setup-frame">
        <header className="dialog-head setup-head">
          <h2>{current === null ? "Set up Got6" : current === "done" ? "All set" : stepLabel(current, steps)}</h2>
          {current !== "done" && (
            <button type="button" className="btn" onClick={() => void skipSetup()}>
              Skip setup
            </button>
          )}
          <button type="button" className="btn" onClick={close}>
            Later
          </button>
        </header>
        {current !== null && current !== "done" && (
          <ol className="setup-steps" aria-label="Steps">
            {steps.map((at) => (
              <li key={at} className={at === current ? "current" : (progress?.steps[at] ?? "")} aria-current={at === current ? "step" : undefined} />
            ))}
          </ol>
        )}
        <div className="setup-body">
          {saveFailed && (
            <p className="inline-error small" role="alert">
              Could not save progress; this step may show again next time.
            </p>
          )}
          {(current === null || current === "done") && (
            <p className="muted small setup-waiting">
              <span className="setup-spinner" aria-hidden="true" />
              {current === null ? "Opening setup…" : "Opening Lead…"}
            </p>
          )}
          {current === "checks" && <ChecksStep {...stepProps("checks")} onOpenGuide={() => setGuide(true)} />}
          {current === "projects" && <ProjectsStep {...stepProps("projects")} />}
          {current === "you" && <YouStep {...stepProps("you")} me={me} onChanged={onChanged} settings={settings} />}
          {current === "look" && <LookStep {...stepProps("look")} settings={settings} />}
          {current === "extras" && <ExtrasStep {...stepProps("extras")} settings={settings} />}
          {current === "hooks" && <HooksStep {...stepProps("hooks")} initial={hooks} />}
        </div>
      </div>
      {guide && <GuideDialog onClose={() => setGuide(false)} />}
    </Dialog>
  )
}
