import { useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react"
import { MAX_ANSWER_TEXT, questionOf } from "../../src/shared/leadDesk.js"
import { cardQuestion } from "./leadHome.js"
import { draftOf, nextOpen, textAction, afterPause, withBase, pickText, progressText, prunePicks, readPlaces, setCards, setProgress, startPlace, stepSet, SUMMARY, summaryRows, sendNowText, writePlace, type SetPick } from "./deckSets.js"
import { leadDeskErrorText } from "./leadDesk.js"
import { clearDraft, saveDraft } from "./leadDeskApi.js"
import { HapticHit } from "./HapticHit.js"
import { LeadIcon } from "./LeadIcon.js"
import { tap } from "./haptics.js"
import type { DeckItem } from "./deckCards.js"
import type { CardContext } from "./LeadCards.js"

// One card set on the deck: a question at a time with Back and Next, the owner's pick kept as a draft, then a summary and one Send.

function storage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

interface SetCardProps {
  item: Extract<DeckItem, { kind: "set" }>
  context: CardContext
  focusRef: RefObject<HTMLElement | null> | null
  rising: boolean
  busy: boolean
  error: string | null
  // Pager and ⋯ menu, drawn by the deck (they belong to the whole deck, not the set).
  top: ReactNode
  onSend: (early: boolean) => void
}

export function SetCard({ item, context, focusRef, rising, busy, error, top, onSend }: SetCardProps) {
  const { set } = item
  // Picks made here, shown at once; the server's copy replaces them when the view refreshes.
  const [mine, setMine] = useState<Readonly<Record<string, SetPick>>>({})
  const [at, setAt] = useState<string>(() => startPlace(set, {}, readPlaces(storage())[set.id] ?? null))
  const [typing, setTyping] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const place = startPlace(set, mine, at)
  const cards = setCards(set)
  const card = cards.find((one) => one.id === place)
  const progress = setProgress(set, mine)
  const unanswered = progress.total - progress.answered
  const shownError = problem ?? error

  // The server's drafts are the truth (they may come from another device): drop a pick once the server has it.
  useEffect(() => {
    setMine((current) => prunePicks(set, current))
  }, [set])

  useEffect(() => {
    writePlace(storage(), set.id, place)
  }, [set.id, place])

  const go = (next: string | null): void => {
    if (next === null) return
    setAt(next)
    setTyping(false)
    setConfirming(false)
  }

  const choose = (id: string, picked: SetPick, shown: string, advance = true): void => {
    const was = mine[id]
    const base = set.cards.find((one) => one.id === id)
    const pick = base === undefined ? picked : withBase(picked, base)
    const next = { ...mine, [id]: pick }
    setMine(next)
    setProblem(null)
    if (advance) go(nextOpen(set, next, id))
    void saveDraft(set.id, id, pick.option, shown).then((result) => {
      context.onChanged()
      if (result.ok) return
      setMine((current) => {
        const kept = { ...current }
        if (was === undefined) delete kept[id]
        else kept[id] = was
        return kept
      })
      if (advance) setAt(id)
      setProblem(leadDeskErrorText(result.error, result.device))
    })
  }

  // The typed answer was emptied: the local pick goes at once and the draft is taken off on the server.
  const clearText = (id: string): void => {
    setMine((current) => {
      if (!(id in current)) return current
      const { [id]: _gone, ...kept } = current
      return kept
    })
    setProblem(null)
    void clearDraft(set.id, id).then((result) => {
      context.onChanged()
      if (!result.ok) setProblem(leadDeskErrorText(result.error, result.device))
    })
  }

  const rows = summaryRows(set, mine)
  const label = card === undefined ? `${set.title}, summary` : questionOf(card)
  return (
    <article ref={focusRef} tabIndex={-1} className={`deck-card deck-set${cards.some((one) => one.priority === "blocking") ? " block" : ""}${rising ? " rise" : ""}`} aria-label={`${set.title}: ${label}`}>
      <div className="deck-top">{top}</div>
      <p className="deck-set-head">
        <b>{set.title}</b>
        <span className="deck-set-count" aria-label={`${progress.answered} of ${progress.total} answered`}>
          {progressText(progress)}
        </span>
      </p>
      {card !== undefined ? (
        <SetQuestion key={card.id} card={card} context={context} pick={draftOf(card, mine, card.id)} busy={busy} typing={typing} onTyping={setTyping} onChoose={(pick, shown, advance) => choose(card.id, pick, shown, advance)} onClear={() => clearText(card.id)} />
      ) : (
        <ol className="deck-set-rows" aria-label="Your answers">
          {rows.map((row) => (
            <li key={row.id}>
              <button type="button" className="deck-set-row" onClick={() => go(row.id)}>
                <span className="deck-set-n">{row.number}</span>
                <span className="deck-set-rq">{row.question}</span>
                <span className={`deck-set-ra${row.answer === null ? " none" : ""}`}>{row.answer ?? "No answer"}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {confirming && (
        <p className="small lead-confirm confirm-box" role="alert">
          {sendNowText(unanswered)}{" "}
          <button type="button" className="btn small send" autoFocus disabled={busy || !context.engineUp} onClick={() => { tap(); setConfirming(false); onSend(true) }}>
            Send
            <HapticHit />
          </button>{" "}
          <button type="button" className="link small" onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </p>
      )}
      <div className="deck-set-foot">
        <button type="button" className="btn" disabled={stepSet(set, place, -1) === null} onClick={() => go(stepSet(set, place, -1))}>
          Back
        </button>
        {card !== undefined ? (
          <button type="button" className="btn" onClick={() => go(stepSet(set, place, 1))}>
            {stepSet(set, place, 1) === SUMMARY ? "Summary" : "Next"}
          </button>
        ) : (
          <button type="button" className="btn primary" disabled={busy || !context.engineUp || unanswered > 0} onClick={() => { tap(); onSend(false) }}>
            Send answers
            <HapticHit />
          </button>
        )}
        {unanswered > 0 && (
          <button type="button" className="link deck-set-now" disabled={busy || !context.engineUp} onClick={() => setConfirming(true)}>
            Send now
          </button>
        )}
      </div>
      {shownError !== null && (
        <p className="inline-error" role="alert">
          {shownError}
        </p>
      )}
    </article>
  )
}

function SetQuestion({ card, context, pick, busy, typing, onTyping, onChoose, onClear }: { card: ReturnType<typeof setCards>[number]; context: CardContext; pick: SetPick | null; busy: boolean; typing: boolean; onTyping: (typing: boolean) => void; onChoose: (pick: SetPick, shown: string, advance?: boolean) => void; onClear: () => void }) {
  const { question, context: said } = cardQuestion(card, context.messages)
  const [text, setText] = useState(pick !== null && pick.option === null ? (pick.text ?? "") : "")
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (typing) field.current?.focus({ preventScroll: true })
  }, [typing])
  // Typed text is kept as a draft as it is typed (after a pause, and at once when the field is left), staying on the question.
  const keep = (): void => {
    const action = textAction(pick, text)
    if (action?.kind === "save") onChoose({ option: null, text: action.text }, action.text, false)
    else if (action?.kind === "clear") onClear()
  }
  // An answer that arrives from another device replaces what is in the field, unless the owner is typing in it.
  const seen = pick === null ? "" : pick.option === null ? (pick.text ?? "") : ""
  useEffect(() => {
    if (document.activeElement !== field.current) setText(seen)
  }, [seen])
  const keepRef = useRef(keep)
  keepRef.current = keep
  useEffect(() => {
    return afterPause(() => keepRef.current())
  }, [text])
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (text.trim() !== "") onChoose({ option: null, text: text.trim() }, text.trim())
  }
  const typed = pick !== null && pick.option === null
  return (
    <>
      <p className="deck-q">{question}</p>
      {said !== null && <p className="deck-ctx">{said}</p>}
      <div className="deck-acts deck-set-opts" role="group" aria-label={question}>
        {card.options.map((label, option) => {
          const chosen = pick?.option === option
          return (
            <button key={label} type="button" className={`btn${chosen ? " primary done" : ""}`} disabled={busy || !context.engineUp} aria-pressed={chosen} onClick={() => { tap(); onChoose({ option }, label) }}>
              {chosen && <LeadIcon name="check" />}
              {label}
              <HapticHit />
            </button>
          )
        })}
        <button type="button" className={`btn ghost${typed ? " chosen" : ""}`} aria-pressed={typed} onClick={() => onTyping(!typing)}>
          {typed ? <LeadIcon name="check" /> : null}
          Other…
        </button>
      </div>
      {typed && !typing && <p className="deck-ctx">You said: {pickText(card, pick)}</p>}
      {(typing || card.options.length === 0) && (
        <form className="lead-typed" onSubmit={submit}>
          <textarea ref={field} rows={2} maxLength={MAX_ANSWER_TEXT} value={text} placeholder="Type your answer" aria-label={`Your answer: ${questionOf(card)}`} onChange={(event) => setText(event.target.value)} onBlur={keep} />
          <button type="submit" className="btn primary" disabled={busy || text.trim() === ""}>
            Save
          </button>
        </form>
      )}
    </>
  )
}
