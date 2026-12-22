import { useCallback, useEffect, useRef, useState } from "react"
import type { PhoneDecision, PhoneLeadView } from "../../src/shared/phone.js"
import { setRefusedHandler, setUnauthorizedHandler } from "./apiFetch.js"
import { App } from "./App.js"
import { Avatar } from "./Avatar.js"
import { loadCustomThemes } from "./customThemesStore.js"
import { afterScopeCheck, afterUnauthorized, type DeviceScope, type DeviceScreen, deviceScreen, pairCodeFromLocation, pairedText, scopeOf, SIGNED_OUT_NOTE, signedInText } from "./deviceView.js"
import { codeFromInput, isStandalone } from "./homeScreen.js"
import { copyText } from "./clipboard.js"
import { SystemLineRow } from "./SystemLineRow.js"
import { FormattedText } from "./FormattedText.js"
import { cardBox, keepBox, type KeptText, keptText, PHONE_LEAD_BOX, unsentTexts } from "./keptText.js"
import { LeadIcon } from "./LeadIcon.js"
import { PhoneSet } from "./PhoneSet.js"
import { ResearchPill, ResearchSwitch, researchLines, useResearch } from "./ResearchFirst.js"
import { leadDeskErrorText } from "./leadDesk.js"
import { answerCard, answerCardTyped, dismissCard, fetchMe, fetchPhoneLead, pairPhone, sendLeadJob, sendToLeadPane } from "./phoneApi.js"
import { aboutPrefix, guessDeviceName, NO_VOICE_HINT, pairErrorText, PHONE_HTTP_SHORT, PLAIN_HTTP_WARNING, sendRoute, showsHttpWarning } from "./phoneView.js"
import { STAND_QUESTION } from "./standAsk.js"
import { KeptTextContext } from "./useKeptBox.js"

const POLL_MS = 3000

type Screen = { kind: "loading" } | DeviceScreen | { kind: "paired"; name: string; scope: DeviceScope }

// A device's page: pair once; then a Full access device gets the whole app, a Lead only one the Lead's chat, its open Decision cards and "Where we stand". No voice.
export function PhoneApp() {
  const [screen, setScreen] = useState<Screen>({ kind: "loading" })
  const [whyOpen, setWhyOpen] = useState(false)
  // Typed text outlives the app and the Lead's page here, so a sign-out or a scope change never drops it.
  const [kept] = useState(keptText)
  const decide = useCallback(async (): Promise<void> => {
    const me = await fetchMe()
    setScreen(deviceScreen(me, Date.now()))
  }, [])
  const shown = useRef(screen.kind)
  shown.current = screen.kind
  const checking = useRef(false)
  useEffect(() => {
    void decide()
    // Removed or timed out while in use: back to the pair screen, from any call.
    setUnauthorizedHandler(() => setScreen((current) => afterUnauthorized(current) ?? current))
    // Refused in the whole app: ask once whether the computer took this device down to Lead only.
    setRefusedHandler(() => {
      if (shown.current !== "full" || checking.current) return
      checking.current = true
      void fetchMe()
        .then((me) => setScreen((current) => afterScopeCheck(current, me) ?? current))
        .finally(() => {
          checking.current = false
        })
    })
    return () => {
      setUnauthorizedHandler(null)
      setRefusedHandler(null)
    }
  }, [decide])
  useEffect(() => {
    // Custom themes are the computer's; a Full access device shows them too.
    if (screen.kind === "full") void loadCustomThemes()
  }, [screen.kind])
  const signedOut = useCallback(() => setScreen({ kind: "pair", note: SIGNED_OUT_NOTE }), [])
  const open = (): void => {
    if (/\/pair\/?$/.test(window.location.pathname)) window.history.replaceState(null, "", "/")
    setScreen({ kind: "loading" })
    void decide()
  }
  if (screen.kind === "full") return (
    <KeptTextContext.Provider value={kept}>
      <App kept={kept} />
    </KeptTextContext.Provider>
  )
  return (
    <div className="phone bubble-chat">
      {showsHttpWarning(window.location.protocol) && (
        <div className="banner phone-warn" role="note">
          <span>{PHONE_HTTP_SHORT}</span>
          <button type="button" className="link" aria-expanded={whyOpen} onClick={() => setWhyOpen(!whyOpen)}>
            {whyOpen ? "Hide" : "Why"}
          </button>
          {whyOpen && <p>{PLAIN_HTTP_WARNING}</p>}
        </div>
      )}
      {screen.kind === "loading" && <p className="muted phone-loading">Loading…</p>}
      {screen.kind === "pair" && <PairScreen note={screen.note} unsent={unsentTexts([kept.drafts, kept.boxes])} onPaired={(name, scope) => setScreen({ kind: "paired", name, scope })} />}
      {screen.kind === "paired" && <PairedScreen name={screen.name} scope={screen.scope} onOpen={open} />}
      {screen.kind === "lead" && <LeadScreen kept={kept} onSignedOut={signedOut} />}
    </div>
  )
}

