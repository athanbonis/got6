import { useEffect, useRef, useState } from "react"
import { foundKey } from "../../src/shared/foundProjects.js"
import type { AvatarChoice } from "../../src/shared/avatars.js"
import { EMPTY_PROGRESS, newSteps, type SetupProgress, type SetupStep } from "../../src/shared/firstRun.js"
import { saveDisplayName } from "./api.js"
import { customThemeById, useCustomThemes } from "./customThemesStore.js"
import { Dialog } from "./Dialog.js"
import { leaveAction, shownSteps } from "./firstRun.js"
import { makeLabel, resumeLine } from "./projectsView.js"
import { fetchHooks, fetchSetup, finishSetup, saveStep, skipAllSetup, skipNewSetup } from "./setupApi.js"
import { SetupCleanup, type HooksFound } from "./SetupCleanup.js"
import { SetupExtras } from "./SetupExtras.js"
import { Spinner } from "./SetupParts.js"
import { SetupProjects } from "./SetupProjects.js"
import { displayNameProblem, isDarkTheme } from "./setupSummary.js"
import { SetupTools } from "./SetupTools.js"
import { SetupYou } from "./SetupYou.js"
import { readTheme } from "./theme.js"
import { useSettings } from "./useSettings.js"
import { useSetupProjects } from "./useSetupProjects.js"
import { reloadForVoice, settingNow } from "./welcomeExtras.js"

interface SetupDialogProps {
  me: { displayName: string; avatar: AvatarChoice | null }
  // The profile changed; the app reloads its state.
  onChanged: () => void
  // Finishing setup lands here: the Lead page.
  onOpenLead: () => void
  onClose: () => void
  // Opened by itself after an update: only what is new since the last finish.
  auto?: boolean
}

// The main button rests this long after its meaning changed, so a press meant for "Finish" never makes spaces.
const REST_MS = 700
// Leaving waits for its save at most this long.
const LEAVE_MS = 3000

const within = (work: Promise<unknown>): Promise<unknown> => Promise.race([work, new Promise((resolve) => setTimeout(resolve, LEAVE_MS))])

function saveLeave(action: ReturnType<typeof leaveAction>): Promise<unknown> {
  if (action.save === "nothing") return Promise.resolve()
  return action.save === "all" ? skipAllSetup(action.steps) : skipNewSetup(action.steps)
}

function useSystemDark(): boolean {
  const [dark, setDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches)
  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)")
    const onChange = (): void => setDark(query.matches)
    query.addEventListener("change", onChange)
    return () => query.removeEventListener("change", onChange)
  }, [])
  return dark
}

// Takes the first focus, so a stray Enter does not press "Not now".
function Title() {
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => title.current?.focus(), [])
  return (
    <h2 ref={title} tabIndex={-1}>
      Set up Got6
    </h2>
  )
}

