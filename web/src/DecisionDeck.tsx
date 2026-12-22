import { useContext, useEffect, useRef, useState, type FormEvent, type RefObject, type TouchEvent } from "react"
import { swipeStep } from "./leadShell/leadShellCards.js"
import type { CapChoice } from "../../src/shared/spendCap.js"
import { confirmText } from "../../src/shared/cardActions.js"
import { MAX_ANSWER_TEXT, questionOf, type Decision } from "../../src/shared/leadDesk.js"
import type { SetView } from "../../src/shared/cardSets.js"
import { answerPermission } from "./api.js"
import { BugDraftPreview } from "./BugDraftPreview.js"
import { AskCall } from "./AskCall.js"
import { aboutText, askChoice, askOptions, canRetry, CAP_CHOICES, capLines, decisionLook, deckItems, deckKeyTarget, deckPlace, deliveryFailed, cardOrFirst, failureText, isTypingTarget, itemAbout, itemBlocking, itemFailed, MOTION, nextAfter, proofChecks, stepCard, readDeckHidden, showAbout, type DeckAsk, type DeckItem, type SpendCap, writeDeckHidden } from "./deckCards.js"
import { cardBox, keepBox } from "./keptText.js"
import { Menu } from "./Menu.js"
import type { CardContext, ConversationTarget } from "./LeadCards.js"
import { confirmFor, leadDeskErrorText } from "./leadDesk.js"
import { answerDecision, answerToLead, answerTyped, dismissDecision, retryDelivery, sendSet, type LeadDeskResult } from "./leadDeskApi.js"
import { cardQuestion, optionButtons, whyLines } from "./leadHome.js"
import { LeadIcon } from "./LeadIcon.js"
import { SetCard } from "./SetCard.js"
import { useReplyUsage } from "./ReplyTag.js"
import { ProofThumbs } from "./ProofThumbs.js"
import { proofParts } from "./proofText.js"
import { useProofSources } from "./proofSources.js"
import { tagText } from "./receiptText.js"
import { permissionAskText, permissionBlockedText } from "./permissionText.js"
import { tap } from "./haptics.js"
import { HapticHit } from "./HapticHit.js"
import { KeptTextContext, useKeptBox } from "./useKeptBox.js"
import "./decisionDeck.css"

// The Decisions deck right over the Lead box: one card at a time, paged with ‹ ›, the pips or ← →.
// Permission asks (Allow / Deny) are cards here too, and only here; no key answers one.

function storage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function reducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
}

interface Leaving {
  item: DeckItem
  // The option picked; null for a typed answer.
  option: number | null
  // Reduced motion: the card stays in place with its check, then swaps.
  still: boolean
}

interface DeckProps {
  decisions: readonly Decision[]
  // Open card sets, one deck item each.
  sets?: readonly SetView[]
  // Allow / Deny asks waiting for the owner.
  asks: readonly DeckAsk[]
  context: CardContext
  // The owner writes something long: the deck steps aside to one line.
  folded: boolean
  // The card to show first, and again when it changes ("Open" on a row).
  startId?: string | null
  // Agents paused at their token cap (see SpendCap).
  caps?: readonly SpendCap[]
  // Raise, Allow once or Stop on a cap card; without it the buttons stay off.
  onCap?: (id: string, choice: CapChoice) => Promise<LeadDeskResult>
  // Told how many cards wait (0 when the deck goes away); the shell view shows the deck by it.
  onCount?: (count: number) => void
  // Page to the first card about this project (a tap on its mark in the shell view); n changes with each tap.
  jump?: { spaceId: string; panes: readonly string[]; cardId: string | null; n: number } | null
}

