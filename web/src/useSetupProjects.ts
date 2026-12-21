import { useEffect, useRef, useState } from "react"
import { foundKey, type FoundProject } from "../../src/shared/foundProjects.js"
import { cloneRepo, createSpace, fetchState, startAgent } from "./api.js"
import { setSpaceEmoji } from "./groupApi.js"
import { jobSentText, leadDeskErrorText } from "./leadDesk.js"
import { sendJob } from "./leadDeskApi.js"
import { useOnHost } from "./onHost.js"
import { importAll, importOne, importRows, makesOutside, type ImportChoices, type ImportRow } from "./projectImport.js"
import { leadImportText, nameProblem, rowBatches, ticksAfterLook, withTyped, type RowBatch } from "./projectsView.js"
import { streamFound } from "./setupApi.js"
import { searchingSources, type SourceStates } from "../../src/shared/foundSnapshot.js"

// A resumed session is the space's first agent, started once; the server checks the folder, the id and the kind again.
const FIRST_AGENT = "main"
const DEPS = {
  clone: cloneRepo,
  create: createSpace,
  setEmoji: setSpaceEmoji,
  spaces: async () => {
    const state = await fetchState()
    return state === null || state === "signed_out" ? null : state.spaces.map(({ id, label }) => ({ id, label }))
  },
  resume: (workspaceId: string, session: { kind: string; id: string }) => startAgent(workspaceId, FIRST_AGENT, session.kind, false, null, true, null, null, null, session.id),
}

export type Handoff = { phase: "idle" } | { phase: "sending" } | { phase: "sent"; note: string } | { phase: "failed"; note: string }

export interface SetupProjects {
  // device: not this computer, so nothing is looked for.
  phase: "device" | "looking" | "failed" | "ready" | "making"
  notes: string[]
  // Each source's state, for its status line.
  sources: SourceStates
  // The rows on screen, and what "Show more" adds next.
  shown: FoundProject[]
  next: RowBatch | null
  expanded: boolean
  ticked: ReadonlySet<string>
  choices: Required<ImportChoices>
  open: ReadonlySet<string>
  // Ticked rows on screen, their names, the ones made in the owner's own folder, and the first one with a bad name.
  picked: FoundProject[]
  resuming: FoundProject[]
  badName: FoundProject | null
  rows: ImportRow[]
  busy: boolean
  handoff: Handoff
  now: number
  nameOf: (project: FoundProject) => string
  look: () => void
  showMore: () => void
  toggle: (key: string) => void
  flipResume: (key: string) => void
  rename: (key: string, name: string) => void
  setOpen: (keys: readonly string[], open: boolean) => void
  addTyped: (project: FoundProject) => string
  askLead: () => Promise<void>
  // The picked rows as they are now, for make(). Nothing is made before make().
  plan: () => ImportRow[]
  make: (rows: ImportRow[]) => void
  retry: (row: ImportRow) => void
}

function flipped(set: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(set)
  if (!next.delete(key)) next.add(key)
  return next
}