function PairScreen({ note, unsent, onPaired }: { note: string | null; unsent: string[]; onPaired: (name: string, scope: DeviceScope) => void }) {
  const [code, setCode] = useState(() => pairCodeFromLocation(window.location.pathname, window.location.hash) ?? "")
  const [name, setName] = useState(() => guessDeviceName(navigator.userAgent))
  const [error, setError] = useState<string | null>(note)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    // The code is in the field now; it doesn't stay in the address bar or history.
    if (window.location.hash !== "") window.history.replaceState(null, "", window.location.pathname)
  }, [])
  const submit = async (): Promise<void> => {
    if (busy || code.length !== 8) return
    setBusy(true)
    setError(null)
    const result = await pairPhone(code, name.trim())
    if (!result.ok) {
      setBusy(false)
      setError(pairErrorText(result.error, result, Date.now()))
      if (result.error !== "wrong_code") setCode("")
      return
    }
    // The device's scope is the computer's choice; ask for it rather than guess.
    const me = await fetchMe()
    setBusy(false)
    onPaired(me.ok ? me.value.name : result.value.name, me.ok ? scopeOf(me.value.scope) : "lead")
  }
  return (
    <form
      className="phone-pair"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <Avatar name="Got6" size="large" lead />
      <h1>Pair with Got6</h1>
      <p className="muted small">{window.location.host}</p>
      <p className="muted">Type the code shown on your computer under Settings, Devices.</p>
      <label className="phone-digits">
        <span className="visually-hidden">Code</span>
        <input value={code} onChange={(event) => setCode(codeFromInput(event.target.value))} inputMode="text" autoCapitalize="characters" autoComplete="one-time-code" spellCheck={false} />
        {Array.from({ length: 8 }, (_, at) => (
          <span key={at} className={code[at] !== undefined ? "f" : ""} aria-hidden="true">
            {code[at] ?? ""}
          </span>
        ))}
      </label>
      <label className="phone-field">
        <small>Name this device</small>
        <input value={name} onChange={(event) => setName(event.target.value.slice(0, 40))} maxLength={40} />
      </label>
      {error !== null && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn primary phone-big" disabled={busy || code.length !== 8}>
        {busy ? "Pairing…" : "Pair"}
      </button>
      <p className="muted small">{isStandalone() ? "A scanned QR code opens your browser, not this app. Type or paste the code here." : "Scanned the QR code? The code fills in by itself."}</p>
      <UnsentText texts={unsent} where="It goes back in its box when you pair again in this tab." />
    </form>
  )
}

function PairedScreen({ name, scope, onOpen }: { name: string; scope: DeviceScope; onOpen: () => void }) {
  return (
    <div className="phone-pair phone-paired">
      <span className="phone-paired-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </span>
      <h1>Paired</h1>
      <p>{pairedText(name, scope)}</p>
      <p className="muted small">{signedInText(scope)} Remove it any time from Settings, Devices on the computer.</p>
      <button type="button" className="btn primary phone-big" onClick={onOpen}>
        Open Got6
      </button>
    </div>
  )
}

// Text that wasn't sent, to copy: on the pair page after a sign-out, and on the Lead's page for text left in the whole app.
function UnsentText({ texts, where }: { texts: string[]; where: string }) {
  const [copied, setCopied] = useState(false)
  if (texts.length === 0) return null
  const all = texts.join("\n\n")
  return (
    <section className="phone-answer" aria-label="Unsent text">
      <p className="muted small">
        Not sent yet. {where}
      </p>
      <textarea readOnly value={all} rows={Math.min(6, all.split("\n").length + 1)} aria-label="Unsent text" />
      <button type="button" className="btn small" onClick={() => void copyText(all).then(setCopied)}>
        {copied ? "Copied" : "Copy"}
      </button>
    </section>
  )
}

