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
import { SetupAgentList } from "./SetupAgentList.js"
import { FOOT } from "./setupAgentsText.js"
import { sameWay } from "./setupAgentsData.js"
import { SetupCleanup, type HooksFound } from "./SetupCleanup.js"
import { SetupExtras } from "./SetupExtras.js"
import { Choices, SetupIcon, Spinner } from "./SetupParts.js"
import { SetupProjects } from "./SetupProjects.js"
import { displayNameProblem, isDarkTheme } from "./setupSummary.js"
import { SetupYou } from "./SetupYou.js"
import { readTheme } from "./theme.js"
import { useSetupAgents } from "./useSetupAgents.js"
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
  const agents = useSetupAgents(has("checks"))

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
  // The main button's saves; leaving waits for them, so two writes never cross.
  const pressing = useRef<Promise<unknown>>(Promise.resolve())
  const closeState = useRef({ only, progress, steps, keep: agents.keep })
  closeState.current = { only, progress, steps, keep: agents.keep }
  // Changed picks first, then how Setup was left: both are in one file.
  const keepAndLeave = async (): Promise<void> => {
    const { keep, ...state } = closeState.current
    const action = leaveAction({ ...state, settled: settled.current })
    const open = !settled.current
    settled.current = true
    await pressing.current
    if (open) await keep()
    await saveLeave(action)
  }
  const keepNow = useRef(keepAndLeave)
  keepNow.current = keepAndLeave
  // For a close that did not come through leave(), like the app going to another page.
  useEffect(
    () => () => {
      // Nothing read yet (also React's trial unmount in dev): nothing to save.
      if (closeState.current.progress === null) return
      gone.current = true
      void keepNow.current()
    },
    [],
  )

  const leave = async (): Promise<void> => {
    if (gone.current) return
    gone.current = true
    // A typed name is kept, also when Setup is left.
    const typed = name.trim()
    const keepName = showYou && !settled.current && typed !== me.displayName && displayNameProblem(typed) === null
    const left = keepAndLeave()
    const keep = keepName ? saveDisplayName(typed).then(onChanged) : Promise.resolve()
    await within(Promise.all([left, keep, finishing.current]))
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
  const mainLabel = making ? "Go to Lead" : makeLabel(projects.picked.length, looking)
  const agentsNow = agents.view(mainLabel)
  // No agent that works yet: the footer says so, and "Not now" still leaves.
  const blocked = !making && !agentsNow.ready
  const resting = restedPhase !== projects.phase || saving || progress === null || blocked || (looking && projects.picked.length === 0)

  const badYou = (text: string): void => {
    setNameError(text)
    setYouOpen(true)
    setFocusName((count) => count + 1)
  }

  // Everything the page holds is saved before anything is made.
  const saveBefore = async (): Promise<boolean> => {
    if (!(await agents.save(mainLabel, () => gone.current)) || gone.current) return false
    if (!showYou) return true
    const saved = await saveDisplayName(name.trim())
    if (gone.current) return false
    if (!saved.ok) badYou("Could not save the name.")
    else onChanged()
    return saved.ok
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
    pressed.current = true
    setSaving(true)
    const saves = saveBefore()
    pressing.current = saves
    const go = await saves
    pressed.current = false
    setSaving(false)
    // Left meanwhile, or something could not be saved: nothing is made.
    if (gone.current || !go) return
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
          {has("checks") && <SetupAgentList agents={agents} dark={dark} />}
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
          <div className="setup-foot-note" id="setup-foot-note">
            {!making && agentsNow.foot.kind === "switch" && (
              <div className="lead-pick">
                <span>{FOOT.leadLabel}</span>
                <Choices
                  label={FOOT.leadLabel}
                  choices={agentsNow.lead.options.map((option, index) => ({ id: String(index), name: option.label, pressed: sameWay(option, agentsNow.lead.selected) }))}
                  locked={false}
                  busy={saving}
                  onPick={(id) => {
                    const option = agentsNow.lead.options[Number(id)]
                    if (option !== undefined) agents.lead({ kind: option.kind, provider: option.provider })
                  }}
                />
              </div>
            )}
            <div role="status">
              {!making && agentsNow.foot.kind !== "none" && agentsNow.foot.text !== null && (
                <p className="lead-note">
                  {(agentsNow.foot.kind === "switch" || agentsNow.foot.warn) && <SetupIcon name="warn" />}
                  <span>{agentsNow.foot.text}</span>
                </p>
              )}
            </div>
            {agents.failed !== null && (
              <p className="inline-error" role="alert">
                {agents.failed}
              </p>
            )}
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
          <button type="button" className={`btn send setup-main${blocked ? " off" : ""}`} aria-disabled={resting || undefined} aria-describedby="setup-foot-note" onClick={() => void press()}>
            {saving ? "Saving…" : mainLabel}
          </button>
        </footer>
      </div>
    </Dialog>
  )
}