export function DecisionDeck({ decisions, sets, asks, context, folded, startId = null, caps, onCap, onCount, jump = null }: DeckProps) {
  const [currentId, setCurrentId] = useState<string | null>(startId)
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => readDeckHidden(storage()))
  const [leaving, setLeaving] = useState<Leaving | null>(null)
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({})
  const [shown, setShown] = useState(false)
  const [rise, setRise] = useState<string | null>(null)
  // A card takes focus itself, never an answer button: one more Enter must not answer the next card unread.
  const askFocus = useRef<HTMLElement>(null)
  const cards = deckItems({ decisions, asks, ...(sets === undefined ? {} : { sets }), ...(caps === undefined ? {} : { caps }), leaving: gone, hidden })
  const place = deckPlace(cards, currentId)
  const card = cards[place]
  const failedIds = cards.filter(itemFailed).map((item) => item.id).join(",")
  const knownFailed = useRef(new Set<string>())
  const count = useRef(onCount)
  count.current = onCount
  const total = cards.length
  useEffect(() => count.current?.(total), [total])
  useEffect(() => () => count.current?.(0), [])
  const touch = useRef<{ x: number; y: number } | null>(null)

  // A failed answer comes back to the front.
  useEffect(() => {
    for (const id of failedIds === "" ? [] : failedIds.split(",")) {
      if (knownFailed.current.has(id)) continue
      knownFailed.current.add(id)
      setCurrentId(id)
    }
  }, [failedIds])

  useEffect(() => {
    if (startId !== null) setCurrentId(startId)
  }, [startId])

  const jumpN = jump?.n ?? 0
  useEffect(() => {
    if (jump === null) return
    const id = cardOrFirst(cards, jump.cardId, jump.spaceId, new Set(jump.panes))
    if (id === null) return
    setCurrentId(id)
    setShown(true)
    // Only a new tap pages; cards changing meanwhile do not.
  }, [jumpN])

  useEffect(() => {
    if (folded) setShown(false)
  }, [folded])

  // ← and → page the deck when the owner isn't typing.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target instanceof HTMLElement ? event.target : null
      const typing = isTypingTarget(target) || isTypingTarget(document.activeElement instanceof HTMLElement ? document.activeElement : null)
      // Only arrows move; no key answers a card.
      const next = deckKeyTarget(event, cards, card?.id ?? null, typing)
      if (next === null) return
      event.preventDefault()
      setCurrentId(next)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  const kept = useContext(KeptTextContext)
  const setError = (id: string, text: string | null): void =>
    setErrors((current) => {
      const next = { ...current }
      if (text === null) delete next[id]
      else next[id] = text
      return next
    })

  // Sends once; the card leaves at once and comes back, answer kept, if the server refused it.
  const answer = (decision: DeckItem, option: number | null, send: () => Promise<LeadDeskResult>): void => {
    if (leaving !== null) return
    const still = reducedMotion()
    const next = nextAfter(cards, decision.id)
    setError(decision.id, null)
    setLeaving({ item: decision, option, still })
    const swap = (): void => {
      setGone((ids) => new Set(ids).add(decision.id))
      setCurrentId(next)
      setRise(next)
    }
    if (!still) swap()
    window.setTimeout(
      () => {
        if (still) swap()
        setLeaving(null)
        window.setTimeout(() => setRise(null), still ? 0 : MOTION.rise)
      },
      still ? MOTION.reduced : MOTION.out,
    )
    void send().then((result) => {
      if (!result.ok) {
        setGone((ids) => {
          const kept = new Set(ids)
          kept.delete(decision.id)
          return kept
        })
        setCurrentId(decision.id)
        setError(decision.id, leadDeskErrorText(result.error, result.device))
      } else keepBox(kept, cardBox(decision.id), "")
      context.onChanged()
    })
  }

  // Focus goes to the new card's main button once it settled.
  useEffect(() => {
    if (leaving === null && rise !== null) askFocus.current?.focus({ preventScroll: true })
  }, [leaving, rise])

  const hide = (id: string): void => {
    const next = new Set(hidden).add(id)
    setHidden(next)
    writeDeckHidden(storage(), next)
  }

  const act = async (decision: Pick<DeckItem, "id">, run: () => Promise<LeadDeskResult>): Promise<void> => {
    setError(decision.id, null)
    const result = await run()
    if (!result.ok) setError(decision.id, leadDeskErrorText(result.error, result.device))
    context.onChanged()
  }

  // Nothing open: no deck at all.
  if (cards.length === 0 && leaving === null) return null

  if (folded && !shown && card) {
    const blocking = itemBlocking(card)
    const line = card.kind === "ask" ? permissionAskText(card.card.agent, card.card.ask) : card.kind === "cap" ? capLines(card.cap).question : card.kind === "set" ? card.set.title : questionOf(card.decision)
    return (
      <div className="deck deck-folded">
        <button type="button" className="deck-line" onClick={() => setShown(true)} aria-label={`${cards.length} ${cards.length === 1 ? "decision" : "decisions"}: show`}>
          {blocking && <span className="lead-pulse" aria-hidden="true" />}
          <b>
            {cards.length} {cards.length === 1 ? "decision" : "decisions"}
          </b>
          <span className="deck-line-q">{line}</span>
          <span className="deck-line-show">Show</span>
        </button>
      </div>
    )
  }

  const still = leaving?.still === true
  // A swipe sideways pages the deck like ← and →; a touch that starts in a text field is left alone.
  const swipeStart = (event: TouchEvent<HTMLElement>): void => {
    const target = event.target instanceof HTMLElement ? event.target : null
    const at = event.touches[0]
    touch.current = at === undefined || isTypingTarget(target) ? null : { x: at.clientX, y: at.clientY }
  }
  const swipeEnd = (event: TouchEvent<HTMLElement>): void => {
    const from = touch.current
    const at = event.changedTouches[0]
    touch.current = null
    if (from === null || at === undefined || card === undefined || leaving !== null) return
    const step = swipeStep(at.clientX - from.x, at.clientY - from.y)
    const next = step === 0 ? null : stepCard(cards, card.id, step)
    if (next !== null) setCurrentId(next)
  }
  return (
    <section className="deck" onTouchStart={swipeStart} onTouchEnd={swipeEnd} onTouchCancel={() => (touch.current = null)} aria-label={card ? `Decisions, ${place + 1} of ${cards.length}` : "Decisions"}>
      {cards.length > 2 && <span className="deck-sheet s2" aria-hidden="true" />}
      {cards.length > 1 && <span className="deck-sheet s1" aria-hidden="true" />}
      {leaving !== null && !still && (
        <div className="deck-leaving" aria-hidden="true">
          <ItemCard item={leaving.item} cards={cards} index={0} total={0} context={context} picked={leaving.option} error={null} busy focusRef={null} rising={false} onStep={() => undefined} onAnswer={() => undefined} onSend={() => undefined} onTyped={() => undefined} onRetry={() => undefined} onToLead={() => undefined} onDismiss={() => undefined} onHide={() => undefined} />
        </div>
      )}
      {still && leaving !== null ? (
        <ItemCard item={leaving.item} cards={cards} index={place} total={cards.length} context={context} picked={leaving.option} error={null} busy focusRef={null} rising={false} onStep={() => undefined} onAnswer={() => undefined} onSend={() => undefined} onTyped={() => undefined} onRetry={() => undefined} onToLead={() => undefined} onDismiss={() => undefined} onHide={() => undefined} />
      ) : card ? (
        <ItemCard
          key={card.id}
          item={card}
          cards={cards}
          index={place}
          total={cards.length}
          context={context}
          picked={card.kind === "decision" && deliveryFailed(card.decision) ? (card.decision.answer?.option ?? null) : null}
          error={errors[card.id] ?? null}
          busy={leaving !== null}
          capReady={onCap !== undefined}
          focusRef={askFocus}
          rising={rise === card.id && !still}
          onStep={(id) => setCurrentId(id)}
          onAnswer={(option) => {
            // The same answer path as before: the server decides on its own fresh state.
            if (card.kind === "cap") return answer(card, option, async () => (onCap === undefined ? { ok: false, error: "ask_gone" } : onCap(card.id, CAP_CHOICES[option] ?? "stop")))
            if (card.kind === "ask") return answer(card, option, async () => ((await answerPermission(card.card.ask.id, askChoice(option))) ? { ok: true } : { ok: false, error: "ask_gone" }))
            if (card.kind === "set") return
            answer(card, option, () => answerDecision(card.id, option, card.decision.options[option] ?? ""))
          }}
          onSend={(early) => answer(card, null, () => sendSet(card.id, early))}
          onTyped={(text) => answer(card, null, () => answerTyped(card.id, text))}
          onRetry={() => void act(card, () => retryDelivery(card.id))}
          onToLead={() => void act(card, () => answerToLead(card.id))}
          onDismiss={() =>
            void act(card, async () => {
              const result = await dismissDecision(card.id)
              if (result.ok) keepBox(kept, cardBox(card.id), "")
              return result
            })
          }
          onHide={() => hide(card.id)}
        />
      ) : null}
    </section>
  )
}

