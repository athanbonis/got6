import { useEffect, useRef, useState } from "react"
import { planAction } from "../leadDeskApi.js"
import { planErrorText, whyText } from "../progressView.js"
import { doneLine, foldMarks, markPlace, markTap, panelMeta, type MarkKind, type NowPart, type ProjectProgress, type Spot } from "./shellProgress.js"
import "./shellProgress.css"

// Project progress in the shell view: marks round the drawing, and a tapped project's parts in the cards' place.
// The logic is in shellProgress.ts; this only draws it.

// The picked id of the folded "+N" mark.
export const FOLD_ID = "+fold"

function Glyph({ kind }: { kind: MarkKind }) {
  return (
    <span className="sp-gbox" aria-hidden="true">
      <span className={`sp-g sp-${kind}`}>{kind === "stuck" ? "!" : ""}</span>
    </span>
  )
}

// What the panel can do on a plan step that waits on the owner.
export interface StepActions {
  disabled: boolean
  // The plan changed on the server: load it again.
  onChanged: () => void
  // "Ask why": the words go in the box to the lead.
  onAskLead: (text: string) => void
}

// Approve, Not now (skip) and Ask why on a step waiting on the owner's OK; one action at a time, a refusal says why.
function GateButtons({ spaceId, step, actions }: { spaceId: string; step: string; actions: StepActions }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const act = async (action: "approve" | "skip"): Promise<void> => {
    setBusy(true)
    setError(null)
    const result = await planAction(spaceId, action, step)
    if (!result.ok) setError(planErrorText(result.error))
    setBusy(false)
    actions.onChanged()
  }
  const off = actions.disabled || busy
  return (
    <>
      <div className="sp-gate">
        <button type="button" className="sp-go" disabled={off} onClick={() => void act("approve")}>
          Approve
        </button>
        <button type="button" className="sp-pan-open" disabled={off} onClick={() => void act("skip")}>
          Not now
        </button>
        <button type="button" className="sp-pan-open" onClick={() => actions.onAskLead(whyText(step))}>
          Ask why
        </button>
      </div>
      {error !== null && (
        <p className="sp-part-err" role="alert">
          {error}
        </p>
      )}
    </>
  )
}

function Part({ part, project, onCard, actions }: { part: NowPart; project: ProjectProgress; onCard: (spaceId: string) => void; actions: StepActions }) {
  const kind: MarkKind = part.state === "stuck" ? "stuck" : part.state === "ask" ? "needs" : "running"
  return (
    <li className={`sp-part sp-${part.state}`}>
      <Glyph kind={kind} />
      <div className="sp-part-main">
        <p className="sp-part-t">
          <b>{part.title}</b>
          {part.who !== null && <span> · {part.who}</span>}
        </p>
        {part.line !== null && <p className="sp-part-now">{part.line}</p>}
        {part.gate && <GateButtons spaceId={project.id} step={part.title} actions={actions} />}
        {part.state === "ask" && !part.gate && project.cards > 0 && (
          <button type="button" className="sp-go" onClick={() => onCard(project.id)}>
            Show the card
          </button>
        )}
      </div>
      {part.bar !== null && (
        <p className="sp-part-n">
          <span className="sp-bar" aria-hidden="true">
            <i style={{ width: `${Math.round((part.bar.n / part.bar.of) * 100)}%` }} />
          </span>
          <span>
            {part.bar.n} of {part.bar.of} steps
          </span>
        </p>
      )}
    </li>
  )
}

function Parts({ project, onOpen, onCard, onClose, actions }: { project: ProjectProgress; onOpen: (id: string) => void; onCard: (spaceId: string) => void; onClose: () => void; actions: StepActions }) {
  const [showDone, setShowDone] = useState(false)
  const done = doneLine(project)
  return (
    <>
      <header className="sp-pan-head">
        <Glyph kind={project.kind} />
        <b>{project.name}</b>
        <span className="sp-pan-meta">{panelMeta(project)}</span>
        <button type="button" className="sp-pan-open" onClick={() => onOpen(project.id)}>
          Open
        </button>
        <button type="button" className="sp-x" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </header>
      <div className="sp-pan-body">
        {done !== null && (
          <button type="button" className="sp-pan-done" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
            <span aria-hidden="true">✓</span> {showDone ? `${project.done.length} of ${project.total} done` : done}
          </button>
        )}
        {showDone && (
          <ul className="sp-pan-donelist">
            {project.done.map((text, index) => (
              <li key={`${index}:${text}`}>{text}</li>
            ))}
          </ul>
        )}
        {project.now.length > 0 && (
          <>
            <h4>Now</h4>
            <ul className="sp-parts">
              {project.now.map((part) => (
                <Part key={part.key} part={part} project={project} onCard={onCard} actions={actions} />
              ))}
            </ul>
          </>
        )}
        {project.next.length > 0 && (
          <>
            <h4>Next</h4>
            <ol className="sp-next">
              {project.next.map((part) => (
                <li key={part.key}>
                  <b>{part.title}</b>
                  {part.waits !== null && <span>waits on {part.waits}</span>}
                </li>
              ))}
            </ol>
          </>
        )}
        {project.now.length === 0 && project.next.length === 0 && <p className="sp-empty">Nothing running · {project.quiet}</p>}
      </div>
    </>
  )
}

