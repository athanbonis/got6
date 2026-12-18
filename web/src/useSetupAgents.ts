import { useCallback, useEffect, useRef, useState } from "react"
import type { AgentChoice } from "../../src/shared/agentChoices.js"
import type { CheckId } from "../../src/shared/firstRun.js"
import type { InstallTool } from "../../src/shared/install.js"
import { createReturnWatch, installUi, type InstallUi } from "./installView.js"
import { useOnHost } from "./onHost.js"
import { fetchProviders, saveProvider, type ProviderResult } from "./providersApi.js"
import { providerErrorText } from "./providersView.js"
import { agentsView, changedFields, fieldNames, fieldProblem, idsOn, pendingFields, picksNow, startTicks, statusOf, toolOf, type AgentsView, type ProviderFields } from "./setupAgents.js"
import type { LeadEngine, LeadWay } from "./setupAgentsData.js"
import { samePicks, saveAgents } from "./setupAgentsSave.js"
import { NO_ANSWER, SAVE_FAILED, STATUS } from "./setupAgentsText.js"
import { fetchCheck, fetchChoice, fetchChoices, fetchLeadEngine, saveLeadEngine, savePicks } from "./setupApi.js"
import { useInstall } from "./useInstall.js"

export type FieldName = keyof ProviderFields
export interface FieldIssue {
  // null: the save itself failed.
  field: FieldName | null
  text: string
}

export interface SetupAgents {
  phase: "off" | "loading" | "failed" | "ready"
  choices: readonly AgentChoice[]
  picks: readonly string[]
  checking: ReadonlySet<string>
  engine: LeadEngine | null
  // Who is signed in to a choice, where its check says so.
  accounts: ReadonlyMap<string, string>
  // The last check's answer in words, for a screen reader.
  said: string
  // Why the main button stopped; gone once the owner changes something.
  failed: string | null
  load: () => void
  toggle: (id: string) => void
  check: (id: string) => void
  lead: (way: LeadWay) => void
  fields: (id: string) => ProviderFields
  dirty: (id: string) => boolean
  issue: (id: string) => FieldIssue | null
  savingFields: ReadonlySet<string>
  type: (id: string, field: FieldName, value: string) => void
  // A box the owner left, or text about to be pasted. True: it was refused and must not go in.
  look: (id: string, field: FieldName, value: string) => boolean
  saveFields: (id: string) => Promise<void>
  installUi: (choice: AgentChoice) => InstallUi
  installProblem: (tool: InstallTool) => string | null
  install: (tool: InstallTool) => void
  cancelInstall: () => void
  signInOpened: (tool: InstallTool) => void
  // button: the main button's own words.
  view: (button: string) => AgentsView
  // The main button: everything about the agents is saved, or false and nothing may be made.
  save: (button: string, left: () => boolean) => Promise<boolean>
  // Leaving without the main button keeps what the owner changed here.
  keep: () => Promise<void>
}

// The one check that names an account; only the PC gets it.
const ACCOUNT_CHECK: CheckId = "claude"
const EMPTY: ProviderFields = { keyEnv: "", baseUrl: "" }
const IDLE: AgentsView = { ready: true, foot: { kind: "none" }, lead: { options: [], selected: null, save: false, saved: false, broken: false } }

function withOut<T>(set: ReadonlySet<T>, gone: readonly T[]): Set<T> {
  return new Set([...set].filter((item) => !gone.includes(item)))
}