interface CardProps {
  decision: Decision
  cards: readonly DeckItem[]
  index: number
  // 0: the leaving copy, drawn without paging.
  total: number
  context: CardContext
  // The option shown as chosen: the one just picked, or a failed answer's.
  picked: number | null
  error: string | null
  busy: boolean
  // Where the card takes focus; null in the leaving copy.
  focusRef?: RefObject<HTMLElement | null> | null
  rising: boolean
  onStep: (id: string) => void
  onAnswer: (option: number) => void
  onTyped: (text: string) => void
  onSend: (early: boolean) => void
  onRetry: () => void
  onToLead: () => void
  onDismiss: () => void
  onHide: () => void
}

interface ItemProps extends Omit<CardProps, "decision"> {
  item: DeckItem
  // Something can answer a cap card (Raise / Allow once / Stop).
  capReady?: boolean
}

function ItemCard({ item, focusRef, ...rest }: ItemProps) {
  if (item.kind === "set") {
    const top = rest.total > 0 ? <Pager cards={rest.cards} index={rest.index} onStep={rest.onStep} /> : null
    const paneId = item.set.about.paneId ?? item.set.raisedBy?.paneId ?? null
    const target: ConversationTarget = { workspaceId: item.set.about.workspaceId, paneId, at: Date.parse(item.set.at) }
    return (
      <SetCard
        item={item}
        context={rest.context}
        focusRef={focusRef ?? null}
        rising={rest.rising}
        busy={rest.busy}
        error={rest.error}
        onSend={rest.onSend}
        top={
          <>
            {top}
            <span className="deck-about">{item.set.about.space ?? ""}</span>
            {rest.total > 0 && <CardMenu target={target} context={rest.context} leave={null} onLeave={() => undefined} />}
          </>
        }
      />
    )
  }
  if (item.kind === "ask") return <AskCard item={item} focusRef={focusRef} {...rest} />
  if (item.kind === "cap") return <CapCard item={item} focusRef={focusRef} {...rest} />
  return <DeckCard decision={item.decision} focusRef={focusRef} {...rest} />
}