// Setup on one page. Nothing is made, approved or finished before the main button; "Not now", Esc and a click outside
// all leave the same way.
export function SetupDialog({ me, onChanged, onOpenLead, onClose, auto = false }: SetupDialogProps) {
  const [progress, setProgress] = useState<SetupProgress | null>(null)
  const [hooks, setHooks] = useState<HooksFound | null>(null)
  // Fixed once progress is read: later saves must not change what shows.
  const [only, setOnly] = useState<SetupStep[] | null>(null)
  const [cleaned, setCleaned] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [name, setName] = useState(me.displayName)
  const [nameError, setNameError] = useState<string | null>(null)
  const [youOpen, setYouOpen] = useState(false)
  const [focusName, setFocusName] = useState(0)
  const [picking, setPicking] = useState(false)
  const [focusRow, setFocusRow] = useState<{ key: string; what: "resume" | "name" } | null>(null)
  const [saving, setSaving] = useState(false)
  const settings = useSettings()
  const systemDark = useSystemDark()
  useCustomThemes()
  const dark = isDarkTheme(settings.view === null ? readTheme() : settingNow(settings.view, "theme").value, customThemeById, systemDark)

  useEffect(() => {
    void fetchSetup().then((view) => {
      const read = view?.progress ?? EMPTY_PROGRESS
      setOnly(auto && read.finished ? newSteps(read) : null)
      setProgress(read)
    })
    void fetchHooks().then((found) => setHooks(found ?? { view: { state: "unknown", items: [] }, manual: true }))
  }, [auto])

  const steps = progress === null ? [] : shownSteps({ hooks: hooks?.view.state ?? "unknown", only })
  const has = (step: SetupStep): boolean => steps.includes(step)
  const showYou = has("you") || has("look")
  const projects = useSetupProjects(has("projects"))
  const making = projects.phase === "making"

  // Voice as it was when Setup opened; turned on here, the page reloads on leaving for the speech runtime's policy.
  // Never while spaces are being made: a reload would stop them.
  const voiceAtOpen = useRef<boolean | null>(null)
  if (voiceAtOpen.current === null && settings.view !== null) voiceAtOpen.current = settingNow(settings.view, "voiceOn").value === true
  const reload = !projects.busy && reloadForVoice(voiceAtOpen.current, settingNow(settings.view, "voiceOn").value === true)

  // settled: finished or skipped, so nothing more is saved. gone: the owner left. Both stay true.
  const settled = useRef(false)
  const gone = useRef(false)
  const pressed = useRef(false)
  const finishing = useRef<Promise<unknown>>(Promise.resolve())
  const closeState = useRef({ only, progress, steps })
  closeState.current = { only, progress, steps }
  // For a close that did not come through leave(), like the app going to another page.
  useEffect(
    () => () => {
      void saveLeave(leaveAction({ ...closeState.current, settled: settled.current }))
    },
    [],
  )

  const leave = async (): Promise<void> => {
    if (gone.current) return
    gone.current = true
    const action = leaveAction({ only, progress, steps, settled: settled.current })
    // A typed name is kept, also when Setup is left.
    const typed = name.trim()
    const keepName = showYou && !settled.current && typed !== me.displayName && displayNameProblem(typed) === null
    settled.current = true
    const keep = keepName ? saveDisplayName(typed).then(onChanged) : Promise.resolve()
    await within(Promise.all([saveLeave(action), keep, finishing.current]))
    onClose()
    if (reload) window.location.reload()
  }
  const leaveNow = useRef(leave)
  leaveNow.current = leave

  const openLead = async (): Promise<void> => {
    if (gone.current) return
    gone.current = true
    await within(finishing.current)
    onOpenLead()
    if (reload) setTimeout(() => window.location.reload(), 0)
  }

  // Esc belongs to the dialog on top: the avatar picker, then Setup. Caught before the app's own Esc.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.isComposing) return
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]')
      const top = dialogs[dialogs.length - 1]
      if (!picking && top?.querySelector(".setup-frame") == null) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (picking) setPicking(false)
      else void leaveNow.current()
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [picking])

  const saveDone = async (): Promise<void> => {
    let ok = true
    for (const step of steps) if ((await saveStep(step, step === "hooks" && !cleaned ? "skipped" : "done")) === null) ok = false
    if ((await finishSetup()) === null) ok = false
    setSaveFailed(!ok)
  }
  const settle = (): void => {
    settled.current = true
    finishing.current = saveDone()
  }

  // Opened by itself for something this desk turns out not to have: finished at once.
  const nothingToShow = progress !== null && hooks !== null && steps.length === 0
  useEffect(() => {
    if (!nothingToShow || settled.current) return
    settle()
    void openLead()
  }, [nothingToShow])

  // The phase the main button's words belong to; until it catches up, a press does nothing.
  const [restedPhase, setRestedPhase] = useState(projects.phase)
  useEffect(() => {
    const timer = setTimeout(() => setRestedPhase(projects.phase), REST_MS)
    return () => clearTimeout(timer)
  }, [projects.phase])
  // Still looking with nothing ticked: finishing now would leave the projects unseen. "Not now" still leaves.
  const looking = has("projects") && projects.phase === "looking"
  const resting = restedPhase !== projects.phase || saving || progress === null || (looking && projects.picked.length === 0)

  const badYou = (text: string): void => {
    setNameError(text)
    setYouOpen(true)
    setFocusName((count) => count + 1)
  }

  const press = async (): Promise<void> => {
    if (resting || pressed.current) return
    if (making) return openLead()
    const problem = showYou ? displayNameProblem(name) : null
    if (problem !== null) return badYou(problem)
    if (projects.badName !== null) {
      const key = foundKey(projects.badName)
      projects.setOpen([key], true)
      return setFocusRow({ key, what: "name" })
    }
    // What the button counted is what is made, whatever changes while the name saves.
    const plan = projects.plan()
    if (showYou) {
      pressed.current = true
      setSaving(true)
      const saved = await saveDisplayName(name.trim())
      pressed.current = false
      setSaving(false)
      // Left meanwhile: nothing is made.
      if (gone.current) return
      if (!saved.ok) return badYou("Could not save the name.")
      onChanged()
    }
    settle()
    if (plan.length === 0) return openLead()
    projects.make(plan)
  }

  const resuming = making ? [] : projects.resuming
  const note = resumeLine(resuming.map(projects.nameOf))
  return (
    <Dialog label="Set up Got6" size="wide" onClose={() => void leave()}>
      <div className="setup-frame">
        <header className="setup-head">
          <Title />
          {!making && (
            <button type="button" className="btn" onClick={() => void leave()}>
              Not now
            </button>
          )}
        </header>
        <div className="setup-body">
          {steps.length === 0 && (
            <p className="muted small setup-waiting" role="status">
              <Spinner />
              Opening setup…
            </p>
          )}
          {has("checks") && <SetupTools dark={dark} />}
          {has("projects") && <SetupProjects projects={projects} dark={dark} focusRow={focusRow} />}
          {showYou && (
            <SetupYou
              me={me}
              name={name}
              error={nameError}
              onName={(next) => {
                setName(next)
                setNameError(null)
              }}
              open={youOpen}
              onOpen={setYouOpen}
              focusName={focusName}
              picking={picking}
              onPicking={setPicking}
              onChanged={onChanged}
              settings={settings}
            />
          )}
          {has("extras") && <SetupExtras settings={settings} />}
          {has("hooks") && hooks !== null && <SetupCleanup found={hooks} onCleaned={() => setCleaned(true)} />}
        </div>
        <footer className="setup-foot">
          <div className="setup-foot-note">
            {note !== null && (
              <p className="muted small">
                <span role="status">{note}</span>{" "}
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    const keys = resuming.map(foundKey)
                    const [first] = keys
                    projects.setOpen(keys, true)
                    if (first !== undefined) setFocusRow({ key: first, what: "resume" })
                  }}
                >
                  Review
                </button>
              </p>
            )}
            {settings.failed !== null && (
              <p className="inline-error" role="alert">
                {settings.failed.text}
              </p>
            )}
            {saveFailed && (
              <p className="inline-error" role="alert">
                Could not save that Setup is done; it may open again next time.
              </p>
            )}
          </div>
          <button type="button" className="btn send setup-main" aria-disabled={resting || undefined} onClick={() => void press()}>
            {saving ? "Saving…" : making ? "Go to Lead" : makeLabel(projects.picked.length, looking)}
          </button>
        </footer>
      </div>
    </Dialog>
  )
}
