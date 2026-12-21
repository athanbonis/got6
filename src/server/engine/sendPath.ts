import { access } from "node:fs/promises"
import { canRestart, takesMessage } from "../../shared/agentIdle.js"
import { got6Fields, type Got6Tag } from "../../shared/got6Notes.js"
import type { PastedRange } from "../../shared/pastedText.js"
import { TALK_NOTE } from "../../shared/talk.js"
import type { Message } from "../../shared/types.js"
import { adapterFor } from "./adapters.js"
import type { Engine, EngineSnapshot, PromptResult, TurnTicket } from "./engine.js"
import type { Pickups } from "./pickups.js"
import { isFileId } from "../../shared/imageId.js"
import type { ImageStore } from "../messages/images.js"
import { messageSource, type NewMessage, type Store } from "../messages/store.js"
import type { SubagentTracker } from "./subagents.js"

// Every file is there to be read.
// The text with the paths of attached files on their own lines after it.
export function withFiles(text: string, paths: readonly string[]): string {
  return [text.trim(), ...paths].filter((part) => part !== "").join("\n")
}

const allThere = async (files: readonly string[]): Promise<boolean> => (await Promise.all(files.map((file) => access(file).then(() => true, () => false)))).every(Boolean)

type SnapshotAgent = EngineSnapshot["agents"][number]

// name and size: set for an attached file (display only, kept with the message).
export type AttachedImage = { id: string; path: string; name?: string; size?: number }

// Agents the app started that have not had a prompt from it yet; the first prompt carries the space's context
// (spaces/spaceContext.ts makes it).
export interface StartContext {
  started(agent: { paneId: string; workspaceId: string }): void
  // True once for an agent the app started; the caller must not await between take and typing.
  take(agent: { paneId: string; workspaceId: string }): boolean
  // For a send the engine definitely refused, so the next one still carries it.
  giveBack(agent: { paneId: string; workspaceId: string }): void
}

// turn: the engine's turn that answers it, when it can tell (not for a held send).
export type SendOutcome = { ok: true; message: Message; turn?: TurnTicket } | { ok: false; status: number; error: string; note?: string }

export type SendPrompt = (
  agent: SnapshotAgent,
  text: string,
  replyTo: string | undefined,
  onAccepted?: () => void,
  standup?: boolean,
  images?: readonly AttachedImage[],
  bare?: boolean,
  // Sent by the lead: its name, kept on the stored prompt so the chat marks it.
  lead?: string,
  // Where long pastes sit in the text; kept on the stored prompt.
  pastes?: readonly PastedRange[],
  // Got6's own note to the lead: stored marked, so the owner's views leave it out.
  note?: Got6Tag,
  // Text the app wrote itself (a nudge, a handover ask, a gate check): stored marked, so it never changes who the agent answers to.
  system?: boolean,
  // Said in Talk mode (beta): the talk note goes with it on the wire, and the stored prompt is marked talk.
  talk?: boolean,
  // Context for the agent only, put before the text on the wire; never stored, so the owner's message stays as typed.
  context?: string,
  // Typed on a paired device: its name, kept on the stored prompt.
  device?: string,
) => Promise<SendOutcome>

export interface SendPathDeps {
  engine: Engine
  store: Store
  // The pane's model is being switched; nothing goes to it until that ends.
  switching?: (paneId: string) => boolean
  subagents: SubagentTracker
  startContext: StartContext
  spaceContextOf: (agent: SnapshotAgent) => string | null
  instructionOf: (agent: SnapshotAgent) => string | null
  // The lead's mode reminder after a restart: given once with a message, handed back if the engine refused it.
  reminder?: { take: (agent: SnapshotAgent) => string | null; giveBack: (agent: SnapshotAgent) => void }
  // What a kind that compacts mid-turn owes its agent after a compaction (handover/compactionSave.ts): given once with the
  // next message of the agent's own, handed back if the engine refused it.
  restore?: { take: (agent: SnapshotAgent) => string | null; giveBack: (agent: SnapshotAgent, text: string) => void }
  // The lead's status after the owner's New session (lead/freshStatus.ts): with its first prompt, handed back if refused.
  startStatus?: { take: (agent: SnapshotAgent) => Promise<string | null>; giveBack: (agent: SnapshotAgent) => void }
  images?: ImageStore
  // The agent's new worktree is still being set up; nothing goes to it until that ends.
  settingUp?: (paneId: string) => boolean
  // A paused agent at its spend cap takes no new turn: null refuses; else the pass, given back if the engine refused the text.
  capPass?: (agent: SnapshotAgent) => { giveBack(): void } | null
  // The agent is handing over to a fresh session; only the handover's own sends go to it.
  handingOver?: (paneId: string) => boolean
  // An update waits or runs: prompts are kept on disk and typed after it, instead of now.
  hold?: PromptHold
  // Told which stored prompt an engine's pickup id stands for.
  pickups?: Pick<Pickups, "link">
  // Every prompt saved before the engine gets it, so a stop mid-send is not lost or typed twice (restart/outbox.ts).
  outbox?: SendOutbox
}