function Pager({ cards, index, onStep }: { cards: readonly DeckItem[]; index: number; onStep: (id: string) => void }) {
  const prev = cards[index - 1]
  const next = cards[index + 1]
  return (
    <>
      <span className="deck-pager">
        <button type="button" className="deck-nb prev" disabled={!prev} aria-label="Previous decision" onClick={() => prev && onStep(prev.id)}>
          <LeadIcon name="chev" />
        </button>
        <b>{index + 1}</b>&nbsp;of {cards.length}
        <button type="button" className="deck-nb" disabled={!next} aria-label="Next decision" onClick={() => next && onStep(next.id)}>
          <LeadIcon name="chev" />
        </button>
      </span>
      {cards.length > 1 && (
        <span className="deck-pips">
          {cards.map((card, at) => (
            <button
              key={card.id}
              type="button"
              className={`deck-pip${at === index ? " on" : ""}${itemBlocking(card) ? " r" : ""}`}
              aria-label={`Decision ${at + 1} of ${cards.length}`}
              aria-current={at === index || undefined}
              tabIndex={-1}
              onClick={() => onStep(card.id)}
            />
          ))}
        </span>
      )}
    </>
  )
}

// The ⋯ menu: open the conversation, and (decisions only) dismiss or hide. An ask has no dismiss.
function CardMenu({ target, context, leave, onLeave }: { target: ConversationTarget; context: CardContext; leave: "Dismiss" | "Hide" | null; onLeave: () => void }) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const items = [
    ...(target.workspaceId !== null ? [{ label: "Open conversation", icon: "messages" as const, onSelect: () => context.onOpenConversation(target) }] : []),
    ...(leave !== null ? [{ label: leave, icon: "close" as const, onSelect: onLeave }] : []),
  ]
  if (items.length === 0) return null
  return (
    <span className="deck-menu">
      <button ref={button} type="button" className="deck-nb" aria-haspopup="menu" aria-expanded={open} aria-label="More: open conversation, dismiss" onClick={() => setOpen(!open)}>
        <LeadIcon name="more" />
      </button>
      {open && (
        <Menu
          label="Decision"
          className="deck-menu-list"
          anchor={button}
          items={items}
          onClose={(refocus) => {
            setOpen(false)
            if (refocus) button.current?.focus()
          }}
        />
      )}
    </span>
  )
}