function LeadScreen({ kept, onSignedOut }: { kept: KeptText; onSignedOut: () => void }) {
  const [view, setView] = useState<PhoneLeadView | null>(null)
  const [failed, setFailed] = useState(false)
  const load = useCallback(async (): Promise<void> => {
    const result = await fetchPhoneLead()
    if (!result.ok && result.status === 401) return onSignedOut()
    setFailed(!result.ok)
    if (result.ok) setView(result.value)
  }, [onSignedOut])
  useEffect(() => {
    void load()
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load()
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [load])
  const end = useRef<HTMLDivElement>(null)
  const count = (view?.messages.length ?? 0) + (view?.decisions.length ?? 0) + (view?.sets.length ?? 0)
  // Braces: newer browsers return a Promise from scrollIntoView, and an effect must not return one.
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" })
  }, [count])
  const cards = useRef<HTMLElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)

  // Text stays in the box until the server took it; one send at a time.
  const [text, setText] = useState(() => kept.boxes.get(PHONE_LEAD_BOX) ?? "")
  useEffect(() => keepBox(kept, PHONE_LEAD_BOX, text), [kept, text])
  const [sending, setSending] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const send = async (words: string, fromBox: boolean): Promise<void> => {
    if (sending || words.trim() === "") return
    setSending(true)
    setNote(null)
    const route = sendRoute(view)
    const result = route.kind === "message" ? await sendToLeadPane(route.paneId, words) : await sendLeadJob(words)
    setSending(false)
    if (!result.ok && result.status === 401) return onSignedOut()
    if (!result.ok) return setNote(`Not sent: ${leadDeskErrorText(result.error)}`)
    if (fromBox) setText("")
    await load()
  }

  // Research first: its cards sit in the chat by time, its switch by the box.
  const research = useResearch()
  const cardsNow = researchLines(research, Date.now())
  const chat = [...(view?.messages ?? []).map((message) => ({ at: Date.parse(message.at), message, card: null })), ...cardsNow.map((card) => ({ at: card.at, message: null, card }))].sort((a, b) => a.at - b.at)

  const lead = view?.lead ?? null
  const leadName = lead?.name ?? "Lead"
  const decisions = view?.decisions ?? []
  const sets = view?.sets ?? []
  // A set is one item, like a card.
  const waiting = decisions.length + sets.length
  // "Other…" on a card: the question goes in front of what's already in the box, which stays.
  const other = (title: string): void => {
    setText((current) => aboutPrefix(current, title))
    box.current?.focus()
  }
  return (
    <div className="phone-lead">
      <header className="phone-head">
        <span className="phone-av" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
          </svg>
        </span>
        <div>
          <b>{leadName}</b>
          <small className="muted">{lead === null ? "not started" : lead.running ? lead.status : "not running; a message starts it"}</small>
        </div>
        {view?.paused === true && <span className="tag">Paused</span>}
      </header>
      {failed && <p className="inline-error small">Can't reach Got6 right now. Still trying.</p>}
      <ol className="phone-chat" aria-live="polite">
        {chat.map(({ message, card }) => {
          if (message === null) return <li key={card.key}>{card.node}</li>
          if (message.full !== undefined) return <SystemLineRow key={message.id} line={message.text} full={message.full} at={message.at} />
          if (message.from === "note")
            return (
              <li key={message.id} className="phone-note">
                {message.text}
              </li>
            )
          const mine = message.from === "me"
          return (
            <li key={message.id} className={`msg bubble-${mine ? "mine" : "theirs"}`}>
              <div className="bubble-col">
                <div className="msg-main msg-bubble">
                  {!mine && <div className="who">{message.name}</div>}
                  <div className="msg-text">
                    <FormattedText id={message.id} text={message.text} paths={false} />
                  </div>
                </div>
              </div>
            </li>
          )
        })}
        {view !== null && chat.length === 0 && <li className="muted">No messages yet.</li>}
      </ol>
      {waiting > 0 && (
        <section ref={cards} className="phone-cards" aria-label="Decisions">
          {sets.map((set) => (
            <PhoneSet key={set.id} set={set} leadName={leadName} onChanged={() => void load()} onSignedOut={onSignedOut} />
          ))}
          {decisions.map((decision) => (
            <PhoneDecisionCard key={decision.id} decision={decision} kept={kept} onOther={other} onDone={() => void load()} onSignedOut={onSignedOut} />
          ))}
        </section>
      )}
      <div ref={end} />
      <form
        className="phone-compose"
        onSubmit={(event) => {
          event.preventDefault()
          void send(text, true)
        }}
      >
        <div className="phone-chips">
          <button type="button" className="btn small" disabled={sending} onClick={() => void send(STAND_QUESTION, false)}>
            Where we stand?
          </button>
          <ResearchSwitch research={research} />
          {waiting > 0 && (
            <button type="button" className="btn small" onClick={() => cards.current?.scrollIntoView({ block: "start" })}>
              Decisions {waiting}
            </button>
          )}
        </div>
        <ResearchPill research={research} />
        <div className="phone-box">
          <textarea ref={box} value={text} onChange={(event) => setText(event.target.value)} rows={1} placeholder={`Message ${lead?.name ?? "the lead"}`} aria-label="Message" />
          <button type="submit" className="btn primary phone-send" aria-label={sending ? "Sending" : "Send"} disabled={sending || text.trim() === ""}>
            <LeadIcon name="send" />
          </button>
        </div>
        <p className="muted small">{note ?? NO_VOICE_HINT}</p>
        <UnsentText texts={unsentTexts([kept.drafts])} where="This device now reaches the Lead only, so the box it was typed in is gone." />
      </form>
    </div>
  )
}

