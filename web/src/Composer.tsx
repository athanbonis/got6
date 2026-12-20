import { Fragment, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react"
import { ENGINE_DOWN_TEXT } from "./bannerText.js"
import type { Agent } from "../../src/shared/types.js"
import type { PastedRange } from "../../src/shared/pastedText.js"
import type { AgentRenameResult, RenameResult, SendResult } from "./api.js"
import { agentRenameErrorText } from "./agentRename.js"
import { caretScrollTop, chatWindowRoom, composerHeight } from "./chatLayout.js"
import { useWide } from "./useWide.js"
import { shownHeight } from "./phoneScreen.js"
import { briefDispatch, hintKeyAction, oldCommandNote, parseBriefCommand, parseCommand, parseStatusCommand, resolveEndTarget, resolveRenameTarget } from "./commands.js"
import { commandWarning, got6Action, got6Entries, groupStarts, LEAD_OWN_COMMANDS, ownCommandOf, slashMenu, slashQuery, type SlashEntry } from "./slashMenu.js"
import { ArtifactsReply } from "./ArtifactsReply.js"
import { IDLE_REASON, kindLabel, switchBusy, type SwitchPreset } from "./agentControls.js"
import { loadAgentCommands, useAgentCommands } from "./useAgentCommands.js"
import { commandWord } from "./pendingSend.js"
import type { AgentCommand } from "../../src/shared/agentCommand.js"
import { composerHint, resolveTarget, textAfterSend, withMention, type TargetError } from "./derive.js"
import type { SendPhase } from "./drafts.js"
import { standupErrorText, isCommandQuestion, type StandupResult } from "./standup.js"
import { sendErrorText } from "./sendErrors.js"
import { renameErrorText } from "./spaceManage.js"
import { ACCEPT_ATTRIBUTE, attachmentBlock, BLOCK_TEXT, pastedImages, readyIds } from "./attachments.js"
import { AttachmentChips } from "./AttachmentChips.js"
import { Avatar } from "./Avatar.js"
import { useAttachments } from "./useAttachments.js"
import { activeStyles, applyEdit, continueList, formatEdit, formatForKey, type FormatStyle, type Selection, type TextEdit } from "./composeFormat.js"
import { FormatBar, SELECTION_STYLES } from "./FormatBar.js"
import { insideOpenFence } from "./codeFence.js"
import { expandPastes, isLongPaste, normalizePaste, pasteToken, pasteTokens, tokenDeleteEdit, type PasteToken } from "./pastedText.js"
import { isKeptPaste, keepPaste, keptPaste } from "./pasteStore.js"
import { PasteChip } from "./PasteChip.js"
import { ComposeHighlight } from "./ComposeHighlight.js"
import { parseShellText, shellErrorText, shellPaneOf } from "./shellCommand.js"
import { useShellFolder } from "./useShellRuns.js"
import { emojiMatches, emojiPickEdit, emojiQuery, typedConversion, undoneCaret, type EmojiConversion, type EmojiUndo } from "./emojiTyping.js"
import { withPrefix } from "./leadChat.js"
import { useChatAutocomplete, type AutocompleteSource } from "./useChatAutocomplete.js"
import { useAutocomplete } from "./autocompletePref.js"
import { tap } from "./haptics.js"
import { HapticHit } from "./HapticHit.js"
import { MicButton, VoiceNote } from "./MicButton.js"
import { useVoice } from "./useVoice.js"
import { liveMark } from "./voiceInsert.js"
import { appendTranscript } from "./voiceInsert.js"
import { beginSend, endSend } from "./sendSlide.js"
import type { OptimisticSend } from "./usePendingSends.js"
import { draftForSend, withoutSegment } from "./drafts.js"
import { ghostKey } from "./autocompleteSuggest.js"
import { useTypingPresence } from "./useTypingPresence.js"
import type { LinkItem } from "./autocompleteLinks.js"

const MAX_TEXT_LENGTH = 20_000
const MENTION_PREFIX = /^@(\S*)$/

const ERRORS: Record<TargetError | "empty", string> = {
  pick_agent: "Start with @name to pick an agent.",
  unknown_agent: "No agent with that name in this channel.",
  agent_gone: "That agent's tab is closed.",
  unsupported_agent: "This agent type can't be messaged yet.",
  empty: "Add a message after the name.",
}

interface ComposerProps {
  spaceId: string
  channelLabel: string
  // Replaces the channel's own prompt, as in the lead's chat.
  placeholder?: string
  agents: Agent[]
  disabled: boolean
  mention: string | null
  // The text kept for this channel; read once when the box mounts.
  draft: string
  onDraft: (spaceId: string, text: string) => void
  // Reports a send's progress so the stored draft follows it even after this box is gone.
  onDraftSend: (spaceId: string, sent: string, phase: SendPhase, stillOpen: boolean) => void
  // With it, a message to an agent is a bubble in the feed the moment Send is pressed (see pendingSend.ts), and the box clears at once.
  // The saved draft keeps the text until the server answers.
  optimistic?: OptimisticSend
  takeFocus: (spaceId: string) => boolean
  // A change asks the open box to take focus again.
  focusRequest: number
  replying: { messageId: string; text: string } | null
  onCancelReply: (spaceId: string) => void
  onMentioned: () => void
  onSend: (paneId: string, text: string, replyTo: string | null, images: readonly string[], pastes: readonly PastedRange[]) => Promise<SendResult>
  onNewAgent: (name: string | null) => void
  onEndAgent: (agent: Agent) => void
  onRenameSpace: (spaceId: string, typed: string) => Promise<RenameResult>
  onCloseSpace: () => void
  onRenameAgent: (agent: Agent, typed: string) => Promise<AgentRenameResult>
  onStandup: (spaceId: string, question: string | null) => Promise<StandupResult>
  // "!command": runs it in the space's folder, or the named agent's; resolves to the error text, or null once started.
  onShell?: (paneId: string | null, command: string) => Promise<string | null>
  // The agent's /model or /effort: opens Got6's switch, with the typed value chosen.
  onSwitchSettings?: (agent: Agent, preset: SwitchPreset) => void
  // The agent's /clear, once confirmed: Got6 starts it fresh; resolves to the error text, or null.
  onStartFresh?: (agent: Agent) => Promise<string | null>
  // Each agent type's kind word, which heads its commands in the / list.
  kinds: Readonly<Record<string, string>>
  // In a chat window: the conversation above the box, which the box takes its room from.
  room?: RefObject<HTMLElement | null>
  // A quiet line beside Send, such as where the text goes.
  hint?: string
  // Put in front of the text and focused; a new n asks again.
  prefill?: { text: string; n: number } | null
  // Lead's box: "/status" or "$status" asks the lead where we stand instead of going to the agent.
  onStatus?: () => Promise<{ ok: boolean } | null>
  // Sends the whole text here instead of to an agent; resolves to the error text, or null once taken.
  onSendText?: (text: string) => Promise<string | null>
  // What autocomplete learns names from; without it the box never suggests.
  autocomplete?: AutocompleteSource
  // Shown by the mic.
  beside?: ReactNode
  // Shown just left of Send, such as the lead's Talk button.
  besideSend?: ReactNode
  // At the right end of the formatting row (the Lead's "Where we stand?").
  formatAside?: ReactNode
  // Added at the end of the text, unsent (Talk mode's words when it stopped before sending); a new n adds again.
  insert?: { text: string; n: number } | null
}

// Measured on a hidden copy, so the real box never collapses and the list above keeps its scroll.
// Measured again when the box changes width, and in a chat window when the conversation above it changes height.
function useAutoHeight(input: RefObject<HTMLTextAreaElement | null>, mirror: RefObject<HTMLTextAreaElement | null>, text: string, room: RefObject<HTMLElement | null> | undefined, rows: number): void {
  useLayoutEffect(() => {
    const element = input.current
    const copy = mirror.current
    if (!element || !copy) return
    const fit = (): void => {
      const feed = room?.current ?? null
      const panel = feed?.parentElement ?? null
      const { height, scrolls } = composerHeight({
        contentHeight: copy.scrollHeight,
        minHeight: copy.clientHeight,
        windowHeight: panel === null ? shownHeight() : panel.clientHeight,
        compact: true,
        room: feed === null ? undefined : chatWindowRoom({ boxHeight: element.clientHeight, feedHeight: feed.clientHeight }),
        lineHeight: Number.parseFloat(getComputedStyle(element).lineHeight) || 0,
      })
      const next = `${height}px`
      if (element.style.height !== next) element.style.height = next
      element.style.overflowY = scrolls ? "auto" : "hidden"
      follow(scrolls)
    }
    // Keeps the caret line in view once the box is full; iOS does not, and does it again after its own scroll.
    const follow = (scrolls: boolean): void => {
      const to = caretScrollTop({ atEnd: element.selectionEnd === element.value.length, scrolls, scrollTop: element.scrollTop, scrollHeight: element.scrollHeight, clientHeight: element.clientHeight })
      if (to !== null) element.scrollTop = to
    }
    const again = (): void => {
      requestAnimationFrame(() => follow(element.scrollHeight > element.clientHeight + 1))
    }
    fit()
    again()
    element.addEventListener("input", again)
    element.addEventListener("focus", again)
    window.visualViewport?.addEventListener("resize", again)
    window.addEventListener("resize", fit)
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit)
    // The hidden copy follows the box's width; the feed shrinks when something else takes room in the window.
    observer?.observe(copy)
    if (room?.current) observer?.observe(room.current)
    return () => {
      window.removeEventListener("resize", fit)
      element.removeEventListener("input", again)
      element.removeEventListener("focus", again)
      window.visualViewport?.removeEventListener("resize", again)
      observer?.disconnect()
    }
  }, [input, mirror, text, room, rows])
}