function TypedAnswer({ decision, disabled, onTyped }: { decision: Decision; disabled: boolean; onTyped: (text: string) => void }) {
  const [text, setText] = useKeptBox(cardBox(decision.id))
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (text.trim() !== "") onTyped(text)
  }
  return (
    <form className="lead-typed" onSubmit={submit}>
      <textarea rows={2} maxLength={MAX_ANSWER_TEXT} value={text} placeholder="Type your answer" aria-label={`Your answer: ${questionOf(decision)}`} onChange={(event) => setText(event.target.value)} />
      <button type="submit" className="btn primary" disabled={disabled || text.trim() === ""}>
        Send
      </button>
    </form>
  )
}

// A permission ask: the whole call (scrollable), the lead's line if any, then Allow and Deny, equal and neutral.
function AskCard({ item, focusRef, ...props }: Omit<ItemProps, "item"> & { item: Extract<DeckItem, { kind: "ask" }> }) {
  const { cards, index, total, context, picked, busy } = props
  const { ask, agent, space, workspaceId } = item.card
  const [unread, setUnread] = useState(false)
  const text = permissionAskText(agent, ask)
  const blocked = permissionBlockedText(ask)
  const target: ConversationTarget = { workspaceId, paneId: ask.paneId, at: ask.at }
  return (
    <article ref={focusRef} tabIndex={-1} className={`deck-card block${props.rising ? " rise" : ""}`} aria-label={text}>
      <div className="deck-top">
        {total > 0 && <Pager cards={cards} index={index} onStep={props.onStep} />}
        <span className="lead-wait">
          <span className="lead-pulse" aria-hidden="true" />
          Blocking
        </span>
        <span className="deck-about">{[space, agent].filter((part) => part !== "").join(" · ")}</span>
        {total > 0 && <CardMenu target={target} context={context} leave={null} onLeave={() => undefined} />}
      </div>
      <p className="deck-q">{text}</p>
      {blocked !== null && <p className="deck-ctx">{blocked}</p>}
      <AskCall ask={ask} className="permission-call deck-cmd" onUnread={setUnread} />
      {item.advice !== null && <p className="deck-ctx">{`${context.leadName}: ${item.advice}`}</p>}
      <div className="deck-acts" role="group" aria-label={text}>
        {askOptions(ask).map((label, option) => {
          const chosen = picked === option
          return (
            <button key={label} type="button" className={`btn${chosen ? " done" : ""}`} disabled={picked !== null ? !chosen : busy || !context.engineUp || (askChoice(option) !== "deny" && unread)} aria-pressed={chosen || undefined} onClick={() => { if (picked !== null) return; tap(); props.onAnswer(option) }}>
              {chosen && <LeadIcon name="check" />}
              {label}
              <HapticHit />
            </button>
          )
        })}
      </div>
      {props.error !== null && (
        <p className="inline-error" role="alert">
          {props.error}
        </p>
      )}
    </article>
  )
}

