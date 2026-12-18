import { useState } from "react"
import { artifactTitle, planSteps, type Artifact, type CompareArtifact, type DecisionArtifact, type PlanArtifact, type ReportArtifact, type Tone } from "../../src/shared/artifactSchema.js"
import type { ArtifactCard } from "../../src/shared/artifactView.js"
import { cellOf, decisionState, deltaText, KIND_LABEL, planProgress, STATUS_LABEL, STATUS_TONE, toneClass } from "./artifactDraw.js"
import "./artifact.css"

// Got6's own drawing of a structured artifact. Every string is a React text child, never HTML.

function Pill({ text, tone }: { text: string; tone?: Tone }) {
  return <span className={`ak-pill ${toneClass(tone)}`}>{text}</span>
}

function Head({ eyebrow, title, summary, children }: { eyebrow: string; title: string; summary?: string; children?: React.ReactNode }) {
  return (
    <header className="ak-head">
      <span className="ak-eyebrow">{eyebrow}</span>
      <h2 className="ak-title">{title}</h2>
      {summary !== undefined && <p className="ak-lede">{summary}</p>}
      {children}
    </header>
  )
}

function Bullets({ items, tone }: { items: readonly string[]; tone?: "pro" | "con" }) {
  return (
    <ul className={`ak-list${tone === undefined ? "" : ` ak-${tone}`}`}>
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  )
}

