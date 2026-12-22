import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import type { SpacePr } from "../../../src/shared/types.js"
import { planAction, saveFinish } from "../leadDeskApi.js"
import { deckIdOfKey } from "../deckCards.js"
import { checklistOf, grewNote } from "../progress.js"
import { finishErrorText, linkParts, planErrorText, whyText } from "../progressView.js"
import { doneLine, foldMarks, markDrift, markTap, panelMeta, type Drift, type Left, type LinkOut, type MarkKind, type NowPart, type ProjectProgress, type Spot, type StepDetail } from "./shellProgress.js"
import type { Room } from "./markPlaces.js"
import { useMarkPlaces } from "./useMarkPlaces.js"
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
  // The plan or the project changed on the server: load it again.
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

function Linked({ text, repo }: { text: string; repo: string | null }) {
  return (
    <>
      {linkParts(text, repo).map((part, index) =>
        part.href === undefined ? (
          <span key={index}>{part.text}</span>
        ) : (
          <a key={index} href={part.href} target="_blank" rel="noreferrer">
            {part.text}
          </a>
        ),
      )}
    </>
  )
}

// A row that a tap opens and folds; plain text when there is nothing under it.
function Tap({ more, open, onToggle, children }: { more: boolean; open: boolean; onToggle: () => void; children: ReactNode }) {
  if (!more) return <div className="sp-tap">{children}</div>
  return (
    <button type="button" className="sp-tap sp-more-in" aria-expanded={open} onClick={onToggle}>
      {children}
    </button>
  )
}

function Out({ link }: { link: LinkOut }) {
  if (link.url === null) return <>{link.label}</>
  return (
    <a href={link.url} target="_blank" rel="noreferrer">
      {link.label}
    </a>
  )
}