function Folded({ label, projects, onTap, onClose }: { label: string; projects: readonly ProjectProgress[]; onTap: (project: ProjectProgress) => void; onClose: () => void }) {
  return (
    <>
      <header className="sp-pan-head">
        <Glyph kind="idle" />
        <b>{label.replace(/^\+/, "")}</b>
        <span className="sp-pan-meta">{projects.every((project) => project.kind === "idle") ? "Nothing running" : ""}</span>
        <button type="button" className="sp-x" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </header>
      <ul className="sp-fold">
        {projects.map((project) => (
          <li key={project.id}>
            <button type="button" onClick={() => onTap(project)}>
              <b>{project.name}</b>
              <span>{project.kind === "idle" ? project.quiet : project.short}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

interface Props {
  projects: readonly ProjectProgress[]
  spot: Spot
  picked: string | null
  // The panel's tallest.
  maxH: number
  onPick: (id: string | null) => void
  // The open panel's height, 0 when closed: the drawing fits above it as it does above the cards.
  onHeight: (h: number) => void
  onOpen: (id: string) => void
  // Page the deck to this project's first card.
  onCard: (spaceId: string) => void
  actions: StepActions
}

export function ShellProgress({ projects, spot, picked, maxH, onPick, onHeight, onOpen, onCard, actions }: Props) {
  const marks = foldMarks(projects)
  const project = picked === null || picked === FOLD_ID ? undefined : projects.find((one) => one.id === picked)
  const open = project !== undefined || (picked === FOLD_ID && marks.foldLabel !== null)
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = panel.current
    if (!open || !el) {
      onHeight(0)
      return
    }
    const read = (): void => onHeight(Math.round(el.offsetHeight))
    read()
    const watch = new ResizeObserver(read)
    watch.observe(el)
    return () => watch.disconnect()
  }, [open, picked, onHeight])
  // A picked project that is gone closes its panel.
  useEffect(() => {
    if (picked !== null && !open) onPick(null)
  }, [picked, open, onPick])
  const close = (): void => onPick(null)
  const tap = (one: ProjectProgress): void => {
    const to = markTap(one)
    if (to.kind === "card") {
      close()
      onCard(to.spaceId)
    } else onPick(picked === to.id ? null : to.id)
  }
  const items = [
    ...marks.shown.map((one) => ({ id: one.id, name: one.name, kind: one.kind, short: one.short, tap: () => tap(one) })),
    ...(marks.foldLabel === null ? [] : [{ id: FOLD_ID, name: marks.foldLabel, kind: "idle" as const, short: "tap to list", tap: () => onPick(picked === FOLD_ID ? null : FOLD_ID) }]),
  ]
  return (
    <>
      <ul className="sp-orbit" aria-label="Projects">
        {items.map((mark, index) => {
          const at = markPlace(index, spot)
          return (
            <li key={mark.id} className={`sp-${mark.kind}${at.left ? " left" : ""}${picked === mark.id ? " picked" : ""}${mark.id === FOLD_ID ? " fold" : ""}`} style={{ left: at.x, top: at.y }}>
              <button type="button" aria-label={`${mark.name}: ${mark.short}`} aria-expanded={mark.kind === "needs" ? undefined : picked === mark.id} onClick={mark.tap}>
                <Glyph kind={mark.kind} />
                <span className="sp-o-text">
                  <b>{mark.name}</b>
                  <span>{mark.short}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {open && (
        <section ref={panel} className="sp-pan" style={{ maxHeight: maxH }} aria-label={project === undefined ? "More projects" : project.name}>
          {project !== undefined ? (
            <Parts
              key={project.id}
              project={project}
              onOpen={onOpen}
              onCard={(spaceId) => {
                close()
                onCard(spaceId)
              }}
              onClose={close}
              actions={actions}
            />
          ) : (
            <Folded label={marks.foldLabel ?? ""} projects={marks.folded} onTap={tap} onClose={close} />
          )}
        </section>
      )}
    </>
  )
}