function Report({ art }: { art: ReportArtifact }) {
  const table = art.table
  const numeric = new Set(table?.numeric ?? [])
  return (
    <>
      <Head eyebrow={KIND_LABEL.report} title={art.title} summary={art.summary}>
        {art.tags !== undefined && (
          <div className="ak-row">
            {art.tags.map((tag, index) => (
              <Pill key={index} text={tag.t} tone={tag.tone} />
            ))}
          </div>
        )}
      </Head>
      {art.callouts?.map((callout, index) => (
        <div key={index} className={`ak-callout ${toneClass(callout.tone)}`}>
          <b>{callout.title}</b>
          <span>{callout.text}</span>
        </div>
      ))}
      {art.stats !== undefined && (
        <div className="ak-stats">
          {art.stats.map((stat, index) => {
            const delta = deltaText(stat)
            return (
              <div key={index} className="ak-stat">
                <b>{stat.value}</b>
                <span>{stat.label}</span>
                {delta !== null && <span className={`ak-delta ak-${delta.direction}`}>{delta.text}</span>}
              </div>
            )
          })}
        </div>
      )}
      {art.sections?.map((section, index) => (
        <section key={index} className="ak-section">
          <h3>{section.title}</h3>
          {section.text !== undefined && <p>{section.text}</p>}
          {section.bullets !== undefined && <Bullets items={section.bullets} />}
        </section>
      ))}
      {table !== undefined && (
        <section className="ak-section">
          {table.caption !== undefined && <h3>{table.caption}</h3>}
          <div className="ak-table">
            <table>
              <thead>
                <tr>
                  {table.columns.map((column, index) => (
                    <th key={index} className={numeric.has(index) ? "ak-num" : ""}>
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {row.map((raw, index) => {
                      const cell = cellOf(raw)
                      return <td key={index} className={numeric.has(index) ? "ak-num" : ""}>{cell.pill ? <Pill text={cell.text} tone={cell.tone} /> : cell.text}</td>
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  )
}

function Compare({ art }: { art: CompareArtifact }) {
  return (
    <>
      <Head eyebrow={KIND_LABEL.compare} title={art.title} summary={art.summary} />
      <div className="ak-compare">
        {art.options.map((option, index) => (
          <article key={index} className={`ak-option${option.pick === true ? " ak-pick" : ""}`}>
            <header>
              <b>{option.name}</b>
              {option.tag !== undefined && <Pill text={option.tag} tone={option.tone} />}
            </header>
            {option.preview !== undefined && <div className="ak-preview">{option.preview}</div>}
            {option.pros !== undefined && <Bullets items={option.pros} tone="pro" />}
            {option.cons !== undefined && <Bullets items={option.cons} tone="con" />}
          </article>
        ))}
      </div>
    </>
  )
}

function Decision({ art, card, onPick }: { art: DecisionArtifact; card: ArtifactCard | null; onPick?: (index: number, label: string) => Promise<boolean> }) {
  const { buttons, live, note } = decisionState(art, card)
  const [busy, setBusy] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)
  const pick = async (index: number, label: string): Promise<void> => {
    if (onPick === undefined || busy !== null) return
    setBusy(index)
    setFailed(false)
    const ok = await onPick(index, label)
    setBusy(null)
    setFailed(!ok)
  }
  // Answered elsewhere meanwhile (the server says 409): the reloaded card shows it, so no error line.
  const showFailed = failed && live
  return (
    <div className="ak-card ak-decision">
      <span className="ak-eyebrow">{KIND_LABEL.decision}</span>
      <h2 className="ak-title">{art.question}</h2>
      {art.context !== undefined && <p className="ak-lede">{art.context}</p>}
      <div className="ak-choices">
        {buttons.map((button) => (
          <div key={button.id} className="ak-choice">
            <button type="button" className={`ak-btn${button.recommended ? " ak-primary" : ""}${button.chosen ? " ak-chosen" : ""}`} disabled={!live || busy !== null} aria-pressed={button.chosen} onClick={() => void pick(button.index, button.label)}>
              {button.chosen ? "✓ " : ""}
              {button.label}
            </button>
            {(button.why !== undefined || button.recommended) && (
              <span className="ak-why">
                {button.why}
                {button.recommended ? `${button.why === undefined ? "" : " "}(recommended)` : ""}
              </span>
            )}
          </div>
        ))}
      </div>
      {showFailed && <p className="ak-note ak-needs-text" role="alert">That did not go through. Try again.</p>}
      {note !== null && <p className="ak-note">{note}</p>}
    </div>
  )
}

function Plan({ art }: { art: PlanArtifact }) {
  const progress = planProgress(art)
  return (
    <>
      <Head eyebrow={KIND_LABEL.plan} title={art.title} summary={art.summary}>
        <div className="ak-bar" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done} aria-label="Steps done">
          <i style={{ width: `${progress.percent}%` }} />
        </div>
        <span className="ak-note">
          {progress.done} of {progress.total} steps done
        </span>
      </Head>
      {art.waiting !== undefined && (
        <div className="ak-callout ak-needs">
          <b>Waiting on you</b>
          <span>{art.waiting}</span>
        </div>
      )}
      <ol className="ak-steps">
        {planSteps(art).map(({ group, step }, index) => (
          <li key={index} className={`ak-step ak-s-${step.status}`}>
            {group !== undefined && <span className="ak-group">{group}</span>}
            <div className="ak-step-row">
              <span className="ak-n">{step.status === "done" ? "✓" : index + 1}</span>
              <div className="ak-step-text">
                <div className="ak-t">{step.title}</div>
                {step.detail !== undefined && <div className="ak-d">{step.detail}</div>}
              </div>
              <Pill text={STATUS_LABEL[step.status]} tone={STATUS_TONE[step.status]} />
            </div>
          </li>
        ))}
      </ol>
    </>
  )
}

// card and onPick: only a decision uses them.
export function ArtifactDraw({ artifact, card = null, onPick }: { artifact: Artifact; card?: ArtifactCard | null; onPick?: (index: number, label: string) => Promise<boolean> }) {
  return (
    <div className="ak" data-artifact={artifact.type} aria-label={artifactTitle(artifact)}>
      {artifact.type === "report" && <Report art={artifact} />}
      {artifact.type === "compare" && <Compare art={artifact} />}
      {artifact.type === "decision" && <Decision art={artifact} card={card} onPick={onPick} />}
      {artifact.type === "plan" && <Plan art={artifact} />}
    </div>
  )
}