// An agent at its token cap: the Blocking look, Raise as the one main button, Allow once and Stop beside it.
function CapCard({ item, focusRef, ...props }: Omit<ItemProps, "item"> & { item: Extract<DeckItem, { kind: "cap" }> }) {
  const { cards, index, total, context, picked, busy } = props
  const { cap } = item
  const lines = capLines(cap)
  return (
    <article ref={focusRef} tabIndex={-1} className={`deck-card block${props.rising ? " rise" : ""}`} aria-label={lines.question}>
      <div className="deck-top">
        {total > 0 && <Pager cards={cards} index={index} onStep={props.onStep} />}
        <span className="lead-wait">
          <span className="lead-pulse" aria-hidden="true" />
          Blocking
        </span>
        <span className="deck-about">{cap.space ?? ""}</span>
      </div>
      <p className="deck-q">{lines.question}</p>
      {lines.context !== null && <p className="deck-ctx">{lines.context}</p>}
      <div className="deck-acts" role="group" aria-label={lines.question}>
        {[lines.more, lines.once, lines.stop].map((label, option) => {
          const chosen = picked === option
          return (
            <button key={label} type="button" className={`btn${option === 0 ? " primary" : ""}${chosen ? " done" : ""}`} disabled={picked !== null ? !chosen : busy || !context.engineUp || props.capReady !== true} aria-pressed={chosen || undefined} onClick={() => { if (picked !== null) return; tap(); props.onAnswer(option) }}>
              {chosen && <LeadIcon name="check" />}
              {label}
              <HapticHit />
            </button>
          )
        })}
      </div>
      {props.error !== null && (
        <p className="inline-error" role="alert">
          {props.error}
        </p>
      )}
    </article>
  )
}

// A proof card's "Spent X", with "· saved Y" only when a baseline was measured: what the reply that raised the card cost.
function SpentLine({ replyId }: { replyId: string | undefined }) {
  const usage = useReplyUsage(replyId)
  if (usage === null) return null
  return <div className="deck-meta">{tagText(usage, "Spent")}</div>
}