// Where each prompt waits while it goes (restart/outbox.ts): put before the engine gets it, typed right before it is
// written, done once stored or refused.
export interface SendOutbox {
  put(entry: { paneId: string; name: string; text: string; images?: string[]; message: NewMessage; at: string }): Promise<string>
  typed(id: string): Promise<void>
  done(id: string): Promise<void>
}

export interface PromptHold {
  on(): boolean
  put(prompt: { paneId: string; name: string; text: string; images?: string[] }): Promise<void>
}

export interface SystemOptions {
  bare?: boolean
  replyTo?: string
  // This message makes the agent go on with its own work, so it carries what a compaction owes it (SendPathDeps.restore).
  restore?: boolean
}

export interface SendPath {
  // Prompts being sent and replies being stored per pane; a 👍 must not slip in before them.
  pendingWrites: ReadonlyMap<string, number>
  paneBusy: (paneId: string) => () => void
  sendPrompt: SendPrompt
  // For text the app wrote itself; see sendPrompt's system flag.
  sendSystem: (agent: SnapshotAgent, text: string, options?: SystemOptions) => Promise<SendOutcome>
  attachedImages: (ids: readonly string[]) => Promise<AttachedImage[] | null>
  isIdle: (agent: SnapshotAgent) => boolean
  // Idle enough to type into; background helpers may still run.
  takesMessage: (agent: SnapshotAgent) => boolean
}

// A leading "-" could be read as an option, so it gets a space in front.
export function toPromptText(text: string, instruction: string | null): string {
  const full = instruction !== null ? `${text}\n\n${instruction}` : text
  return full.startsWith("-") ? ` ${full}` : full
}