function Detail({ detail }: { detail: StepDetail }) {
  const rows: [string, ReactNode][] = []
  if (detail.why !== null) rows.push(["Why", detail.why])
  if (detail.est !== null) rows.push(["Time", detail.est])
  if (detail.branch !== null) rows.push(["Branch", detail.branch])
  if (detail.pr !== null) rows.push(["PR", <Out link={detail.pr} />])
  if (detail.result !== null) rows.push(["Result", <Out link={detail.result} />])
  return (
    <dl className="sp-detail">
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Checklist({ part }: { part: NowPart }) {
  const [all, setAll] = useState(false)
  const list = checklistOf(part.steps, all)
  if (list === null) return null
  const grew = part.steps === null ? null : grewNote(part.steps)
  return (
    <>
      <ul className="sp-ck" aria-label={`${part.who ?? part.title}'s steps`}>
        {list.rows.map((item, index) => (
          <li key={`${index}:${item.text}`} className={`sp-ck-${item.state}`} aria-current={item.state === "now" ? "step" : undefined}>
            {item.state === "done" && <span className="visually-hidden">Done: </span>}
            {item.text}
          </li>
        ))}
      </ul>
      {(list.hidden > 0 || all) && (
        <button type="button" className="sp-ck-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show less" : `Show ${list.hidden} more`}
        </button>
      )}
      {grew !== null && <p className="sp-fine">{grew}</p>}
    </>
  )
}

const PR_WORDS: Record<SpacePr["state"], string> = { review: "to review", approved: "approved", draft: "draft", merged: "merged", unknown: "not checked yet" }

// What an unfinished project has left, or "Finished?" once everything is merged. Finished only takes the mark off.
function LeftParts({ spaceId, left, actions }: { spaceId: string; left: Left; actions: StepActions }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const say = async (said: "finished" | "keep"): Promise<void> => {
    setBusy(true)
    setError(null)
    const result = await saveFinish(spaceId, { said, seen: left.prs.map((pr) => pr.url) })
    if (!result.ok) setError(finishErrorText(result.error))
    setBusy(false)
    actions.onChanged()
  }
  const off = actions.disabled || busy
  // Once all are merged the list says so; before that only what is left.
  const rows = left.merged ? left.prs : left.prs.filter((pr) => pr.state !== "merged")
  return (
    <>
      {left.ask && (
        <div className="sp-ask-end">
          <p>
            <b>Finished?</b> Everything here is merged.
          </p>
          <div className="sp-gate">
            <button type="button" className="sp-go" disabled={off} onClick={() => void say("finished")}>
              Finished
            </button>
            <button type="button" className="sp-pan-open" disabled={off} onClick={() => void say("keep")}>
              Keep
            </button>
          </div>
        </div>
      )}
      {rows.length > 0 && (
        <>
          <h4>{left.merged ? "Merged" : "Open PRs"}</h4>
          <ul className="sp-lines">
            {rows.map((pr) => (
              <li key={pr.url}>
                <span className="sp-line-t">
                  <a href={pr.url} target="_blank" rel="noreferrer">
                    {pr.label}
                  </a>
                  {pr.title !== undefined && ` ${pr.title}`}
                </span>
                <span className="sp-tag">{PR_WORDS[pr.state]}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {!left.ask && (
        <button type="button" className="sp-ck-more sp-end" disabled={off} onClick={() => void say("finished")}>
          Mark as finished
        </button>
      )}
      {error !== null && (
        <p className="sp-part-err" role="alert">
          {error}
        </p>
      )}
    </>
  )
}

// Which steps the owner tapped open.
interface Taps {
  has: (key: string) => boolean
  toggle: (key: string) => void
}

function Part({ part, project, onCard, actions, taps }: { part: NowPart; project: ProjectProgress; onCard: (spaceId: string, cardId?: string | null) => void; actions: StepActions; taps: Taps }) {
  const kind: MarkKind = part.state === "stuck" ? "stuck" : part.state === "ask" ? "needs" : "running"
  const open = taps.has(part.key)
  return (
    <li className={`sp-part sp-${part.state}`}>
      <Glyph kind={kind} />
      <div className="sp-part-main">
        <Tap more={part.detail !== null || part.steps !== null} open={open} onToggle={() => taps.toggle(part.key)}>
          <span className="sp-part-t">
            <b>{part.title}</b>
            {part.who !== null && <span> · {part.who}</span>}
          </span>
          {part.line !== null && <span className="sp-part-now">{part.line}</span>}
        </Tap>
        {open && part.detail !== null && <Detail detail={part.detail} />}
        {open && <Checklist part={part} />}
        {part.gate && <GateButtons spaceId={project.id} step={part.title} actions={actions} />}
        {part.state === "ask" && !part.gate && project.cards > 0 && project.waiting.length === 0 && (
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

function Parts({ project, onOpen, onCard, onClose, actions }: { project: ProjectProgress; onOpen: (id: string) => void; onCard: (spaceId: string, cardId?: string | null) => void; onClose: () => void; actions: StepActions }) {
  const [showDone, setShowDone] = useState(false)
  // Open by itself when nothing runs, until the owner taps it.
  const [todayTap, setTodayTap] = useState<boolean | null>(null)
  const showToday = todayTap ?? project.now.length === 0
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set())
  const taps: Taps = {
    has: (key) => opened.has(key),
    toggle: (key) =>
      setOpened((old) => {
        const next = new Set(old)
        if (!next.delete(key)) next.add(key)
        return next
      }),
  }
  const done = doneLine(project)
  const later = project.next.length + project.queued.length + project.followUps.length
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
        {project.left !== null && <LeftParts spaceId={project.id} left={project.left} actions={actions} />}
        {done !== null && (
          <button type="button" className="sp-pan-done" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
            <span aria-hidden="true">✓</span> {showDone ? `${project.done.length} of ${project.total} done` : done}
          </button>
        )}
        {showDone && (
          <ul className="sp-pan-donelist">
            {project.done.map((part) => (
              <li key={part.key}>
                <Tap more={part.detail !== null} open={taps.has(part.key)} onToggle={() => taps.toggle(part.key)}>
                  <span>{part.title}</span>
                </Tap>
                {taps.has(part.key) && part.detail !== null && <Detail detail={part.detail} />}
              </li>
            ))}
          </ul>
        )}
        {project.now.length > 0 && (
          <>
            <h4>Now</h4>
            <ul className="sp-parts">
              {project.now.map((part) => (
                <Part key={part.key} part={part} project={project} onCard={onCard} actions={actions} taps={taps} />
              ))}
            </ul>
          </>
        )}
        {later > 0 && <h4>Next</h4>}
        {project.next.length > 0 && (
          <ol className="sp-next">
            {project.next.map((part) => (
              <li key={part.key}>
                <Tap more={part.detail !== null} open={taps.has(part.key)} onToggle={() => taps.toggle(part.key)}>
                  <b>{part.title}</b>
                  {part.waits !== null && <span>waits on {part.waits}</span>}
                </Tap>
                {taps.has(part.key) && part.detail !== null && <Detail detail={part.detail} />}
              </li>
            ))}
          </ol>
        )}
        {(project.queued.length > 0 || project.followUps.length > 0) && (
          <ul className="sp-lines">
            {project.queued.map((row) => (
              <li key={row.key}>
                <span className="sp-line-t">
                  to <b>{row.to}</b>: <Linked text={row.text} repo={project.repo} />
                </span>
                <span className="sp-tag">queued</span>
              </li>
            ))}
            {project.followUps.map((row) => (
              <li key={row.key}>
                <span className="sp-line-t">
                  <Linked text={row.line} repo={project.repo} />
                </span>
                <span className="sp-tag">{row.held ? "held" : "follow-up"}</span>
              </li>
            ))}
          </ul>
        )}
        {project.waiting.length > 0 && (
          <>
            <h4>Waiting on you</h4>
            <ul className="sp-lines">
              {project.waiting.map((row) => (
                <li key={row.key}>
                  <span className="sp-line-t">
                    <b>{row.who}</b>: <Linked text={row.title} repo={project.repo} />
                  </span>
                  <button type="button" className="sp-pan-open" aria-label={`${row.action}: ${row.who}, ${row.title}`} onClick={() => onCard(project.id, deckIdOfKey(row.key))}>
                    {row.action}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {project.now.length === 0 && later === 0 && project.waiting.length === 0 && project.left === null && <p className="sp-empty">Nothing running · {project.quiet}</p>}
        {project.doneToday.length > 0 && (
          <>
            <button type="button" className="sp-pan-done sp-today" aria-expanded={showToday} onClick={() => setTodayTap(!showToday)}>
              <span aria-hidden="true">✓</span> Done today · {project.doneToday.length}
            </button>
            {showToday && (
              <ul className="sp-lines">
                {project.doneToday.map((row) => (
                  <li key={row.key}>
                    <span className="sp-time">{row.time}</span>
                    <span className="sp-line-t">
                      <Linked text={row.text} repo={project.repo} />
                      <span className="sp-who"> · {row.who}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </>
  )
}

function Folded({ label, projects, onTap, onClose }: { label: string; projects: readonly ProjectProgress[]; onTap: (project: ProjectProgress) => void; onClose: () => void }) {
  return (
    <>
      <header className="sp-pan-head">
        <Glyph kind={projects[0]?.kind ?? "idle"} />
        <b>{label.replace(/^\+/, "")}</b>
        <span className="sp-pan-meta">{projects.every((project) => project.kind === "idle" || project.kind === "unfinished") ? "Nothing running" : ""}</span>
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

// The words and the glyph drift inside the button, so its tap area stays put.
const driftStyle = (drift: Drift): CSSProperties => ({ "--d": `${drift.px}px`, "--dx-s": `${drift.x}s`, "--dy-s": `${drift.y}s`, "--dx-from": `-${drift.fromX}s`, "--dy-from": `-${drift.fromY}s` }) as CSSProperties

interface Props {
  projects: readonly ProjectProgress[]
  spot: Spot
  // The free height round the drawing, for the marks.
  room: Room
  // Marks shown before the rest fold.
  max: number
  picked: string | null
  // The panel's tallest.
  maxH: number
  onPick: (id: string | null) => void
  // The open panel's height, 0 when closed: the drawing fits above it as it does above the cards.
  onHeight: (h: number) => void
  onOpen: (id: string) => void
  // Page the deck to this project's first card.
  onCard: (spaceId: string, cardId?: string | null) => void
  actions: StepActions
}

export function ShellProgress({ projects, spot, room, max, picked, maxH, onPick, onHeight, onOpen, onCard, actions }: Props) {
  const marks = foldMarks(projects, max)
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
  // The project whose card the last tap brought forward: its next tap opens its panel.
  const jumped = useRef<string | null>(null)
  const tap = (one: ProjectProgress): void => {
    const to = markTap(one, jumped.current)
    jumped.current = to.kind === "card" ? to.spaceId : null
    if (to.kind === "card") {
      close()
      onCard(to.spaceId)
    } else onPick(picked === to.id ? null : to.id)
  }
  const items = [
    ...marks.shown.map((one) => ({ id: one.id, name: one.name, kind: one.kind, short: one.short, tap: () => tap(one) })),
    ...(marks.foldLabel === null ? [] : [{ id: FOLD_ID, name: marks.foldLabel, kind: marks.folded[0]?.kind ?? ("idle" as const), short: "tap to list", tap: () => {
      jumped.current = null
      onPick(picked === FOLD_ID ? null : FOLD_ID)
    } }]),
  ].map((mark, index) => ({ ...mark, drift: markDrift(mark.kind, index) }))
  const { probe, places } = useMarkPlaces(
    items.map(({ id, name, short, drift }) => ({ id, name, short, fold: id === FOLD_ID, drift: drift?.px ?? 0 })),
    spot,
    room,
  )
  return (
    <>
      <div ref={probe} className="sp-probe" aria-hidden="true">
        <span className="sp-o-text">
          <b />
          <span />
        </span>
        <span className="sp-probe-all">
          {items.map((mark) => (
            <span key={mark.id} className="sp-o-text">
              <b>{mark.name}</b>
              <span>{mark.short}</span>
            </span>
          ))}
        </span>
      </div>
      <ul className="sp-orbit" data-paused={open ? "1" : undefined} aria-label="Projects">
        {items.map((mark) => {
          // Not measured yet: its place comes before the paint.
          const at = places.get(mark.id)
          if (at === undefined) return null
          const { drift } = mark
          return (
            <li key={mark.id} className={`sp-${mark.kind}${at.left ? " left" : ""}${picked === mark.id ? " picked" : ""}${mark.id === FOLD_ID ? " fold" : ""}`} style={{ left: at.x, top: at.y }}>
              <button type="button" aria-label={`${mark.name}: ${mark.short}`} aria-expanded={mark.kind === "needs" && mark.id !== FOLD_ID ? undefined : picked === mark.id} onClick={mark.tap}>
                <span className="sp-dx" data-drift={drift === null ? undefined : "1"} style={drift === null ? undefined : driftStyle(drift)}>
                  <span className="sp-dy">
                    <Glyph kind={mark.kind} />
                    <span className="sp-o-text" style={{ maxWidth: at.width }}>
                      <b {...(at.lines === null ? {} : { className: at.lines === 1 ? "cut one" : "cut", style: { WebkitLineClamp: at.lines } })}>{mark.name}</b>
                      <span>{mark.short}</span>
                    </span>
                  </span>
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
              onCard={(spaceId, cardId) => {
                close()
                onCard(spaceId, cardId)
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