// "Your projects": what the owner already works with, offered as spaces. Nothing is made until the main button.
export function useSetupProjects(enabled: boolean): SetupProjects {
  const onHost = useOnHost()
  // Rows come in as each source finishes; looking until the last one has answered.
  const [found, setFound] = useState<FoundProject[] | "failed">([])
  const [looking, setLooking] = useState(true)
  const [sources, setSources] = useState<SourceStates>(searchingSources)
  const [notes, setNotes] = useState<string[]>([])
  const [added, setAdded] = useState<FoundProject[]>([])
  const [level, setLevel] = useState(0)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map())
  // Resume boxes the owner turned off; they start on.
  const [resumeOff, setResumeOff] = useState<ReadonlySet<string>>(new Set())
  const [open, setOpenKeys] = useState<ReadonlySet<string>>(new Set())
  const [rows, setRows] = useState<ImportRow[] | null>(null)
  const [handoff, setHandoff] = useState<Handoff>({ phase: "idle" })
  const now = useRef(Date.now()).current
  // Set once: a second press can't start a second run, or send the lead a second job.
  const started = useRef(false)
  const handed = useRef(false)
  // Runs one after another: a retry waits for the run before it, so two clones or creates never race.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const round = useRef(0)
  // Rows that were on screen, so looking again never ticks one the owner unticked.
  const seen = useRef(new Set<string>())

  const stop = useRef<AbortController | null>(null)
  const look = (): void => {
    const mine = ++round.current
    stop.current?.abort()
    const control = new AbortController()
    stop.current = control
    setFound([])
    setNotes([])
    setSources(searchingSources())
    setLooking(true)
    void streamFound((snapshot) => {
      if (round.current !== mine) return
      setFound(snapshot.projects)
      setNotes(snapshot.notes)
      setSources(snapshot.sources)
      const before = new Set(seen.current)
      setTicked((kept) => ticksAfterLook(kept, before, snapshot.projects, now))
    }, control.signal).then((done) => {
      if (round.current !== mine) return
      setLooking(false)
      if (!done) setFound((got) => (got.length > 0 ? got : "failed"))
    })
  }
  useEffect(() => () => stop.current?.abort(), [])
  // Looking through folders and approving one is only for the PC; a device is not even asked.
  useEffect(() => {
    if (enabled && onHost) look()
  }, [enabled, onHost])

  const list = Array.isArray(found) ? found : []
  const batches = rowBatches(added, list, now)
  const shown = batches.slice(0, level + 1).flatMap((batch) => batch.rows)
  useEffect(() => {
    for (const project of shown) seen.current.add(foundKey(project))
  })
  const choices = { names, resumeOff }
  const nameOf = (project: FoundProject): string => names.get(foundKey(project)) ?? project.name
  const picked = shown.filter((project) => ticked.has(foundKey(project)) && project.state !== "has_space")

  const report = (row: ImportRow): void => setRows((current) => current?.map((other) => (other.key === row.key ? row : other)) ?? current)
  const run = (work: () => Promise<unknown>): void => {
    queue.current = queue.current.then(work, work)
  }

  return {
    phase: rows !== null ? "making" : !onHost ? "device" : looking ? "looking" : found === "failed" ? "failed" : "ready",
    notes,
    sources,
    shown,
    next: batches[level + 1] ?? null,
    expanded: level > 0,
    ticked,
    choices,
    open,
    picked,
    resuming: picked.filter((project) => makesOutside(project, choices)),
    badName: picked.find((project) => nameProblem(nameOf(project)) !== null) ?? null,
    rows: rows ?? [],
    busy: rows !== null && rows.some((row) => row.status !== "done" && row.status !== "failed"),
    handoff,
    now,
    nameOf,
    look,
    showMore: () => setLevel(level + 1),
    toggle: (key) => setTicked((current) => flipped(current, key)),
    flipResume: (key) => setResumeOff((current) => flipped(current, key)),
    rename: (key, name) => setNames((current) => new Map(current).set(key, name)),
    setOpen: (keys, on) =>
      setOpenKeys((current) => {
        const next = new Set(current)
        for (const key of keys) {
          if (on) next.add(key)
          else next.delete(key)
        }
        return next
      }),
    addTyped: (project) => {
      const typed = withTyped(list, added, project)
      setAdded(typed.added)
      setTicked((current) => new Set(current).add(typed.key))
      return typed.key
    },
    // The job goes to the lead once; after a failure the owner may try again. The rows it gets are unticked, so they are
    // not made here too.
    askLead: async () => {
      if (handed.current) return
      handed.current = true
      const given = shown.filter((project) => project.source === "herdr" && project.state !== "has_space").map(foundKey)
      const were = given.filter((key) => ticked.has(key))
      setTicked((current) => new Set([...current].filter((key) => !given.includes(key))))
      setHandoff({ phase: "sending" })
      const result = await sendJob(leadImportText(shown, names), null)
      if (!result.ok) {
        handed.current = false
        setTicked((current) => new Set([...current, ...were]))
        return setHandoff({ phase: "failed", note: leadDeskErrorText(result.error) })
      }
      setHandoff({ phase: "sent", note: jobSentText(result, "The lead") ?? "Sent. The lead makes the projects and asks you only about unclear ones." })
    },
    plan: () => importRows(picked, choices),
    make: (plan) => {
      if (started.current || plan.length === 0) return
      started.current = true
      setRows(plan)
      run(() => importAll(plan, DEPS, report))
    },
    retry: (row) => {
      if (row.status !== "failed") return
      const waiting: ImportRow = { ...row, status: "waiting", error: null }
      report(waiting)
      run(() => importOne(waiting, DEPS, report))
    },
  }
}