export function createSendPath(deps: SendPathDeps): SendPath {
  const { engine, store, subagents, startContext, spaceContextOf, instructionOf } = deps

  // Prompts being sent and replies being stored per pane; a 👍 must not slip in before them.
  const pendingWrites = new Map<string, number>()
  const paneBusy = (paneId: string): (() => void) => {
    pendingWrites.set(paneId, (pendingWrites.get(paneId) ?? 0) + 1)
    return () => {
      const left = (pendingWrites.get(paneId) ?? 1) - 1
      if (left > 0) pendingWrites.set(paneId, left)
      else pendingWrites.delete(paneId)
    }
  }

  // The one path a prompt takes to an agent; nothing is stored unless the engine took it.
  const sendPrompt = async (
    agent: SnapshotAgent,
    text: string,
    replyTo: string | undefined,
    onAccepted: () => void = () => undefined,
    standup = false,
    images: readonly AttachedImage[] = [],
    // A command typed alone: no reply instruction is added.
    bare = false,
    lead?: string,
    pastes: readonly PastedRange[] = [],
    note?: Got6Tag,
    system = false,
    talk = false,
    context?: string,
    device?: string,
    restore = !system,
  ): Promise<SendOutcome> => {
    const adapter = adapterFor(agent.agentType)
    if (!adapter) return { ok: false, status: 422, error: "unsupported_agent" }
    // Only pictures need the agent to take images; a file (HTML, PDF, text) is a path in the text for any agent.
    if (images.some((image) => !isFileId(image.id)) && !adapter.withImages && adapter.imagesApart !== true) return { ok: false, status: 422, error: "images_unsupported" }
    // Got6 does these itself (switch, rename, fresh start); sent, they would put its state out of step with the agent.
    if (adapter.got6Command?.(text)) return { ok: false, status: 409, error: "got6_command" }
    if (deps.switching?.(agent.paneId) === true) return { ok: false, status: 409, error: "switch_pending" }
    if (deps.settingUp?.(agent.paneId) === true) return { ok: false, status: 409, error: "setting_up" }
    if (deps.handingOver?.(agent.paneId) === true) return { ok: false, status: 409, error: "handover_pending" }
    // Checked before anything is taken or stored, so a refused message is the caller's to keep.
    const pass = deps.capPass?.(agent) ?? null
    if (deps.capPass !== undefined && pass === null) return { ok: false, status: 409, error: "spend_cap" }
    const done = paneBusy(agent.paneId)
    try {
      const outcome = await promptAndStore(agent, text, replyTo, onAccepted, standup, images, bare, lead, pastes, note, system, talk, context, device, restore)
      if (!outcome.ok) pass?.giveBack()
      return outcome
    } catch (error) {
      pass?.giveBack()
      throw error
    } finally {
      done()
    }
  }
  const promptAndStore = async (agent: SnapshotAgent, text: string, replyTo: string | undefined, onAccepted: () => void, standup: boolean, images: readonly AttachedImage[], bare: boolean, lead: string | undefined, pastes: readonly PastedRange[], note: Got6Tag | undefined, system: boolean, talk: boolean, context: string | undefined, device: string | undefined, restore: boolean): Promise<SendOutcome> => {
    // Every prompt but a bare command carries the reply instruction in the text itself.
    const inline = !bare
    const adapter = adapterFor(agent.agentType)
    const withImages = adapter?.withImages
    const apart = adapter?.imagesApart === true
    // Each image goes by its copy in the agent's own folder, the one place its run may read without asking.
    // A failed copy keeps the shared path: reading it then asks, as before.
    const copyOf = async (image: AttachedImage): Promise<string> => (await deps.images?.forAgent(image.id, agent.paneId, agent.cwd)) ?? image.path
    const pictures = images.filter((image) => !isFileId(image.id))
    const files = images.filter((image) => isFileId(image.id))
    const paths = pictures.length > 0 && (withImages || apart) ? await Promise.all(pictures.map(copyOf)) : []
    // A kind that takes pictures apart gets plain text and the paths beside it; the file must still be there.
    if (apart && !(await allThere(paths))) return { ok: false, status: 400, error: "image_missing" }
    const withPictures = pictures.length > 0 && withImages ? withImages(text, paths) : text
    // Files (HTML, PDF, text) reach every agent as a path in the text, never as a picture input.
    const typed = files.length > 0 ? withFiles(withPictures, await Promise.all(files.map(copyOf))) : withPictures
    const apartPaths = apart ? paths : []
    // The agent's own command goes exactly as typed; it may not start a turn, so no reply is expected or tracked.
    const command = images.length === 0 && adapterFor(agent.agentType)?.isRawCommand?.(text) === true
    // A new agent's first prompt carries the space's topic and links once, in the same typed text.
    const firstPrompt = !command && startContext.take(agent)
    const status = firstPrompt ? ((await deps.startStatus?.take(agent).catch(() => null)) ?? null) : null
    const reminded = command ? null : (deps.reminder?.take(agent) ?? null)
    // Got6's own sends don't carry it, but for the one that makes an agent go on after its usage limit: they must not take it from the next message of the owner or the lead.
    const restored = command || !restore ? null : (deps.restore?.take(agent) ?? null)
    const talking = talk && !command
    const extra = command ? [] : [firstPrompt ? spaceContextOf(agent) : null, status, reminded, restored, inline ? instructionOf(agent) : null, talking ? TALK_NOTE : null].filter((part) => part !== null)
    const promptText = command ? text : toPromptText(context === undefined ? typed : `${context}\n\n${typed}`, extra.length > 0 ? extra.join("\n\n") : null)
    const storedFiles = images.flatMap((image) => (image.name !== undefined && image.size !== undefined ? [{ id: image.id, name: image.name, size: image.size }] : []))
    const held = deps.hold?.on() === true
    const giveBack = (): void => {
      if (firstPrompt) {
        startContext.giveBack(agent)
        deps.startStatus?.giveBack(agent)
      }
      if (reminded !== null) deps.reminder?.giveBack(agent)
      if (restored !== null) deps.restore?.giveBack(agent, restored)
    }
    if (held) {
      try {
        await deps.hold?.put({ paneId: agent.paneId, name: agent.name, text: promptText, ...(apartPaths.length > 0 ? { images: apartPaths } : {}) })
      } catch {
        giveBack()
        return { ok: false, status: 503, error: "hold_failed" }
      }
    }
    const fields: NewMessage = {
      kind: "prompt",
      ...messageSource(agent),
      text,
      queued: held || agent.status === "working",
      ...(replyTo === undefined ? {} : { replyTo }),
      ...(standup ? { standup } : {}),
      ...(images.length > 0 ? { images: images.map((image) => image.id) } : {}),
      ...(storedFiles.length > 0 ? { files: storedFiles } : {}),
      ...(command ? { command } : {}),
      ...(lead === undefined ? {} : { lead }),
      ...(pastes.length > 0 ? { pastes: [...pastes] } : {}),
      ...(system ? { system } : {}),
      ...(talking ? { talk: true } : {}),
      ...(device === undefined ? {} : { device }),
      ...got6Fields(note),
    }
    // Saved before the engine gets it, so a stop mid-send is known at the next start (restart/outbox.ts).
    const outbox = held ? undefined : deps.outbox
    let outboxId: string | null = null
    if (outbox !== undefined) {
      try {
        outboxId = await outbox.put({ paneId: agent.paneId, name: agent.name, text: promptText, ...(apartPaths.length > 0 ? { images: apartPaths } : {}), message: fields, at: new Date().toISOString() })
      } catch {
        giveBack()
        return { ok: false, status: 503, error: "outbox_failed" }
      }
    }
    const sentId = outboxId
    const options = { ...(apartPaths.length > 0 ? { images: apartPaths } : {}), ...(outbox !== undefined && sentId !== null ? { beforeSend: () => outbox.typed(sentId) } : {}) }
    let result: PromptResult
    try {
      result = held ? ({ ok: true } as const) : await engine.prompt(agent.paneId, promptText, Object.keys(options).length > 0 ? options : undefined)
    } catch (error) {
      if (sentId !== null) await outbox?.done(sentId).catch(() => undefined)
      throw error
    }
    if (!result.ok) {
      if (sentId !== null) await outbox?.done(sentId).catch(() => undefined)
      // A plain failure may come after the engine took the text, so only a definite refusal forgets it.
      if (result.error !== "failed") giveBack()
      if (result.error === "agent_blocked") return { ok: false, status: 409, error: "agent_blocked" }
      if (result.error === "not_found") return result.refused ? { ok: false, status: 404, error: "start_refused", note: result.detail } : { ok: false, status: 404, error: "not_found" }
      return { ok: false, status: 502, error: "engine_failed" }
    }
    const pickup = "pickup" in result ? result.pickup : undefined
    onAccepted()
    let message: Message
    try {
      await store.setManaged(agent.paneId)
      message = await store.add({ ...fields, ...(pickup === undefined || !deps.pickups ? {} : { pickup: true }) } as NewMessage)
    } finally {
      if (sentId !== null) await outbox?.done(sentId).catch(() => undefined)
    }
    if (pickup !== undefined) deps.pickups?.link(pickup, message.id)
    return { ok: true, message, ...(!held && "turn" in result && result.turn !== undefined ? { turn: result.turn } : {}) }
  }
  // Every id must name a saved image; null when one is missing.
  const attachedImages = async (ids: readonly string[]): Promise<AttachedImage[] | null> => {
    if (ids.length === 0) return []
    const images = deps.images
    if (!images) return null
    const paths = await Promise.all(ids.map((id) => images.pathOf(id)))
    const found = ids.flatMap((id, index) => {
      const file = paths[index]
      return file === null ? [] : [{ id, path: file }]
    })
    return found.length === ids.length ? found : null
  }

  // Idle in every sense the send path knows, so nothing typed can land in or between turns.
  const isIdle = (agent: SnapshotAgent): boolean => canRestart(agent, subagents.running(agent.paneId, agent.sessionId, Date.now()).length) && !pendingWrites.has(agent.paneId)
  // Idle enough to type a message into: helpers may still run.
  const takesMessageNow = (agent: SnapshotAgent): boolean => takesMessage(agent) && !pendingWrites.has(agent.paneId)

  // Every prompt the app writes itself goes this way, so none changes who the agent answers to.
  const sendSystem = (agent: SnapshotAgent, text: string, options: SystemOptions = {}): Promise<SendOutcome> =>
    sendPrompt(agent, text, options.replyTo, undefined, false, [], options.bare ?? false, undefined, [], undefined, true, false, undefined, undefined, options.restore === true)

  return { pendingWrites, paneBusy, sendPrompt, sendSystem, attachedImages, isIdle, takesMessage: takesMessageNow }
}