// "Which agents do you use?": the checks, the ticks, the provider boxes and the lead. Looking changes nothing.
export function useSetupAgents(enabled: boolean): SetupAgents {
  const onHost = useOnHost()
  const [choices, setChoices] = useState<readonly AgentChoice[] | "loading" | "failed">("loading")
  // What was ticked when the first answer came; the owner's own changes win over it.
  const [start, setStart] = useState<{ ticks: readonly string[]; saved: readonly string[] } | null>(null)
  const [changed, setChanged] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [checking, setChecking] = useState<ReadonlySet<string>>(new Set())
  const [engine, setEngine] = useState<LeadEngine | null>(null)
  const [engineRead, setEngineRead] = useState(false)
  const [chosen, setChosen] = useState<LeadWay | null>(null)
  const [accounts, setAccounts] = useState<ReadonlyMap<string, string>>(new Map())
  const [said, setSaid] = useState("")
  const [failed, setFailed] = useState<string | null>(null)
  const [saved, setSaved] = useState<ReadonlyMap<string, ProviderFields>>(new Map())
  const [typed, setTyped] = useState<ReadonlyMap<string, Partial<ProviderFields>>>(new Map())
  const [issues, setIssues] = useState<ReadonlyMap<string, FieldIssue>>(new Map())
  const [savingFields, setSavingFields] = useState<ReadonlySet<string>>(new Set())

  const list = typeof choices === "string" ? [] : choices
  // The newest round per choice and for the lead: a slow old answer never replaces a newer one.
  const rounds = useRef(new Map<string, number>())
  const engineRound = useRef(0)
  const now = useRef({ list, engine })
  now.current = { list, engine }

  const readEngine = useCallback(async (): Promise<void> => {
    const mine = ++engineRound.current
    const answer = await fetchLeadEngine()
    if (engineRound.current !== mine) return
    setEngine(answer)
    setEngineRead(true)
  }, [])

  const readAccount = useCallback(async (): Promise<void> => {
    const name = (await fetchCheck(ACCOUNT_CHECK))?.account?.name
    setAccounts(name === undefined ? new Map() : new Map([[ACCOUNT_CHECK, name]]))
  }, [])

  const load = useCallback((): void => {
    setChoices("loading")
    void readEngine()
    void fetchProviders().then((answer) => {
      if (answer !== null) setSaved(new Map(answer.providers.map(({ id, config }) => [id, { keyEnv: config.keyEnv, baseUrl: config.baseUrl }])))
    })
    void fetchChoices().then((answer) => {
      setChoices(answer?.choices ?? "failed")
      if (answer !== null) setStart((first) => first ?? { ticks: startTicks(answer.choices, answer.picks), saved: answer.picks })
    })
  }, [readEngine])

  useEffect(() => {
    if (enabled) load()
  }, [enabled, load])

  const recheck = useCallback(
    async (ids: readonly string[]): Promise<void> => {
      if (ids.length === 0) return
      setChecking((current) => new Set([...current, ...ids]))
      await Promise.all(
        ids.map(async (id) => {
          const mine = (rounds.current.get(id) ?? 0) + 1
          rounds.current.set(id, mine)
          const answer = await fetchChoice(id)
          if (rounds.current.get(id) !== mine) return
          const before = now.current.list.find((choice) => choice.id === id)
          const after = answer ?? (before === undefined ? null : { ...before, state: "no-answer" as const, text: NO_ANSWER, fix: null, command: null, link: null })
          setChecking((current) => withOut(current, [id]))
          if (after === null) return
          setChoices((current) => (typeof current === "string" ? current : current.map((choice) => (choice.id === id ? after : choice))))
          setSaid(`${after.label}: ${statusOf(after, null).text}`)
        }),
      )
      await readEngine()
    },
    [readEngine],
  )
  const recheckTool = (tool: InstallTool): void => void recheck(idsOn(tool, now.current.list, now.current.engine))

  const accountReady = onHost && list.some((choice) => choice.id === ACCOUNT_CHECK && choice.state === "ready" && choice.login === true)
  useEffect(() => {
    if (accountReady) void readAccount()
    else setAccounts(new Map())
  }, [accountReady, readAccount])

  // After a sign-in window opened: look again when the owner comes back. Read-only, once per return.
  const watch = useRef(createReturnWatch())
  const onReturn = useRef(recheckTool)
  onReturn.current = recheckTool
  useEffect(() => {
    const away = (): void => watch.current.away()
    const back = (): void => watch.current.back().forEach((tool) => onReturn.current(tool))
    const visibility = (): void => (document.visibilityState === "visible" ? back() : away())
    window.addEventListener("blur", away)
    window.addEventListener("focus", back)
    document.addEventListener("visibilitychange", visibility)
    return () => {
      window.removeEventListener("blur", away)
      window.removeEventListener("focus", back)
      document.removeEventListener("visibilitychange", visibility)
    }
  }, [])
  const install = useInstall(recheckTool)

  const picks = picksNow(list, start?.ticks ?? [], changed)
  const savedFields = (id: string): ProviderFields => saved.get(id) ?? { ...EMPTY, keyEnv: list.find((choice) => choice.id === id)?.provider?.keyEnv ?? "" }
  const typedFields = (id: string): Partial<ProviderFields> => typed.get(id) ?? {}
  const type = (id: string, field: FieldName, value: string): void => {
    setTyped((current) => new Map(current).set(id, { ...current.get(id), [field]: value }))
    setIssues((current) => new Map([...current].filter(([other]) => other !== id)))
    setFailed(null)
  }
  // A refused box is emptied when it may hold a key; the words never repeat what was in it.
  const refuse = (id: string, field: FieldName, problem: { text: string; clear: boolean }): void => {
    if (problem.clear) type(id, field, "")
    setIssues((current) => new Map(current).set(id, { field, text: problem.text }))
  }
  const fieldsSaved = (id: string, fields: Partial<ProviderFields>): void => setSaved((current) => new Map(current).set(id, { ...savedFields(id), ...current.get(id), ...fields }))

  const view = (button: string): AgentsView => (enabled ? agentsView({ choices: typeof choices === "string" ? null : list, picks, engine, engineRead, chosen, checking, button, onHost }) : IDLE)

  return {
    phase: !enabled ? "off" : typeof choices === "string" ? choices : "ready",
    choices: list,
    picks,
    checking,
    engine,
    accounts,
    said,
    failed,
    load,
    toggle: (id) => {
      setChanged((current) => new Map(current).set(id, !picks.includes(id)))
      setFailed(null)
    },
    check: (id) => {
      if (checking.has(id)) return
      setFailed(null)
      setSaid(STATUS.checking)
      void recheck([id])
    },
    lead: (way) => {
      setChosen(way)
      setFailed(null)
    },
    fields: (id) => ({ ...savedFields(id), ...typedFields(id) }),
    dirty: (id) => Object.keys(changedFields(savedFields(id), typedFields(id))).length > 0,
    issue: (id) => issues.get(id) ?? null,
    savingFields,
    type,
    look: (id, field, value) => {
      const problem = value.trim() === "" ? null : fieldProblem(field, value)
      if (problem !== null) refuse(id, field, problem)
      return problem?.clear === true
    },
    saveFields: async (id) => {
      if (savingFields.has(id)) return
      const all: ProviderFields = { ...savedFields(id), ...typedFields(id) }
      for (const field of fieldNames(list.find((choice) => choice.id === id)?.provider ?? null)) {
        const problem = fieldProblem(field, all[field])
        if (problem !== null) return refuse(id, field, problem)
      }
      const fields = changedFields(savedFields(id), typedFields(id))
      setSavingFields((current) => new Set(current).add(id))
      setIssues((current) => new Map([...current].filter(([other]) => other !== id)))
      const result: ProviderResult = Object.keys(fields).length === 0 ? { ok: true } : await saveProvider(id, fields)
      setSavingFields((current) => withOut(current, [id]))
      if (!result.ok) return setIssues((current) => new Map(current).set(id, { field: null, text: providerErrorText(result.error) }))
      fieldsSaved(id, fields)
      await recheck([id])
    },
    // A provider shows its program's install only when that program is not a picked row of its own.
    installUi: (choice) => {
      const tool = toolOf(choice, engine)
      if (tool === null) return { kind: "none" }
      const host = list.find((other) => other.kind === "agent" && toolOf(other, engine) === tool)
      if (choice.kind === "provider" && (!picks.includes(choice.id) || (host !== undefined && picks.includes(host.id)))) return { kind: "none" }
      const ui = installUi(install.view, tool, choice.state === "missing", onHost, Date.now(), choice.login === true)
      return choice.kind === "provider" && ui.kind === "done" ? { kind: "none" } : ui
    },
    installProblem: (tool) => (install.problem?.tool === tool ? install.problem.text : null),
    install: (tool) => void install.start(tool),
    cancelInstall: () => void install.cancel(),
    signInOpened: (tool) => watch.current.opened(tool),
    view,
    save: async (button, left) => {
      if (!enabled) return true
      setFailed(null)
      const edits = new Map<string, Partial<ProviderFields>>()
      for (const choice of list) {
        if (choice.provider === null || !picks.includes(choice.id)) continue
        const pending = pendingFields(savedFields(choice.id), typedFields(choice.id))
        if ("field" in pending) {
          const problem = fieldProblem(pending.field, typedFields(choice.id)[pending.field] ?? "")
          if (problem !== null) refuse(choice.id, pending.field, problem)
          setFailed(SAVE_FAILED.provider(choice.label))
          return false
        }
        edits.set(choice.id, pending.changed)
      }
      const result = await saveAgents(
        { choices: list, picks, savedPicks: start?.saved ?? [], edits, engine, lead: view(button).lead },
        {
          saveProvider: async (id, fields) => {
            const done = await saveProvider(id, fields)
            if (done.ok) fieldsSaved(id, edits.get(id) ?? {})
            return done
          },
          fetchChoice,
          fetchLeadEngine,
          saveLeadEngine,
          savePicks,
          left,
        },
      )
      if (result.ok) {
        setStart((first) => (first === null ? first : { ...first, saved: picks }))
        return true
      }
      if (result.text === null) return false
      setFailed(result.text)
      if (result.engine !== undefined) {
        // The owner sees the newer choice, and presses again.
        setChosen(null)
        engineRound.current++
        setEngine(result.engine)
      } else void recheck(picks)
      return false
    },
    keep: async () => {
      if (!enabled || start === null) return
      for (const choice of list) {
        if (choice.provider === null || !picks.includes(choice.id)) continue
        const pending = pendingFields(savedFields(choice.id), typedFields(choice.id))
        if ("changed" in pending && Object.keys(pending.changed).length > 0) await saveProvider(choice.id, pending.changed)
      }
      if (changed.size > 0 && !samePicks(picks, start.saved)) await savePicks(picks)
    },
  }
}