// The mockup's Decision card. The answers go the same ways as before (the same API calls).
function PhoneDecisionCard({ decision, kept, onOther, onDone, onSignedOut }: { decision: PhoneDecision; kept: KeptText; onOther: (title: string) => void; onDone: () => void; onSignedOut: () => void }) {
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState<number | null>(null)
  const [typed, setTyped] = useState(() => kept.boxes.get(cardBox(decision.id)) ?? "")
  useEffect(() => keepBox(kept, cardBox(decision.id), typed), [kept, decision.id, typed])
  const [typing, setTyping] = useState(decision.options.length === 0 || typed !== "")
  const [error, setError] = useState<string | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const act = async (run: () => ReturnType<typeof dismissCard>, option: number | null, clear: boolean): Promise<void> => {
    if (busy) return
    setBusy(true)
    setPicked(option)
    setError(null)
    const result = await run()
    setBusy(false)
    if (!result.ok && result.status === 401) return onSignedOut()
    if (!result.ok) {
      setPicked(null)
      return setError(leadDeskErrorText(result.error, result.device))
    }
    if (clear) setTyped("")
    onDone()
  }
  const line = decision.why !== "" ? decision.why : decision.context
  return (
    <article className="phone-deci" aria-label={decision.question}>
      <div className="h">
        <span>Decision · needs you</span>
        {decision.raisedBy !== null && <span className="from">From {decision.raisedBy}</span>}
      </div>
      <p className="q">{decision.question}</p>
      {line !== null && line !== "" && <p className="why">{line}</p>}
      <div className="o">
        {decision.options.map((option, index) => (
          <button key={index} type="button" className={`btn${decision.pick === index ? " rec" : ""}${picked === index ? " primary" : ""}`} disabled={busy || (picked !== null && picked !== index)} onClick={() => void act(() => answerCard(decision.id, index, option), index, false)}>
            {option}
            {decision.pick === index && <small> · recommended</small>}
          </button>
        ))}
        {decision.options.length > 0 && !typing && (
          <button
            type="button"
            className="btn else"
            disabled={busy}
            onClick={() => {
              setTyping(true)
              window.setTimeout(() => field.current?.focus(), 0)
            }}
          >
            Something else…
          </button>
        )}
        {typing && (
          <form
            className="phone-answer"
            onSubmit={(event) => {
              event.preventDefault()
              if (typed.trim() !== "") void act(() => answerCardTyped(decision.id, typed.trim()), null, true)
            }}
          >
            <textarea ref={field} rows={2} value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="Type your answer" aria-label={`Your answer: ${decision.question}`} />
            <button type="submit" className="btn primary" disabled={busy || typed.trim() === ""}>
              Send
            </button>
          </form>
        )}
      </div>
      <div className="foot">
        <button type="button" className="link" onClick={() => onOther(decision.question)}>
          Discuss in chat
        </button>
        <button type="button" className="link" disabled={busy} onClick={() => void act(() => dismissCard(decision.id), null, false)}>
          Dismiss
        </button>
      </div>
      {error !== null && (
        <p className="inline-error small" role="alert">
          {error}
        </p>
      )}
    </article>
  )
}