function DeckCard(props: CardProps) {
  const { decision, cards, index, total, context, picked, busy } = props
  const [assumedOpen, setAssumedOpen] = useState(false)
  const [confirming, setConfirming] = useState<number | null>(null)
  const failed = deliveryFailed(decision)
  const blocking = decision.priority === "blocking" && !failed
  const { question, context: said } = cardQuestion(decision, context.messages)
  const { why, agentWhy } = whyLines(decision)
  const look = decisionLook(decision)
  const proof = useProofSources(decision.id, look === "proof")
  // The PR's real facts when they are known; else the lead's evidence chips.
  const facts = proofParts(proof)
  const checks = look === "proof" && facts.length === 0 ? proofChecks(decision.chips) : []
  // A proof card's one line is the why, unless the card already says what happened.
  const line = said ?? agentWhy ?? (look === "proof" ? why : null)
  const buttons = optionButtons(decision)
  const sure = confirming === null ? null : confirmFor(decision, confirming)
  const failure = failed ? failureText(decision) : null
  const paneId = decision.about.paneId ?? decision.raisedBy?.paneId ?? null
  const target: ConversationTarget = { workspaceId: decision.about.workspaceId, paneId, at: Date.parse(decision.at), ...(decision.sourceId !== undefined ? { sourceId: decision.sourceId } : {}) }
  const choose = (option: number): void => {
    if (confirmFor(decision, option) !== null) return setConfirming(option)
    props.onAnswer(option)
  }
  return (
    <article ref={props.focusRef} tabIndex={-1} className={`deck-card${blocking ? " block" : ""}${look === "plain" ? "" : ` look-${look}`}${props.rising ? " rise" : ""}`} aria-label={question}>
      <div className="deck-top">
        {total > 0 && <Pager cards={cards} index={index} onStep={props.onStep} />}
        {blocking && (
          <span className="lead-wait">
            <span className="lead-pulse" aria-hidden="true" />
            Blocking
          </span>
        )}
        <span className="deck-about">{showAbout(decision, cards.map(itemAbout)) ? aboutText(decision) : ""}</span>
        {total > 0 && <CardMenu target={target} context={context} leave={failed ? "Hide" : "Dismiss"} onLeave={failed ? props.onHide : props.onDismiss} />}
      </div>
      <p className="deck-q">{question}</p>
      {line !== null && <p className="deck-ctx">{line}</p>}
      {look === "proof" && (facts.length > 0 || checks.length > 0 || proof?.shots !== undefined) && (
        <div className="deck-meta" aria-label="Checks">
          {facts.map((part) => (
            <span key={part.text} className={part.tone === "ok" ? "ok" : part.tone === "bad" ? "bad" : undefined}>
              {part.text}
            </span>
          ))}
          {checks.map((check) => (
            <span key={check.text} className={check.ok ? "ok" : undefined}>
              {check.ok ? "✓ " : ""}
              {check.text}
            </span>
          ))}
          {proof?.shots !== undefined && <ProofThumbs before={proof.shots.before} after={proof.shots.after} />}
        </div>
      )}
      {look === "proof" && <SpentLine replyId={proof?.replyId ?? decision.sourceId} />}
      {picked === null && <BugDraftPreview actions={decision.actions} />}
      {decision.options.length === 0 ? (
        failed ? (
          <p className="deck-ctx">You said: {decision.answer?.text ?? ""}</p>
        ) : (
          <TypedAnswer decision={decision} disabled={busy || !context.engineUp} onTyped={props.onTyped} />
        )
      ) : (
        <div className="deck-acts" role="group" aria-label={question}>
          {buttons.map((button) => {
            const chosen = picked === button.index
            // Under a pick, the other choices are small links.
            const small = look !== "plain" && !button.primary && !chosen
            return (
              <button
                key={button.index}
                type="button"
                className={`${small ? "link sec2" : "btn"}${button.primary && picked === null ? " primary" : ""}${chosen ? (failed ? " chosen" : " primary done") : ""}${confirming === button.index ? " confirming" : ""}`}
                title={button.primary ? `${context.leadName}'s pick` : undefined}
                disabled={picked !== null ? !chosen : busy || !context.engineUp}
                aria-pressed={chosen || undefined}
                onClick={() => { if (picked !== null) return; tap(); choose(button.index) }}
              >
                {chosen ? <LeadIcon name="check" /> : button.primary && <LeadIcon name="spark" className="lead-spark" />}
                {button.label}
                <HapticHit />
              </button>
            )
          })}
          {picked === null && (
            <button type="button" className={look === "plain" ? "btn ghost" : "link sec2"} onClick={() => context.onOther(questionOf(decision))}>
              Other…
            </button>
          )}
        </div>
      )}
      {sure !== null && confirming !== null && (
        <p className="small lead-confirm confirm-box" role="alert">
          <b>Not done yet.</b> {confirmText(sure)}{" "}
          <button
            type="button"
            className="btn small send"
            autoFocus
            disabled={busy || !context.engineUp}
            onClick={() => {
              tap()
              setConfirming(null)
              props.onAnswer(confirming)
            }}
          >
            Yes
            <HapticHit />
          </button>{" "}
          <button type="button" className="link small" onClick={() => setConfirming(null)}>
            No
          </button>
        </p>
      )}
      {failure !== null && (
        <p className="deck-quiet" role="status">
          <span className="deck-quiet-dot" aria-hidden="true" />
          <span>{failure}</span>
          <span className="deck-quiet-acts">
            {canRetry(decision) && (
              <button type="button" className="link" disabled={!context.engineUp} onClick={props.onRetry}>
                Retry
              </button>
            )}
            {canRetry(decision) && <span className="deck-sep">·</span>}
            <button type="button" className="link" disabled={!context.engineUp} onClick={props.onToLead}>
              Send to {context.leadName}
            </button>
          </span>
        </p>
      )}
      {(why !== null || decision.assumed.length > 0) && !failed && !(look === "proof" && decision.assumed.length === 0) && (
        <div className="deck-why">
          {why !== null && look !== "proof" && (
            <>
              <b>Why</b>
              <span className="deck-why-text">{why}</span>
            </>
          )}
          {decision.assumed.length > 0 && (
            <button type="button" className={`link deck-fold${assumedOpen ? " open" : ""}`} aria-expanded={assumedOpen} onClick={() => setAssumedOpen(!assumedOpen)}>
              What I assumed <LeadIcon name="chev" />
            </button>
          )}
        </div>
      )}
      {assumedOpen && !failed && (
        <ul className="deck-assumed">
          {decision.assumed.map((assumed) => (
            <li key={assumed}>{assumed}</li>
          ))}
        </ul>
      )}
      {props.error !== null && (
        <p className="inline-error" role="alert">
          {props.error}
        </p>
      )}
    </article>
  )
}