// Goes through the browser's own typing so Ctrl+Z undoes it; the change event then updates the text.
function typeEdit(element: HTMLTextAreaElement, edit: TextEdit): boolean {
  element.focus()
  element.setSelectionRange(edit.start, edit.end)
  if (edit.text !== "") return document.execCommand("insertText", false, edit.text)
  return edit.start === edit.end || document.execCommand("delete")
}

// Plain typing only; pastes, drops and IME input are never converted.
function isTyping(event: Event): boolean {
  return event instanceof InputEvent && event.inputType === "insertText" && !event.isComposing
}

function focusAtEnd(element: HTMLTextAreaElement | null): void {
  if (!element) return
  element.focus()
  element.setSelectionRange(element.value.length, element.value.length)
}

export function Composer(props: ComposerProps) {
  const { spaceId, channelLabel, agents, disabled, mention, draft, onDraft, onDraftSend, takeFocus, focusRequest } = props
  const { replying, onCancelReply, onMentioned, onSend, onNewAgent, onEndAgent, onRenameSpace, onCloseSpace, onRenameAgent, onStandup } = props
  const id = useId()
  const input = useRef<HTMLTextAreaElement>(null)
  const mirror = useRef<HTMLTextAreaElement>(null)
  const open = useRef(false)
  const [text, setText] = useState(draft)
  const [error, setError] = useState<string | null>(null)
  // A quiet line, such as the new form of an old command.
  const [notice, setNotice] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [active, setActive] = useState(0)
  const [dismissed, setDismissed] = useState(false)
  const [selection, setSelection] = useState<Selection>({ start: 0, end: 0 })
  // Set when an edit could not go through the browser; applied once the new text is in the box.
  const pendingSelection = useRef<Selection | null>(null)
  // A conversion waiting for the typed character to be committed, and the last one done.
  const pendingConversion = useRef<{ value: string; conversion: EmojiConversion } | null>(null)
  const lastConversion = useRef<EmojiUndo | null>(null)
  const attachments = useAttachments()
  const picker = useRef<HTMLInputElement>(null)
  const hasImages = attachments.items.length > 0
  const typing = useTypingPresence(text, agents)
  // Joined so the list keeps its identity across polls and the highlight is not redone for nothing.
  const nameList = agents.map((agent) => agent.name).join("\n")
  const names = useMemo(() => (nameList === "" ? [] : nameList.split("\n")), [nameList])
  const attach = (files: readonly File[]): void => {
    if (files.length === 0) return
    setError(attachments.add(files))
  }

  const prefix = MENTION_PREFIX.exec(text)?.[1].toLowerCase()
  const suggestions =
    prefix === undefined || dismissed
      ? []
      : agents.filter((agent) => !agent.gone && agent.name.toLowerCase().startsWith(prefix))
  const query = slashQuery(text, agents)
  const queryPane = query?.agent?.paneId ?? null
  // The last agent a "/" was typed for, kept while arguments follow so the send can check for a warning.
  const [commandPane, setCommandPane] = useState<string | null>(null)
  useEffect(() => {
    if (queryPane !== null) setCommandPane(queryPane)
  }, [queryPane])
  const agentCommands = useAgentCommands(agents.find((candidate) => candidate.paneId === commandPane) ?? null)
  const slashOptions = { agentGroup: (query?.agent ? kindLabel(props.kinds, query.agent.agentType) : null) ?? "Agent" }
  // The Lead's box (the one with the Where we stand button): Got6 answers /artifacts itself.
  const ownCommands = props.onStatus !== undefined ? LEAD_OWN_COMMANDS : []
  const [artifacts, setArtifacts] = useState<number | null>(null)
  // "/" lists Got6's own commands, then the agent's; "$" Got6's own.
  const menu = !dismissed && query !== null ? slashMenu(query, queryPane !== null && queryPane === commandPane ? agentCommands : [], slashOptions, ownCommands) : null
  const hints = dismissed ? [] : menu !== null ? menu.entries : got6Entries(text)
  const noCommands = menu !== null && menu.none && ownCommands.length > 0
  const hintGroups = new Set(groupStarts(hints))
  // A command that needs a yes before it is sent, with the exact text it was asked for.
  const [confirming, setConfirming] = useState<{ sent: string; command: AgentCommand } | null>(null)
  const shellAsk = props.onShell ? parseShellText(text, agents) : null
  const shellPane = shellPaneOf(shellAsk)
  const shellFolder = useShellFolder(spaceId, shellPane ?? null, shellPane !== undefined)
  const emojiAt = dismissed || suggestions.length > 0 || hints.length > 0 || selection.start !== selection.end ? null : emojiQuery(text, selection.start)
  const emojis = emojiAt === null ? [] : emojiMatches(emojiAt.query)
  const listLength = suggestions.length > 0 ? suggestions.length : hints.length > 0 ? hints.length : emojis.length
  const activeIndex = Math.min(active, Math.max(listLength - 1, 0))

  // Autocomplete: grey text and the "#" list. The @, / and emoji lists above always win.
  const [acOn] = useAutocomplete()
  const ac = useChatAutocomplete({
    spaceId,
    source: props.autocomplete,
    agents,
    enabled: acOn,
    text,
    selection,
    otherListOpen: listLength > 0,
  })
  const [pickerActive, setPickerActive] = useState(0)
  const pickerIndex = ac.picker === null ? 0 : Math.min(pickerActive, ac.picker.items.length - 1)

  const change = (value: string): void => {
    setText(value)
    setError(null)
    setNotice(null)
    setDismissed(false)
    setActive(0)
    setConfirming(null)
  }

  const pick = (agent: Agent): void => change(`@${agent.name} `)
  const complete = (entry: SlashEntry): void => change(entry.insert)

  // Formatting shows only over selected text. The box starts one line high; on the Lead, "+" holds images and the chart.
  const rows = 1
  const [toolsWanted, setToolsOpen] = useState(false)
  const wide = useWide()
  const hasTools = !wide && props.formatAside !== undefined
  const toolsOpen = hasTools && toolsWanted

  useLayoutEffect(() => {
    const element = input.current
    const pending = pendingSelection.current
    if (!element || pending === null) return
    pendingSelection.current = null
    element.setSelectionRange(pending.start, pending.end)
  }, [text])

  const readSelection = (): void => {
    const element = input.current
    if (element) setSelection({ start: element.selectionStart, end: element.selectionEnd })
  }

  // The bar over selected text follows the browser's own events: dragging iOS's handles fires no key or mouse event.
  useEffect(() => {
    const element = input.current
    if (element === null) return
    const read = (): void => {
      if (document.activeElement !== element) return
      const { selectionStart: start, selectionEnd: end } = element
      setSelection((now) => (now.start === start && now.end === end ? now : { start, end }))
    }
    document.addEventListener("selectionchange", read)
    element.addEventListener("select", read)
    return () => {
      document.removeEventListener("selectionchange", read)
      element.removeEventListener("select", read)
    }
  }, [])

  const edit = (next: TextEdit): void => {
    const element = input.current
    if (!element || disabled) return
    const before = element.value
    const intended = applyEdit(before, next)
    if (typeEdit(element, next) && element.value === intended) {
      element.setSelectionRange(next.selectionStart, next.selectionEnd)
    } else {
      // The browser refused the edit; put the intended text in directly.
      pendingSelection.current = { start: next.selectionStart, end: next.selectionEnd }
      change(intended)
    }
    setSelection({ start: next.selectionStart, end: next.selectionEnd })
  }

  // Voice: the transcript goes in at the cursor, like typing; it is never sent.
  const voice = useVoice({
    getField: () => (input.current ? { value: input.current.value, start: input.current.selectionStart, end: input.current.selectionEnd } : null),
    apply: edit,
    maxLength: MAX_TEXT_LENGTH,
  })
  // The live words sit at the caret, where the final ones will go.
  const voiceMark = liveMark(text, selection.end, voice.live)
  // The box grows for the live words too, so none of them are cut off.
  const sized = voiceMark === null ? text : text.slice(0, voiceMark.at) + voiceMark.text
  useAutoHeight(input, mirror, sized, props.room, rows)

  // Tab takes the grey text: the rest of the word, or the whole name in place of what was typed.
  const acceptGhost = (ghost: NonNullable<typeof ac.ghost>): void => {
    const rest = ghost.replace ? { start: ghost.from, end: ghost.to, text: ghost.name } : { start: ghost.to, end: ghost.to, text: ghost.text }
    const caret = rest.start + rest.text.length
    edit({ ...rest, selectionStart: caret, selectionEnd: caret })
    ac.used(ghost.name)
  }

  // A ticket or PR from the "#" list goes in its short form, with a space after.
  const pickLink = (item: LinkItem, at: { from: number; to: number }): void => {
    const inserted = `${item.insert} `
    const caret = at.from + inserted.length
    edit({ start: at.from, end: at.to, text: inserted, selectionStart: caret, selectionEnd: caret })
  }

  // Runs once the typed character is committed, outside React's render, so the browser keeps its undo history.
  useLayoutEffect(() => {
    const pending = pendingConversion.current
    pendingConversion.current = null
    if (pending === null) return
    queueMicrotask(() => {
      const element = input.current
      if (!element || element.value !== pending.value) return
      edit(pending.conversion.edit)
      lastConversion.current = pending.conversion.undo
    })
  })

  const pickEmoji = (emoji: string): void => {
    if (emojiAt !== null) edit(emojiPickEdit(emojiAt, emoji))
  }

  // Long pastes in the box, as placeholders in the text; their full text is kept aside.
  const pasted = pasteTokens(text, isKeptPaste)
  const removePaste = (token: PasteToken): void => edit({ start: token.start, end: token.end, text: "", selectionStart: token.start, selectionEnd: token.start })

  const format = (style: FormatStyle): void => {
    const element = input.current
    if (!element) return
    edit(formatEdit(element.value, { start: element.selectionStart, end: element.selectionEnd }, style))
  }

  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])

  useEffect(() => {
    onDraft(spaceId, text)
  }, [onDraft, spaceId, text])

  // Edit on a "Not sent" bubble puts its text back in front of what was typed since.
  const shownText = useRef(text)
  shownText.current = text
  const { optimistic } = props
  useEffect(
    () =>
      optimistic?.listen((event) => {
        const next = draftForSend(shownText.current, event.entry.typed, "failed")
        setText(next)
        onDraft(spaceId, next)
      }),
    [optimistic, onDraft, spaceId],
  )

  // Mounting is opening the channel; the caret goes after any kept draft.
  const [opening] = useState(() => () => takeFocus(spaceId))
  useEffect(() => {
    if (opening()) focusAtEnd(input.current)
  }, [opening])

  const [firstRequest] = useState(focusRequest)
  useEffect(() => {
    if (focusRequest !== firstRequest) focusAtEnd(input.current)
  }, [focusRequest, firstRequest])

  useEffect(() => {
    if (mention === null) return
    setText((draft) => withMention(draft, mention))
    setError(null)
    input.current?.focus()
    onMentioned()
  }, [mention, onMentioned])

  const [firstPrefill] = useState(props.prefill?.n ?? null)
  useEffect(() => {
    const prefill = props.prefill
    if (!prefill || prefill.n === firstPrefill) return
    setText((draft) => withPrefix(draft, prefill.text))
    setError(null)
    window.requestAnimationFrame(() => focusAtEnd(input.current))
  }, [props.prefill?.n, firstPrefill])

  // Words kept from Talk mode go after the text, never in place of it; one taken before this box mounted is in its draft already.
  const [firstInsert] = useState(props.insert?.n ?? null)
  useEffect(() => {
    const insert = props.insert
    if (!insert || insert.n === firstInsert) return
    setText((draft) => appendTranscript(draft, insert.text))
    window.requestAnimationFrame(() => focusAtEnd(input.current))
  }, [props.insert?.n, firstInsert])

  // The text stays until the rename is done, so a failure keeps it.
  const rename = async (typed: string): Promise<void> => {
    const sent = text
    const target = resolveRenameTarget(typed, agents)
    if (target.kind === "agent_needs_name") return setError(`Say the new name: $rename @${target.agent.name} <new name>`)
    setSending(true)
    const error =
      target.kind === "agent"
        ? await onRenameAgent(target.agent, target.name).then((result) => (result.ok ? null : agentRenameErrorText(result.error)))
        : await onRenameSpace(spaceId, target.name).then((result) => (result.ok ? null : renameErrorText(result.error)))
    setSending(false)
    if (error !== null) return setError(error)
    setText((current) => (current === sent ? "" : current))
  }

  // Cleared only once the standup was asked, so an error keeps the typed question.
  const standup = async (question: string | null): Promise<void> => {
    if (question !== null && isCommandQuestion(question)) return setError(standupErrorText("command"))
    const sent = text
    setSending(true)
    const result = await onStandup(spaceId, question)
    setSending(false)
    if (!result.ok) return setError(standupErrorText(result.error))
    setText((current) => (current === sent ? "" : current))
  }

  // Cleared only once it started, so an error keeps the typed command.
  const shell = async (paneId: string | null, command: string, onShell: NonNullable<ComposerProps["onShell"]>): Promise<void> => {
    const sent = text
    setSending(true)
    const failed = await onShell(paneId, command)
    setSending(false)
    if (failed !== null) return setError(failed)
    setText((current) => (current === sent ? "" : current))
  }

  // Handled here and never sent; the command was the whole text, so clearing loses nothing.
  const runCommand = (): boolean => {
    if (props.onStatus !== undefined && parseStatusCommand(text)) {
      change("")
      void props.onStatus()
      return true
    }
    if (props.onStatus !== undefined && parseBriefCommand(text)) {
      // Cleared only once it was sent; a failure keeps the text, and the button's note shows.
      const sent = text
      void briefDispatch(props.onStatus).then((done) => {
        if (done) setText((current) => (current === sent ? "" : current))
      })
      return true
    }
    if (ownCommandOf(text, ownCommands) !== null) {
      change("")
      setArtifacts((count) => (count ?? 0) + 1)
      return true
    }
    const command = parseCommand(text)
    if (command.kind === "none") return false
    if (command.kind === "new") {
      change("")
      onNewAgent(command.name)
      return true
    }
    if (command.kind === "rename") {
      if (command.name === null) setError("Say the new name: $rename <new name>")
      else void rename(command.name)
      return true
    }
    if (command.kind === "standup") {
      void standup(command.text)
      return true
    }
    if (command.kind === "close") {
      change("")
      onCloseSpace()
      return true
    }
    const target = resolveEndTarget(command.target, agents)
    if ("error" in target) {
      setError(target.error === "say_who" ? "Say who: $end @name" : `No agent called ${target.name} here.`)
      return true
    }
    change("")
    onEndAgent(target.agent)
    return true
  }

  // The agent's own command that Got6 does itself: never sent, so Got6's state stays right.
  const runGot6Action = async (own: NonNullable<ReturnType<typeof got6Action>>, agent: Agent, confirmed: boolean): Promise<void> => {
    if (own.action === "rename") {
      if (own.arg === null) return setError(`Say the new name: /rename <new name>`)
      const sent = text
      setSending(true)
      const result = await onRenameAgent(agent, own.arg)
      setSending(false)
      if (!result.ok) return setError(agentRenameErrorText(result.error))
      setText((current) => (current === sent ? "" : current))
      return
    }
    if (switchBusy(agent)) return setError(own.action === "fresh" ? `${agent.name} is working. Start fresh when it's idle.` : `${agent.name} is working. ${IDLE_REASON}.`)
    if (own.action === "model" || own.action === "effort") {
      if (!props.onSwitchSettings) return setError(ERRORS.unsupported_agent)
      props.onSwitchSettings(agent, own.arg === null ? {} : { [own.action]: own.arg })
      change("")
      return
    }
    if (!props.onStartFresh) return setError(ERRORS.unsupported_agent)
    if (!(confirmed && confirming?.sent === text)) return setConfirming({ sent: text, command: own.command })
    setConfirming(null)
    const sent = text
    setSending(true)
    const failed = await props.onStartFresh(agent)
    setSending(false)
    if (failed !== null) return setError(failed)
    setText((current) => (current === sent ? "" : current))
  }

  // No agent to type to (Lead with no lead running): the text goes to onSendText; kept in the box unless it took it.
  const sendText = async (send: NonNullable<ComposerProps["onSendText"]>): Promise<void> => {
    if (hasImages) return setError("Images can go once the lead is running. Send the text first.")
    const full = expandPastes(text.trim(), keptPaste)
    if (full.text === "") return setError(ERRORS.empty)
    if (full.text.length > MAX_TEXT_LENGTH) return setError(`Too long to send: ${full.text.length.toLocaleString("en-US")} characters, the limit is ${MAX_TEXT_LENGTH.toLocaleString("en-US")}.`)
    const sent = text
    setSending(true)
    onDraftSend(spaceId, sent, "start", true)
    beginSend()
    const failed = await send(full.text)
    onDraftSend(spaceId, sent, failed === null ? "sent" : "failed", open.current)
    setSending(false)
    if (failed !== null) {
      endSend()
      return setError(failed)
    }
    setError(null)
    setText((current) => textAfterSend(current, sent))
  }

  // The target's commands for a "/word" text: loaded first when the list is not here yet (a fast send, a slow phone), so a
  // "/clear" is never typed to the agent as a plain message. null when the text changed while loading: nothing is sent.
  const commandsFor = async (paneId: string, body: string): Promise<readonly AgentCommand[] | null> => {
    if (paneId === commandPane && agentCommands.length > 0) return agentCommands
    const agent = agents.find((candidate) => candidate.paneId === paneId)
    if (agent === undefined || commandWord(body) === null) return paneId === commandPane ? agentCommands : []
    const before = text
    setSending(true)
    const list = await loadAgentCommands(agent)
    setSending(false)
    return shownText.current === before ? list : null
  }

  const submit = async (confirmed = false): Promise<void> => {
    if (disabled || sending || (!text.trim() && !hasImages)) return
    setToolsOpen(false)
    const commandLike = parseCommand(text).kind !== "none" || (props.onStatus !== undefined && (parseStatusCommand(text) || parseBriefCommand(text))) || ownCommandOf(text, ownCommands) !== null || shellAsk !== null
    if (pasted.length > 0 && commandLike) return setError("Pasted text can only go in a message to an agent.")
    const oldForm = oldCommandNote(text)
    if (runCommand()) {
      setNotice(oldForm)
      return
    }
    if (shellAsk !== null && props.onShell) {
      if ("error" in shellAsk) return setError(shellErrorText(shellAsk.error))
      if (hasImages) return setError("Images can't go with a terminal command.")
      return shell(shellAsk.paneId, shellAsk.command, props.onShell)
    }
    if (props.onSendText) return sendText(props.onSendText)
    const target = resolveTarget(text, agents)
    if ("error" in target) return setError(ERRORS[target.error])
    if (!target.body && !hasImages) return setError(ERRORS.empty)
    const commands = await commandsFor(target.paneId, target.body)
    if (commands === null) return
    const own = got6Action(target.body, commands)
    const ownAgent = own === null ? undefined : agents.find((agent) => agent.paneId === target.paneId)
    if (own !== null && ownAgent !== undefined) return runGot6Action(own, ownAgent, confirmed)
    const risky = commandWarning(target.body, commands)
    if (risky !== null && !(confirmed && confirming?.sent === text)) return setConfirming({ sent: text, command: risky })
    setConfirming(null)
    const block = attachmentBlock(attachments.items)
    if (block !== null) return setError(BLOCK_TEXT[block])
    const full = expandPastes(target.body, keptPaste)
    if (full.text.length > MAX_TEXT_LENGTH) return setError(`Too long to send: ${full.text.length.toLocaleString("en-US")} characters, the limit is ${MAX_TEXT_LENGTH.toLocaleString("en-US")}.`)
    const sent = text
    const sentImages = attachments.items.map((item) => item.key)
    setSending(true)
    const targetAgent = agents.find((agent) => agent.paneId === target.paneId)
    const replyId = replying?.messageId ?? null
    const imageIds = readyIds(attachments.items)
    beginSend()
    // A bubble at once: the saved draft keeps the text until the server answers, only the box clears.
    const pendingKey = optimistic !== undefined && targetAgent !== undefined ? optimistic.begin({ agent: targetAgent, typed: sent, text: full.text, replyTo: replyId, images: imageIds, pastes: full.pastes }) : null
    if (pendingKey === null) onDraftSend(spaceId, sent, "start", true)
    else setText((current) => textAfterSend(current, sent))
    const result = await onSend(target.paneId, full.text, replyId, imageIds, full.pastes)
    if (pendingKey !== null) optimistic?.done(pendingKey, result)
    // With a bubble a failure is told there once ("Not sent"), which holds the text: the saved draft lets go of it either way.
    onDraftSend(spaceId, sent, result.ok || pendingKey !== null ? "sent" : "failed", open.current)
    setSending(false)
    if (!result.ok && pendingKey !== null) {
      endSend()
      return attachments.remove(sentImages)
    }
    if (!result.ok) {
      endSend()
      return setError(sendErrorText(result.error, targetAgent?.name ?? "The agent"))
    }
    setError(null)
    if (pendingKey === null) setText((current) => textAfterSend(current, sent))
    attachments.remove(sentImages)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    const style = formatForKey(event)
    if (style !== null) {
      event.preventDefault()
      format(style)
      return
    }
    const cut = event.altKey || event.ctrlKey || event.metaKey ? null : tokenDeleteEdit(event.currentTarget.value, { start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd }, event.key, isKeptPaste)
    if (cut !== null) {
      event.preventDefault()
      edit(cut)
      return
    }
    const emojiAction = suggestions.length === 0 && hints.length === 0 && emojis.length > 0 ? hintKeyAction(event.key, event.shiftKey) : null
    if (emojiAction !== null) {
      event.preventDefault()
      if (emojiAction === "complete") pickEmoji(emojis[activeIndex].emoji)
      else if (emojiAction === "close") setDismissed(true)
      else setActive((activeIndex + (emojiAction === "next" ? 1 : -1) + emojis.length) % emojis.length)
      return
    }
    const hintAction = suggestions.length === 0 && hints.length > 0 ? hintKeyAction(event.key, event.shiftKey) : null
    if (hintAction !== null) {
      event.preventDefault()
      if (hintAction === "complete") complete(hints[activeIndex])
      else if (hintAction === "close") setDismissed(true)
      else setActive((activeIndex + (hintAction === "next" ? 1 : -1) + hints.length) % hints.length)
      return
    }
    if (suggestions.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault()
        const step = event.key === "ArrowDown" ? 1 : -1
        setActive((activeIndex + step + suggestions.length) % suggestions.length)
        return
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault()
        pick(suggestions[activeIndex])
        return
      }
      if (event.key === "Escape") {
        // Handled here, so the app-wide Esc does not also act.
        event.preventDefault()
        setDismissed(true)
        return
      }
    }
    if (ac.picker !== null && !event.nativeEvent.isComposing) {
      const items = ac.picker.items
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault()
        setPickerActive((pickerIndex + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length)
        return
      }
      if ((event.key === "Tab" && !event.shiftKey) || (event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey)) {
        event.preventDefault()
        pickLink(items[pickerIndex], ac.picker)
        return
      }
      if (event.key === "Escape") {
        event.preventDefault()
        ac.hide()
        return
      }
    }
    const ghostAction = ac.picker === null && ac.ghost !== null && !event.nativeEvent.isComposing ? ghostKey(event.key, { shift: event.shiftKey, alt: event.altKey, ctrl: event.ctrlKey, meta: event.metaKey }, true) : null
    if (ghostAction !== null && ac.ghost !== null) {
      event.preventDefault()
      if (ghostAction === "dismiss") ac.hide()
      else acceptGhost(ac.ghost)
      return
    }
    if (event.key === "Escape" && confirming !== null) {
      event.preventDefault()
      setConfirming(null)
      return
    }
    if (event.key === "Escape" && replying !== null) {
      // The strip goes first; the typed text stays.
      event.preventDefault()
      onCancelReply(spaceId)
      return
    }
    if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.nativeEvent.isComposing) {
      const element = event.currentTarget
      // In an open ``` block Enter is a new line; the browser types it.
      if (insideOpenFence(element.value, element.selectionStart)) return
      const next = continueList(element.value, { start: element.selectionStart, end: element.selectionEnd })
      if (next !== null) {
        event.preventDefault()
        edit(next)
        return
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault()
      void submit()
    }
  }

  const listId = `${id}-mentions`
  const hintsId = `${id}-commands`
  const emojiId = `${id}-emoji`
  const linksId = `${id}-links`
  const listOpen = suggestions.length > 0 || hints.length > 0 || emojis.length > 0 || ac.picker !== null
  const openListId = suggestions.length > 0 ? listId : hints.length > 0 ? hintsId : emojis.length > 0 ? emojiId : linksId
  const errorId = `${id}-error`

  return (
    <div className="composer">
      {typing.line !== null && (
        <p className="muted small composer-presence" role="status">
          {typing.line}
        </p>
      )}
      {suggestions.length > 0 && (
        <ul className="mentions" id={listId} role="listbox" aria-label="Agents in this channel">
          {suggestions.map((agent, index) => (
            <li
              key={agent.paneId}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              className={index === activeIndex ? "active" : undefined}
              onMouseDown={(event) => {
                event.preventDefault()
                pick(agent)
              }}
            >
              <Avatar name={agent.name} size="small" avatar={agent.avatar} lead={agent.deskLead === true} />
              @{agent.name}
            </li>
          ))}
        </ul>
      )}
      {suggestions.length === 0 && hints.length > 0 && (
        <ul className="mentions" id={hintsId} role="listbox" aria-label="Commands">
          {hints.map((entry, index) => (
            <Fragment key={entry.key}>
              {hintGroups.has(index) && (
                <li role="presentation" className="command-group small muted">
                  {entry.group}
                </li>
              )}
              <li
                id={`${hintsId}-${index}`}
                role="option"
                aria-selected={index === activeIndex}
                className={index === activeIndex ? "active" : undefined}
                ref={index === activeIndex ? (element) => element?.scrollIntoView({ block: "nearest" }) : undefined}
                onMouseDown={(event) => {
                  event.preventDefault()
                  complete(entry)
                }}
              >
                {entry.label}
                {entry.argumentHint !== null && <span className="muted"> {entry.argumentHint}</span>} <span className="muted small">{entry.description}</span>
                {entry.tag !== null && <span className="command-tag small">{entry.tag}</span>}
                {entry.note !== null && <span className="muted small"> {entry.note}</span>}
              </li>
            </Fragment>
          ))}
        </ul>
      )}
      {suggestions.length === 0 && noCommands && (
        <p className="command-none small" role="status">
          No matching commands
        </p>
      )}
      {emojis.length > 0 && (
        <ul className="mentions emoji-suggestions" id={emojiId} role="listbox" aria-label="Emoji">
          {emojis.map((entry, index) => (
            <li
              key={entry.name}
              id={`${emojiId}-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              className={index === activeIndex ? "active" : undefined}
              onMouseDown={(event) => {
                event.preventDefault()
                pickEmoji(entry.emoji)
              }}
            >
              <span className="emoji-suggestion" aria-hidden="true">
                {entry.emoji}
              </span>
              :{entry.name}:
            </li>
          ))}
        </ul>
      )}
      {ac.picker !== null && (
        <ul className="mentions ac-links" id={`${id}-links`} role="listbox" aria-label="Tickets and pull requests">
          {ac.picker.items.map((item, index) => (
            <li
              key={item.insert}
              id={`${id}-links-${index}`}
              role="option"
              aria-selected={index === pickerIndex}
              className={index === pickerIndex ? "active" : undefined}
              onMouseDown={(event) => {
                event.preventDefault()
                if (ac.picker !== null) pickLink(item, ac.picker)
              }}
            >
              <span className="ac-link-key">{item.shown}</span> <span className="muted small">{item.kind === "pr" ? "PR" : "Ticket"}{item.title !== "" ? ` · ${item.title}` : ""}</span>
            </li>
          ))}
        </ul>
      )}
      {confirming !== null && (
        <div className="command-confirm small" role="alert">
          <span>
            /{confirming.command.name}: {confirming.command.warning}
          </span>
          <button type="button" className="btn small" onClick={() => void submit(true)}>
            {confirming.command.got6 === "fresh" ? "Start fresh" : "Send anyway"}
          </button>
          <button type="button" className="link small" onClick={() => setConfirming(null)}>
            Cancel
          </button>
        </div>
      )}
      {shellPane !== undefined && (
        <p className="muted small shell-folder" role="status">
          {shellFolder === undefined ? "Terminal command" : shellFolder === null ? "Terminal command: no folder to run it in" : `Terminal command, runs in ${shellFolder}`}
        </p>
      )}
      {artifacts !== null && <ArtifactsReply key={artifacts} spaceId={spaceId} onDismiss={() => setArtifacts(null)} />}
      {notice !== null && (
        <p className="muted small" role="status">
          {notice}
        </p>
      )}
      {replying !== null && (
        <div className="reply-strip small">
          <span className="reply-strip-text">{replying.text}</span>
          <button type="button" className="icon-btn" aria-label="Cancel the reply" title="Cancel the reply (Esc)" onClick={() => onCancelReply(spaceId)}>
            ×
          </button>
        </div>
      )}
      <AttachmentChips items={attachments.items} onRemove={(key) => attachments.remove([key])} />
      {pasted.length > 0 && (
        <ul className="paste-chips" aria-label="Pasted text">
          {pasted.map((token) => (
            <li key={token.id}>
              <PasteChip text={keptPaste(token.id) ?? ""} onRemove={disabled ? undefined : () => removePaste(token)} />
            </li>
          ))}
        </ul>
      )}
      <div
        className={`composer-box${toolsOpen ? " tools-open" : ""}`}
        onDragOver={(event) => {
          if (!disabled && event.dataTransfer.types.includes("Files")) event.preventDefault()
        }}
        onDrop={(event) => {
          if (disabled || event.dataTransfer.files.length === 0) return
          event.preventDefault()
          attach([...event.dataTransfer.files])
        }}
      >
        {!disabled && selection.end > selection.start && (
          <div className="selection-format">
            <FormatBar active={activeStyles(text, selection)} disabled={false} onFormat={format} only={SELECTION_STYLES} />
          </div>
        )}
        <label htmlFor={`${id}-input`} className="visually-hidden">
          {props.placeholder ?? `Message ${channelLabel}`}
        </label>
        {hasTools && (
          <button type="button" className="icon-btn composer-tools" aria-expanded={toolsOpen} aria-label={toolsOpen ? "Hide images and status" : "Images and status"} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={() => setToolsOpen(!toolsOpen)}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        )}
        {toolsOpen && (
          <span className="composer-aside" onMouseDown={(event) => event.preventDefault()} onClick={() => setToolsOpen(false)}>
            {props.formatAside}
          </span>
        )}
        <div className="composer-field">
          <textarea ref={mirror} className="composer-mirror" rows={rows} value={sized} readOnly tabIndex={-1} aria-hidden="true" />
          <ComposeHighlight input={input} text={text} names={names} ghost={voiceMark !== null ? { ...voiceMark, replace: false, voice: true } : ac.ghost === null || ac.picker !== null ? null : { at: ac.ghost.to, text: ac.ghost.text, replace: ac.ghost.replace }} />
          <textarea
            ref={input}
            id={`${id}-input`}
            className="composer-input"
            rows={rows}
            value={text}
            maxLength={MAX_TEXT_LENGTH}
            disabled={disabled}
            placeholder={disabled ? ENGINE_DOWN_TEXT : voiceMark !== null ? "" : (props.placeholder ?? composerHint(channelLabel, agents, true))}
            role="combobox"
            aria-expanded={listOpen}
            aria-controls={listOpen ? openListId : undefined}
            aria-activedescendant={listOpen ? `${openListId}-${openListId === linksId ? pickerIndex : activeIndex}` : undefined}
            aria-autocomplete={ac.ghost !== null && !listOpen ? "both" : "list"}
            aria-describedby={error ? errorId : undefined}
            aria-invalid={error ? true : undefined}
            onChange={(event) => {
              const element = event.target
              const conversion = isTyping(event.nativeEvent) ? typedConversion(text, element.value, element.selectionStart) : null
              // The browser's own undo takes a conversion back; the caret then goes after the typed text again.
              const undone = lastConversion.current === null ? null : undoneCaret(lastConversion.current, element.value)
              lastConversion.current = null
              pendingConversion.current = conversion === null ? null : { value: element.value, conversion }
              if (undone !== null) pendingSelection.current = { start: undone, end: undone }
              change(element.value)
              setSelection(undone !== null ? { start: undone, end: undone } : { start: element.selectionStart, end: element.selectionEnd })
            }}
            onKeyDown={onKeyDown}
            onSelect={readSelection}
            onBlur={() => {
              typing.stopped()
              // The highlight goes with the focus; the row over it goes too.
              setSelection((now) => ({ start: now.end, end: now.end }))
            }}
            onPaste={(event) => {
              const images = pastedImages([...event.clipboardData.types], [...event.clipboardData.files])
              if (images.length > 0) {
                event.preventDefault()
                attach(images)
                return
              }
              const typed = event.clipboardData.getData("text/plain")
              if (!isLongPaste(typed)) return
              // A long paste becomes a chip; its placeholder keeps its place in the text.
              event.preventDefault()
              const kept = normalizePaste(typed)
              const token = pasteToken(keepPaste(kept), kept)
              const element = event.currentTarget
              const caret = element.selectionStart + token.length
              edit({ start: element.selectionStart, end: element.selectionEnd, text: token, selectionStart: caret, selectionEnd: caret })
            }}
          />
        </div>
        <input
          ref={picker}
          type="file"
          accept={ACCEPT_ATTRIBUTE}
          multiple
          hidden
          onChange={(event) => {
            attach([...(event.target.files ?? [])])
            setToolsOpen(false)
            // Picking the same file again must fire a change too.
            event.target.value = ""
          }}
        />
        {(!hasTools || toolsOpen) && <button type="button" className="icon-btn attach" aria-label="Attach files" title="Attach pictures, HTML, PDF or text files (or paste or drop them)" disabled={disabled} onClick={() => picker.current?.click()}>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
          </svg>
        </button>}
        {/* Desktop: the Lead's Ask / Auto and "Where we stand?" sit beside attach. */}
        {wide && props.formatAside !== undefined && <span className="composer-aside-row">{props.formatAside}</span>}
        <MicButton voice={voice} disabled={disabled} />
        <VoiceNote voice={voice} inBox={voiceMark !== null} />
        {props.beside}
        {ac.ghost !== null && ac.picker === null && voiceMark === null && (
          <span className="muted small composer-hint" aria-live="polite">
            <kbd>Tab</kbd> {ac.ghost.replace ? "replace" : "accept"} <kbd>Esc</kbd> hide
            <span className="visually-hidden">. Suggestion {ac.ghost.name}</span>
          </span>
        )}
        {props.hint !== undefined && <span className="muted small composer-hint">{props.hint}</span>}
        {props.besideSend}
        {/* Round paper plane at the bottom right; grey and off while the box is empty or a send is under way. */}
        <button type="button" className="send-round" aria-label="Send" title="Send (Enter)" disabled={disabled || sending || (!text.trim() && !hasImages)} onClick={() => { tap(); void submit() }}>
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 3 10 14M21 3l-7 18-4-7-7-4 18-7z" />
          </svg>
          <HapticHit />
        </button>
      </div>
      {error && (
        <p className="inline-error" id={errorId} role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
