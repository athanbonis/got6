import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { DecisionsPanel } from "./DecisionsPanel.js"
import { deskSpace, jobSentText, leadAgent, leadDeskErrorText, leadPauseLabel, leadStateText, openCount } from "./leadDesk.js"
import type { Decision } from "../../src/shared/leadDesk.js"
import { answerCap, pauseLead, sendJob, startLead } from "./leadDeskApi.js"
import { LeadPauseContext, type LeadPause } from "./LeadPauseSection.js"
import { HandoverOffContext } from "./UsageMeters.js"
import { LeadDeskView, type LogRequest } from "./LeadDeskView.js"
import { DecisionLogView } from "./DecisionLogView.js"
import { LEAD_REACTION_EMOJIS, SUPPORTED_AGENT_TYPES, type AccountUsage, type Agent, type KindFacts, type Message, type ModelOption, type Note, type PendingPermission, type ReactionEmoji, type Space } from "../../src/shared/types.js"
import type { SpaceGroup } from "../../src/shared/spaceGroups.js"
import { agentRenameOutcome, sameSession, shownAgentName } from "./agentRename.js"
import { setDelegate, setMine, startFresh, startHandover } from "./agentApi.js"
import { handoverErrorText, handoverStartedText } from "./handover.js"
import { delegateErrorText, detailsTagText, freshErrorText, kindLabel, mineErrorText, modelsFor, settingsAgentFor, type SwitchPreset } from "./agentControls.js"
import { AgentSettingsPanel } from "./AgentSettingsPanel.js"
import { healthBadge, healthOfBranch } from "../../src/shared/prCard.js"
import { branchPrView } from "./branchPr.js"
import type { AgentSwitches } from "./menuTypes.js"
import type { PastedRange } from "../../src/shared/pastedText.js"
import { useAgentNotice } from "./AgentNotice.js"
import { askStandup, standupSummary, type StandupResult } from "./standup.js"
import { react, renameAgent, renameSpace, saveDisplayName, sendMessage, type AgentRenameResult, type ProfileResult, type RenameResult, type SendResult } from "./api.js"
import { filterActivity, readActivityFilter, writeActivityFilter, type ActivityFilter } from "./activityFilter.js"
import { ActivityPane } from "./ActivityPane.js"
import { ActivityView } from "./ActivityView.js"
import { SettingsPage } from "./SettingsPage.js"
import { UsagePage } from "./UsagePage.js"
import { defaultAgentKind } from "./agentKind.js"
import { AppProviders } from "./AppProviders.js"
import { buildRoster, MentionsContext } from "./agentMentions.js"
import { refRepoOf, RefSpacesContext } from "./commitCheck.js"
import { createSpace, startAgent } from "./api.js"
import { runExtensionAction } from "./extensionActions.js"
import { PanelsButton, PanelsDrawer, panelsShown, usePanels, type RunExtensionAction } from "./ExtensionPanels.js"
import { prepareExtensionAction } from "./extensionsApi.js"
import { LeadHome, type AskResult, type ConversationTarget, type LeadChatSlot } from "./LeadHomePane.js"
import { TalkButton } from "./TalkButton.js"
import { TalkOverlay } from "./TalkOverlay.js"
import { useTalk } from "./useTalk.js"
import { devicesPill } from "./presence.js"
import { appendTranscript } from "./voiceInsert.js"
import { cardMessageId, homeCounts, homeSections, leadTabBadge, leadTabOpen } from "./leadHome.js"
import { boardCards } from "./boardCards.js"
import { Banner } from "./Banner.js"
import { UpdateNotice } from "./UpdateNotice.js"
import { Channel } from "./Channel.js"
import { ContextMenu } from "./ContextMenu.js"
import { drawerDraftKey, openComposerKeys, withoutSentReply, withReplyTarget } from "./drafts.js"
import { workedMs, activity, hasDetails, keepMention, type PendingMention, type ReplyMessage } from "./derive.js"
import { spaceMessages as storedInSpace, spaceStart, type History } from "./history.js"
import { ownerMessages } from "../../src/shared/got6Notes.js"
import { deckAsks, deckFolds, deckInSpace } from "./deckCards.js"
import { DecisionDeck } from "./DecisionDeck.js"
import { LeadNameContext, withoutLeadMention } from "./leadMention.js"
import { useMessageHistory } from "./useMessageHistory.js"
import { Details } from "./Details.js"
import { WhatItDid } from "./WhatItDid.js"
import { focusKind, keyInput, useKeydown } from "./keyboard.js"
import { activityTarget } from "./layout.js"
import { ManageDialogs } from "./ManageDialogs.js"
import { anyMenuOpen } from "./Menu.js"
import { ProfileBar } from "./ProfileBar.js"
import type { ProfileItemId } from "./profileMenu.js"
import { acknowledgedIds, foldedIds, heldPanes, latestPerPane, reactionChips, replyStripText } from "./replies.js"
import { leadReactionChips } from "../../src/shared/leadReact.js"
import { isActivityPage, isOldHomeHash, isOldSpacesHash, replaceRoute, routeKey, useRoute, type Route } from "./route.js"
import { LeadReturn, ShellNav, SpacesToggle } from "./ShellNav.js"
import { Composer } from "./Composer.js"
import { isFirstRun, leadChatNotes, otherPrefix, projectLines, withoutSystemPrompts } from "./leadChat.js"
import { neighbourTab, readSpacesCollapsed, shellList, tabOf, writeSpacesCollapsed, type ShellTab } from "./shellTabs.js"
import type { SearchItem } from "./search.js"
import { sendErrorText } from "./sendErrors.js"
import { ShortcutHelp } from "./ShortcutHelp.js"
import { moveSelection, nextUnreadStop, shortcutFor, stepStop, type Section, type ShortcutAction, type Stop } from "./shortcuts.js"
import { Sidebar, SpaceAgents, type AgentRenames } from "./Sidebar.js"
import { BackButton, BackDotContext, type PhoneSpace } from "./PhoneSpace.js"
import { backDot, bottomNavShown, leadReturnShown, spacesLanding, topNavShown } from "./leadShell/leadShellRoute.js"
import { useLeadShell } from "./leadShellPref.js"
import { levelAbove } from "./historyLevels.js"
import { phoneHistory } from "./phoneHistory.js"
import { spaceStatuses } from "./spaceStatus.js"
import { GroupDialogs } from "./GroupDialogs.js"
import { sidebarOrder } from "./spaceGroups.js"
import { useSpaceGroups } from "./useSpaceGroups.js"
import { renameOutcome } from "./spaceManage.js"
import { SpacesHome } from "./SpacesHome.js"
import { useSwipeShut } from "./sideDrawer.js"
import { ProgressRing } from "./ProgressRing.js"
import { TopBar } from "./TopBar.js"
import { useAppNavigation } from "./useAppNavigation.js"
import { useAppNotifications } from "./useAppNotifications.js"
import { useDialogs } from "./useDialogs.js"
import { useFirstRun } from "./useFirstRun.js"
import { useSetupNote } from "./useSetupNote.js"
import { SetupNote } from "./SetupNote.js"
import { useDrafts } from "./useDrafts.js"
import { keepBox, type KeptText, LEAD_ASK_BOX } from "./keptText.js"
import { useFoldedList } from "./useFoldedList.js"
import { useJump } from "./useJump.js"
import { useLayoutMode } from "./useLayoutMode.js"
import { useReactFailure } from "./useReactFailure.js"
import { useReadState } from "./useReadState.js"
import { useSections } from "./useSections.js"
import { useServerState } from "./useServerState.js"
import { saveChosenTab } from "./spaceTabs.js"
import { useTabBadge } from "./useTabBadge.js"
import { leadDotShown } from "./tabBadge.js"
import { useVisible } from "./useVisible.js"

// Shown until the first state arrives; the server sends the real name.
const NAME_BEFORE_LOAD = "You"
const NO_MODELS: Readonly<Record<string, readonly ModelOption[]>> = {}
const NO_KINDS: Readonly<Record<string, string>> = {}
// An older server sends no list: then every supported kind is offered, as before.
const ALL_KINDS: readonly string[] = SUPPORTED_AGENT_TYPES
const NO_KIND_FACTS: Readonly<Record<string, KindFacts>> = {}
const NO_BETA_KINDS: readonly string[] = []
const NO_NOTES: readonly Note[] = []
const NO_PERMISSIONS: readonly PendingPermission[] = []
const NO_DECISIONS: readonly Decision[] = []
const NO_MESSAGES: readonly Message[] = []
const NO_ACCOUNTS: readonly AccountUsage[] = []
const NO_GROUPS: readonly SpaceGroup[] = []
const NO_AGENTS: Agent[] = []
// The draft key of Lead's box while no lead runs.
const LEAD_ASK_KEY = "lead-ask"

// What the owner sees in a space: Got6's own notes to the lead left out.
function shownInSpace(history: History, spaceId: string): Message[] {
  return ownerMessages(storedInSpace(history, spaceId))
}

type Selection = { scope: string; id: string }

// Without a channel: still loading, a closed space, or no Activity item opened yet.
function emptyMainText(loaded: boolean, spaceId: string | null): string {
  if (!loaded) return "Loading…"
  return spaceId === null ? "Pick a space to see its conversation here." : "This space is closed."
}

// The composition root: wires server state, routing, read state and dialogs into the layout.
// kept: on a device page, typed text that must outlive this app (a sign-out or a scope change unmounts it).
export function App({ kept }: { kept?: KeptText } = {}) {
  const { state, reachable, signedOut, engineUp, spaces, agents, refresh } = useServerState()
  const spaceGroups = useSpaceGroups(state?.groups ?? NO_GROUPS, spaces, refresh)
  const groupDialogOpen = spaceGroups.dialog !== null
  const [route, navigate] = useRoute()
  // Old #/today and #/brief links open Lead under its own address.
  useEffect(() => {
    if (isOldHomeHash(window.location.hash)) replaceRoute({ view: "lead" })
    else if (isOldSpacesHash(window.location.hash)) replaceRoute({ view: "spaces" })
  }, [routeKey(route)])
  const visible = useVisible()
  const mode = useLayoutMode()
  // With the new lead shell on, the Spaces view is gone: a link or Back onto it lands on Lead with the rings open.
  const shellPref = useLeadShell()
  const where = { pref: shellPref, mode }
  const [ringsWanted, setRingsWanted] = useState(false)
  const ringsShown = useCallback(() => setRingsWanted(false), [])
  useEffect(() => {
    const landing = spacesLanding(where, route)
    if (landing === null) return
    setRingsWanted(true)
    replaceRoute(landing)
  }, [routeKey(route), shellPref, mode])
  const [selection, setSelection] = useState<Selection | null>(null)
  // Which Settings section to open; n changes on every request so the same one can be asked twice.
  const [settingsTarget, setSettingsTarget] = useState<{ section: string; n: number } | null>(null)
  const [mention, setMention] = useState<PendingMention | null>(null)
  const [focusRequest, setFocusRequest] = useState(0)
  const [searchFocus, setSearchFocus] = useState(0)
  const [searchOpen, setSearchOpen] = useState(false)
  // The Activity item opened last; marked in the list.
  const [recentItemId, setRecentItemId] = useState<string | null>(null)
  const [jobText, setJobText] = useState(() => kept?.boxes.get(LEAD_ASK_BOX) ?? "")
  useEffect(() => {
    if (kept !== undefined) keepBox(kept, LEAD_ASK_BOX, jobText)
  }, [kept, jobText])
  // Bumped when extensions change, so the Lead panels reload.
  const [extensionsVersion, setExtensionsVersion] = useState(0)
  const panels = usePanels(extensionsVersion)
  const [panelsOpenState, setPanelsOpen] = useState(false)
  // Open only while there is something to show.
  const panelsOpen = panelsOpenState && panelsShown(panels.view)
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>(readActivityFilter)
  const [railSlot, setRailSlot] = useState<HTMLDivElement | null>(null)
  // One place for the phone's progress ring and the Lead's Auto, in every page and state.
  const [liveSlot, setLiveSlot] = useState<HTMLSpanElement | null>(null)
  const [spacesCollapsed, setSpacesCollapsed] = useState(readSpacesCollapsed)
  const dialogOpen = useRef(false)
  const openSpaceId = useRef<string | null>(null)
  const openDraftKeys = useRef<readonly string[]>([])
  const drafts = useDrafts(state, openDraftKeys, kept?.drafts)
  const { saveDraft, saveRenameDraft, onDraftSend, replyTargets, setReplyTargets } = drafts

  const { navigateTo, takeFocus, go } = useAppNavigation(route, navigate, dialogOpen)
  const requestFocus = useCallback(() => setFocusRequest((count) => count + 1), [])
  const messageHistory = useMessageHistory(state)
  const { history } = messageHistory
  // Every message loaded this visit, oldest first.
  const messages = history.messages
  const reactions = state?.reactions ?? []
  const leadReactions = useMemo(() => leadReactionChips(state?.leadReactions ?? [], LEAD_REACTION_EMOJIS), [state?.leadReactions])
  const acknowledged = acknowledgedIds(reactions)
  const myName = state?.me.displayName ?? NAME_BEFORE_LOAD
  const myAvatar = state?.me.avatar ?? null

  const mentions = useMemo(() => ({ roster: buildRoster(agents, messages), open: navigateTo }), [agents, messages, navigateTo])
  const refSpaces = useMemo(() => ({ repoOf: (spaceId: string): string | null => { const space = spaces.find((candidate) => candidate.id === spaceId); return space === undefined ? null : refRepoOf(space) } }), [spaces])
  const leadOpen = route.view === "lead" || route.view === "none"
  const phone = mode === "compact"
  // The Spaces tab is the shell. Phones list the spaces in the Lead drawer; wider windows beside a space.
  const spacesShell = route.view === "spaces"
  const current: Stop =
    route.view === "space" || route.view === "activity" ? route : spaces.length > 0 ? { view: "space", id: spaces[0].id } : { view: "activity" }
  // On Lead no space is shown, so none is recorded as where Home was left.
  const { enter, listShown, closeList, press } = useSections(route, leadOpen || spacesShell ? route : current, spaces, mode, navigateTo)
  // Lead is not a section, so Home from it goes back where Home was left.
  const pressSection = (pressed: Section): void => (pressed === "home" ? navigateTo({ view: "spaces" }) : press(pressed))
  const tab = tabOf(route)
  const list = shellList({ tab, mode, collapsed: spacesCollapsed })
  const onTab = (pressed: ShellTab): void => {
    if (pressed === "spaces") return pressSection("home")
    closeList(false)
    navigateTo({ view: "lead" })
  }
  const toggleSpaces = (): void => {
    if (mode !== "wide") return press("home")
    writeSpacesCollapsed(!spacesCollapsed)
    setSpacesCollapsed(!spacesCollapsed)
  }
  const target = activityTarget(route, messages, spaces)
  // The channel the main area shows: the open space in Home, the opened item's space in Activity.
  const currentSpaceId = leadOpen || spacesShell ? null : current.view === "space" ? current.id : (target?.spaceId ?? null)
  const openSpace = spaces.find((space) => space.id === currentSpaceId)
  const page = route.view === "space" ? route.page : undefined
  const loaded = state !== null
  // A phone gives an address opened from a link the levels above it; a wider window has no page for a tab.
  useEffect(() => {
    if (phone) return phoneHistory().seed()
    if (!loaded) return
    if (route.view === "space" && page !== undefined) replaceRoute({ view: "space", id: route.id })
  }, [phone, routeKey(route), loaded])

  const dialogs = useDialogs(openSpace, navigateTo)
  const { details, setDetails, helpOpen, setHelpOpen, profileOpen, setProfileOpen, manage, setManage, manageBusy, setManageBusy, contextMenu, setContextMenu, renameAsk, profileButton } = dialogs
  const { whatItDid, openDetails, openWhatItDid, closeWhatItDid } = dialogs
  const { closeDetails, closeHelp, showHelp, closeManage, closeContextMenu, newAgent, endAgent, closeOpenSpace, closeSpaceFor, newAgentIn, renameSpaceFor, renameAsked, closeProfile } = dialogs
  const openSetup = useCallback(() => setManage((open) => open ?? { kind: "setup", auto: true }), [setManage])
  useFirstRun(openSetup)
  const setupNote = useSetupNote(manage === null)

  // Everything loaded, for Unread and Mark all read; All and Read show only what has nothing missing between.
  const loadedActivity = activity(messages)
  const feedStart = history.all.start
  const activityItems = feedStart === null ? loadedActivity : loadedActivity.filter((message) => message.at >= feedStart)
  const spaceMessages = currentSpaceId === null ? [] : shownInSpace(history, currentSpaceId)
  const shownFrom = currentSpaceId === null ? null : spaceStart(history, currentSpaceId)
  const openId = openSpace?.id ?? null
  const { lastSeen, unreadBySpace, activityUnread, newMarker, markUnread, markAllRead } = useReadState({
    state,
    spaces,
    messages,
    history,
    loadedActivity,
    currentSpaceId,
    openId,
    openSpaceId,
    spaceMessages,
    visible,
    refresh,
  })
  const shownActivity = filterActivity(activityFilter === "unread" ? loadedActivity : activityItems, activityFilter, lastSeen, target?.messageId ?? null)
  const unread = new Map(spaces.map((space) => [space.id, unreadBySpace.get(space.id) ?? 0]))

  // A dialog takes the place of the sheet it was opened from.
  const dialogShown = manage !== null || groupDialogOpen || helpOpen
  useEffect(() => {
    if (dialogShown) phoneHistory().settled(() => undefined)
  }, [dialogShown])
  useLayoutEffect(() => {
    dialogOpen.current = helpOpen || profileOpen || manage !== null || groupDialogOpen || contextMenu !== null
    openSpaceId.current = openId
    // On Lead the open box is the lead's own.
    const leadPaneOpen = leadOpen ? leadAgent(agents, state?.leadDesk)?.paneId : undefined
    openDraftKeys.current = openComposerKeys(openId, leadPaneOpen !== undefined ? [leadPaneOpen] : [])
  })

  const { jump, jumpTo, jumped } = useJump(target)

  // #/activity is the Activity page; an old item address opens its message in its space.
  const activityPage = isActivityPage(route)
  useEffect(() => {
    if (route.view !== "activity" || !route.item) return
    jumpTo(route.item)
    replaceRoute({ view: "space", id: route.item.spaceId })
    setFocusRequest((count) => count + 1)
  }, [routeKey(route)])
  const { listColumn, onListClick, onListKey } = useFoldedList(listShown, closeList, requestFocus)
  useSwipeShut(listShown, () => closeList(true))
  const [reactFailure, setReactFailure] = useReactFailure(currentSpaceId)


  const { notifications, alerts } = useAppNotifications(state, currentSpaceId, current.view === "activity", navigateTo, requestFocus, leadOpen)

  const chooseActivityFilter = (filter: ActivityFilter) => {
    writeActivityFilter(filter)
    setActivityFilter(filter)
  }

  const onSend = useCallback(
    async (paneId: string, text: string, replyTo: string | null, images: readonly string[], pastes: readonly PastedRange[]): Promise<SendResult> => {
      const result = await sendMessage(paneId, text, replyTo, images, pastes)
      if (result.ok) {
        if (replyTo !== null) setReplyTargets((targets) => withoutSentReply(targets, replyTo))
        await refresh()
      }
      return result
    },
    [refresh],
  )
  const onReact = useCallback(
    async (message: ReplyMessage, emoji: ReactionEmoji) => {
      const result = await react(message.id, emoji)
      if (!result.ok) {
        const name = shownAgentName(message, agents.find((agent) => agent.paneId === message.paneId))
        return setReactFailure({ messageId: message.id, text: sendErrorText(result.error, name) })
      }
      setReactFailure((failure) => (failure?.messageId === message.id ? null : failure))
      await refresh()
    },
    [refresh, agents],
  )
  const onSaveName = useCallback(
    async (name: string): Promise<ProfileResult> => {
      const result = await saveDisplayName(name)
      if (result.ok) await refresh()
      return result
    },
    [refresh],
  )
  const cancelReply = useCallback((spaceId: string) => setReplyTargets((targets) => withReplyTarget(targets, spaceId, null)), [])
  const clearMention = useCallback(() => setMention(null), [])
  const onRenameAgent = useCallback(
    async (agent: Agent, typed: string): Promise<AgentRenameResult> => {
      const outcome = agentRenameOutcome(agent, typed, agents.filter((other) => other.workspaceId === agent.workspaceId))
      if (outcome.kind === "unchanged") return { ok: true }
      if (outcome.kind === "error") return { ok: false, error: outcome.error }
      const result = await renameAgent(agent.paneId, outcome.name)
      drafts.agentRenameSaved(agent.paneId, result.ok)
      if (result.ok) await refresh()
      return result
    },
    [agents, refresh, drafts.agentRenameSaved],
  )
  const agentRenames = useMemo(
    (): AgentRenames => ({
      draftOf: drafts.agentRenameDraftOf,
      onDraft: drafts.saveAgentRenameDraft,
      onRename: onRenameAgent,
    }),
    [drafts.agentRenameDraftOf, drafts.saveAgentRenameDraft, onRenameAgent],
  )
  const modelLists = state?.models
  const modelChoices = modelLists ?? NO_MODELS
  const effortLists = state?.efforts
  const effortChoices = effortLists ?? NO_MODELS
  const kinds = state?.kinds ?? NO_KINDS
  const startKinds = state?.startKinds ?? ALL_KINDS
  const betaKinds = state?.betaKinds ?? NO_BETA_KINDS
  const agentNotice = useAgentNotice()
  const showAgentNotice = agentNotice.show
  const agentSwitches = useMemo(
    (): AgentSwitches => ({
      onDelegate: async (agent, on) => {
        const result = await setDelegate(agent.paneId, on)
        if (!result.ok) showAgentNotice(agent.workspaceId, delegateErrorText(agent.name, result.error))
        await refresh()
        return result
      },
      onMine: async (agent, on) => {
        const result = await setMine(agent.paneId, on, agent.name)
        if (!result.ok) showAgentNotice(agent.workspaceId, mineErrorText(agent.name, result.error))
        await refresh()
        return result
      },
      models: modelChoices,
      efforts: effortChoices,
      onSwitchModel: (agent) => setManage({ kind: "model", agent }),
      onChangeAvatar: (agent) => setManage({ kind: "avatar", agent }),
      onShowChanges: (agent) => setManage({ kind: "changes", agent }),
      onShowGate: (agent) => setManage({ kind: "gate", agent }),
      healthOf: (agent) => {
        const health = healthOfBranch(panels.view, branchPrView(agent)?.branch ?? null)
        return health === null ? null : healthBadge(health)
      },
      onShowScreen: (agent, messageId) => setManage({ kind: "screen", paneId: agent.paneId, agentName: agent.name, messageId: messageId ?? null }),
      onShowNotebook: (agent) => setManage({ kind: "notebook", paneId: agent.paneId, agentName: agent.name }),
      onHandover: (agent) => {
        void startHandover(agent.paneId, agent.name).then(async (result) => {
          showAgentNotice(agent.workspaceId, result.ok ? handoverStartedText(agent.name) : handoverErrorText(agent.name, result.error))
          await refresh()
        })
      },
    }),
    [showAgentNotice, refresh, modelChoices, effortChoices, panels.view],
  )
  const onSwitchSettings = useCallback((agent: Agent, preset: SwitchPreset) => setManage({ kind: "model", agent, preset }), [])
  const onStartFresh = useCallback(
    async (agent: Agent): Promise<string | null> => {
      const result = await startFresh(agent.paneId, agent.name)
      await refresh()
      return result.ok ? null : freshErrorText(agent.name, result.error)
    },
    [refresh],
  )
  const onStandup = useCallback(
    async (spaceId: string, question: string | null): Promise<StandupResult> => {
      const result = await askStandup(spaceId, question)
      if (result.ok) {
        showAgentNotice(spaceId, standupSummary(result))
        await refresh()
      }
      return result
    },
    [showAgentNotice, refresh],
  )
  const modelsOf = useCallback((agentType: string) => modelsFor(modelLists ?? {}, agentType), [modelLists])
  const effortsOf = useCallback((agentType: string) => modelsFor(effortLists ?? {}, agentType), [effortLists])
  const onRenameSpace = useCallback(
    async (spaceId: string, typed: string): Promise<RenameResult> => {
      const outcome = renameOutcome(spaceId, typed, spaces)
      if (outcome.kind === "unchanged") return { ok: true }
      if (outcome.kind === "error") return { ok: false, error: outcome.error }
      const result = await renameSpace(spaceId, outcome.name)
      drafts.renameSaved(spaceId, result.ok)
      if (result.ok) await refresh()
      return result
    },
    [spaces, refresh, drafts.renameSaved],
  )

  const members = openSpace ? agents.filter((agent) => agent.workspaceId === openSpace.id) : []

  const scope = current.view === "activity" ? "activity" : `space:${currentSpaceId}`
  if (selection !== null && selection.scope !== scope) setSelection(null)
  const selectable: Message[] = current.view === "activity" ? shownActivity : openSpace ? spaceMessages : []
  const selected = selection?.scope === scope ? selectable.find((message) => message.id === selection.id) : undefined
  if (mention !== null && !keepMention(mention, spaces.map((space) => space.id), current)) setMention(null)
  const stops: Stop[] = sidebarOrder(spaceGroups.spaces, spaceGroups.groups).map((space): Stop => ({ view: "space", id: space.id }))

  // An Activity item opens its space at the message.
  const openItem = (message: Message): void => {
    const item = { spaceId: message.workspaceId, messageId: message.id }
    setRecentItemId(message.id)
    jumpTo(item)
    navigateTo({ view: "space", id: item.spaceId })
    setFocusRequest((count) => count + 1)
  }


  // An extension panel's action: the extension prepares a folder, then its own space, an agent there and its prompt sent once.
  const onExtensionAction: RunExtensionAction = async (extension, action, progress) => {
    const input = {
      extension,
      action: action.action,
      input: action.input,
      spaces,
      takenNames: (spaceId: string) => agents.filter((agent) => agent.workspaceId === spaceId).map((agent) => agent.name),
      kindFor: (spaceId: string | null) => defaultAgentKind(spaceId ?? "", messages, startKinds),
    }
    const result = await runExtensionAction(input, {
      prepare: prepareExtensionAction,
      createSpace: (name, cwd, grant) => createSpace(name, cwd, grant),
      start: (spaceId, name, kind, integration) => startAgent(spaceId, name, kind, false, null, true, integration),
      send: (paneId, text) => sendMessage(paneId, text, null),
      progress,
    })
    await refresh()
    return result
  }

  // Lead desk: pinned in the sidebar and the top bar; its space shows the Decisions beside the chat.
  const leadDeskView = state?.leadDesk
  const desk = deskSpace(spaces, leadDeskView)
  const lead = leadAgent(agents, leadDeskView)
  const [leadStarting, setLeadStarting] = useState(false)
  // Bumped to focus the lead's box on the Lead tab.
  const [leadFocus, setLeadFocus] = useState(0)
  // Asks the Lead desk to show the decision log (Ctrl+K or its button).
  const [logRequest, setLogRequest] = useState<LogRequest | null>(null)
  // The owner writes a long message to the lead: the Decisions deck folds to one line.
  const [leadTypingLong, setLeadTypingLong] = useState(false)
  const [deskPrefill, setDeskPrefill] = useState<{ text: string; n: number } | null>(null)
  // Talk mode's unsent words for the lead's box.
  const [talkInsert, setTalkInsert] = useState<{ text: string; n: number } | null>(null)
  // The last line from a send through the job route, beside Send.
  const [askNote, setAskNote] = useState<string | null>(null)
  const [leadError, setLeadError] = useState<string | null>(null)
  // From Lead it stays on Lead; elsewhere it opens the desk.
  const onStartLead = async (stay = false): Promise<void> => {
    setLeadStarting(true)
    setLeadError(null)
    const started = await startLead()
    await refresh()
    setLeadStarting(false)
    if (!started.ok) return setLeadError(leadDeskErrorText(started.error))
    if (!stay) navigateTo({ view: "space", id: started.workspaceId })
  }
  const leadMessages = lead && desk ? withoutSystemPrompts(shownInSpace(history, desk.id).filter((message) => message.paneId === lead.paneId)) : NO_MESSAGES
  // Words for the lead's box: appended to its draft (or the empty page's text), and shown if the box is open.
  const keepForLead = (text: string): void => {
    if (lead === undefined || desk === undefined || isFirstRun(spaces, desk.id, leadMessages.length, false, engineUp)) return setJobText((current) => appendTranscript(current, text))
    const key = drawerDraftKey(lead.paneId)
    saveDraft(key, appendTranscript(drafts.draftOf(key), text))
    setTalkInsert((last) => ({ text, n: (last?.n ?? 0) + 1 }))
  }
  // A plan step's "Ask why": the words go in the lead's box and Lead opens; the owner sends it.
  const askLead = (text: string): void => {
    keepForLead(text)
    navigateTo({ view: "lead" })
    setLeadFocus((n) => n + 1)
  }
  // Talk mode (beta): one session for the Lead page, so it goes on when the first message turns the empty page into
  // the chat. Words not sent go into the box on show: the empty page's, or the chat's (stored too, for a box mounted later).
  const talk = useTalk({
    paneId: lead?.paneId ?? null,
    leadName: lead?.name ?? "Got6",
    here: leadOpen,
    held: state?.presence?.talk ?? null,
    onStart: lead === undefined ? () => void onStartLead(true) : undefined,
    onAnswer: () => void refresh(),
    onKeep: keepForLead,
  })
  const toggleLeadPause = async (): Promise<void> => {
    if (!leadDeskView) return
    setLeadError(null)
    const result = await pauseLead(!leadDeskView.paused)
    if (!result.ok) setLeadError(leadDeskErrorText(result.error))
    await refresh()
  }
  const handoverOff = useMemo(() => new Set(spaces.filter((space) => space.autoHandoverOff === true).map((space) => space.id)), [spaces])
  const leadPause: LeadPause | null = leadDeskView ? { label: leadPauseLabel(leadDeskView, lead), state: leadStateText(leadDeskView, lead), error: leadError, onToggle: () => void toggleLeadPause() } : null
  const deskActive = desk !== undefined && openSpace?.id === desk.id && !leadOpen
  const openDesk = (): void => {
    if (desk) navigateTo({ view: "space", id: desk.id })
    else void onStartLead()
  }
  // The agents of the open space, below the list or in the phone's sheet.
  const agentsProps = {
    members,
    messages: spaceMessages,
    acknowledged,
    engineUp,
    now: Date.now(),
    kinds,
    agentRenames,
    agentSwitches,
    prsNeedSignIn: state?.prsNeedSignIn,
    onNewAgent: () => newAgent(null),
    onEndAgent: endAgent,
    onMention: (agent: Agent) => replyTo(agent.workspaceId, agent.name),
  }
  // The decision log, for one space or all.
  const showLog = (spaceId: string | null): void => {
    setLogRequest((last) => ({ n: (last?.n ?? 0) + 1, spaceId }))
    if (phone && desk) navigateTo({ view: "space", id: desk.id, page: "log" })
    else if (!deskActive) openDesk()
  }
  const phoneSpace: PhoneSpace | null =
    phone && openSpace
      ? {
          openPage: (next) => (next === "log" ? showLog(null) : navigateTo({ view: "space", id: openSpace.id, page: next })),
          // Progress goes back to where it was opened from; with no history, to Lead.
          onBack: () => (route.view === "space" && route.page === "progress" ? phoneHistory().back({ view: "lead" }) : navigateTo(levelAbove(route) ?? { view: "spaces" })),
          onSearch: () => setSearchFocus((count) => count + 1),
          decisions: leadDeskView ? openCount(leadDeskView) : 0,
          agents: (onPicked) => (
            <SpaceAgents
              {...agentsProps}
              openSpace={openSpace}
              onPick={(agent) => {
                onPicked()
                replyTo(agent.workspaceId, agent.name)
              }}
            />
          ),
        }
      : null
  const deskWrap = (channel: ReactNode): ReactNode =>
    openSpace?.leadDesk === true && leadDeskView ? (
      <LeadDeskView
        channel={channel}
        open={openCount(leadDeskView)}
        leadName={lead?.name ?? "the lead"}
        phone={phoneSpace}
        page={page}
        spaceLabel={openSpace.label}
        logRequest={logRequest}
        onLogShown={() => setLogRequest(null)}
        log={(spaceId, back) => <DecisionLogView initialSpace={spaceId} onBack={back} onOpenSpace={(id) => navigateTo({ view: "space", id })} />}
        panel={<DecisionsPanel onOpenLog={() => showLog(null)} view={leadDeskView} lead={lead} engineUp={engineUp} starting={leadStarting} onStart={() => void onStartLead()} onOpenSpace={(id) => navigateTo({ view: "space", id })} onChanged={() => void refresh()} deckShown={deckInSpace(openSpace?.leadDesk, true)} />}
      />
    ) : (
      channel
    )
  // In Activity the answer is typed in place: in the shown channel, or by opening the item it came from.
  const replyTo = (spaceId: string, name: string, via?: Message): void => {
    setMention({ spaceId, name, from: current })
    if (current.view === "activity" && spaceId === currentSpaceId) return
    if (current.view === "activity" && via !== undefined) return openItem(via)
    navigateTo({ view: "space", id: spaceId })
  }

  const agentsByPane = new Map(agents.map((agent) => [agent.paneId, agent]))
  const nameNow = (message: Message): string => shownAgentName(message, agentsByPane.get(message.paneId))

  const startReply = (message: ReplyMessage): void => {
    setReplyTargets((targets) => withReplyTarget(targets, message.workspaceId, message.id))
    replyTo(message.workspaceId, nameNow(message), message)
  }

  // Lead's first-run box, and its box while no lead runs: through the job route, which starts the lead.
  const sendToLead = async (text: string, clearDraft: boolean): Promise<AskResult> => {
    // Everything here goes to the lead; "@<lead>" in front says nothing.
    const result = await sendJob(withoutLeadMention(text, lead?.name ?? ""), null)
    await refresh()
    if (!result.ok) return { ok: false, note: leadDeskErrorText(result.error) }
    if (clearDraft) setJobText("")
    return { ok: true, note: jobSentText(result, lead?.name ?? "The lead") }
  }
  const onAsk = (text: string): Promise<AskResult> => sendToLead(text, true)
  // Lead's calm view: to the running lead as a normal message, else through the job route.
  const onSendLead = async (text: string): Promise<AskResult> => {
    if (!lead || lead.gone || desk === undefined) return sendToLead(text, false)
    const result = await onSend(lead.paneId, withoutLeadMention(text, lead.name), null, [], [])
    return result.ok ? { ok: true, note: null } : { ok: false, note: sendErrorText(result.error, lead.name) }
  }
  // Lead: the page is the lead's chat; another agent's space opens to read, never a box to type to it.
  const openFromLead = (paneId: string): void => {
    const to = leadTabOpen(paneId, lead?.paneId ?? null, agents)
    if (to?.kind === "space") navigateTo({ view: "space", id: to.id })
  }
  // "Open conversation": the card's space, at its message when it is loaded.
  const openConversation = (target: ConversationTarget): void => {
    if (target.workspaceId === null) return
    const messageId = cardMessageId(target.paneId, target.at, target.sourceId, messages)
    navigateTo(messageId === null ? { view: "space", id: target.workspaceId } : { view: "activity", item: { spaceId: target.workspaceId, messageId } })
  }

  const replyId = openSpace ? replyTargets[openSpace.id] : undefined
  const replyOriginal = replyId === undefined ? undefined : spaceMessages.find((message) => message.id === replyId)

  const escape = (): boolean => {
    // A start or end in flight cannot be cancelled, so its dialog stays open.
    if (manage) {
      if (!manageBusy) setManage(null)
    } else if (groupDialogOpen) {
      if (!spaceGroups.busy) spaceGroups.close()
    } else if (profileOpen) setProfileOpen(false)
    else if (helpOpen) setHelpOpen(false)
    else if (listShown) closeList(true)
    else if (details) setDetails(null)
    else if (whatItDid) closeWhatItDid()
    else if (panelsOpen) setPanelsOpen(false)
    else if (selected) setSelection(null)
    else return false
    return true
  }

  const activate = (message: Message): boolean => {
    if (current.view === "activity") {
      openItem(message)
      return true
    }
    if (message.kind !== "reply" || !hasDetails(message)) return false
    openDetails(message)
    return true
  }

  const run = (action: ShortcutAction): boolean => {
    if (manage && action.type !== "escape") return false
    switch (action.type) {
      case "focusSearch":
        closeProfile()
        setHelpOpen(false)
        setSearchFocus((count) => count + 1)
        return true
      case "openActivity":
        navigateTo({ view: "activity" })
        return true
      case "goTab":
        if (action.tab !== tab) onTab(action.tab)
        return true
      case "stepTab": {
        const next = neighbourTab(tab, action.step)
        if (next !== null) onTab(next)
        return true
      }
      case "toggleHelp":
        closeProfile()
        setHelpOpen(!helpOpen)
        return true
      case "stepSpace":
        return go(stepStop(stops, current, action.step))
      case "stepUnreadSpace":
        return go(nextUnreadStop(stops, current, action.step, (stop) => stop.view === "space" && (unread.get(stop.id) ?? 0) > 0))
      case "moveSelection": {
        const id = moveSelection(selectable.map((message) => message.id), selected?.id ?? null, action.step)
        if (id === null) return false
        setSelection({ scope, id })
        return true
      }
      case "activate":
        return selected !== undefined && activate(selected)
      case "reply":
        if (!selected || selected.kind === "prompt") return false
        replyTo(selected.workspaceId, nameNow(selected), selected)
        return true
      case "replyToMessage":
        if (selected?.kind !== "reply") return false
        startReply(selected)
        return true
      case "react":
        if (selected?.kind !== "reply") return false
        if (action.emoji === "👍" && (!latestPerPane(messages, foldedIds(state?.notes ?? NO_NOTES, agents), heldPanes(agents)).has(selected.id) || !sameSession(selected, agentsByPane.get(selected.paneId), state?.notes ?? NO_NOTES))) return false
        void onReact(selected, action.emoji)
        return true
      case "escape":
        return escape()
      default:
        action satisfies never
        return false
    }
  }

  useKeydown((event) => {
    const popupOpen = searchOpen || anyMenuOpen()
    const context = { focus: focusKind(event.target), dialogOpen: popupOpen || helpOpen || profileOpen || manage !== null || groupDialogOpen || contextMenu !== null, hasSelection: selected !== undefined, mac: /Mac|iPhone|iPad/.test(navigator.platform) }
    const action = shortcutFor(keyInput(event), context)
    return action !== null && run(action)
  })

  const pick = (item: SearchItem): void => {
    switch (item.kind) {
      case "home":
        if (phone) return pressSection("home")
        enter("home")
        setFocusRequest((count) => count + 1)
        return
      case "activity":
        navigateTo({ view: "activity" })
        return
      case "decisions":
        showLog(item.spaceId)
        return
      case "space":
        navigateTo({ view: "space", id: item.id })
        setFocusRequest((count) => count + 1)
        return
      case "agent":
        replyTo(item.spaceId, item.name)
        return
      case "message": {
        const { message } = item.hit
        jumpTo({ spaceId: message.workspaceId, messageId: message.id })
        navigateTo({ view: "space", id: message.workspaceId })
        setFocusRequest((count) => count + 1)
        return
      }
      default:
        item satisfies never
    }
  }

  // The Lead tab's own chat: the lead's messages in its space, with its cards and lines.
  const renderChat = (agent: Agent, space: Space, asks: number, lead: LeadChatSlot) => {
    const from = spaceStart(history, space.id)
    const paneMessages = withoutSystemPrompts(shownInSpace(history, space.id).filter((message) => message.paneId === agent.paneId))
    const draftKey = drawerDraftKey(agent.paneId)
    const drawerReplyId = replyTargets[space.id]
    const original = drawerReplyId === undefined ? undefined : paneMessages.find((message) => message.id === drawerReplyId)
    const focusBox = (): void => setLeadFocus((count) => count + 1)
    return (
        <Channel
          key={agent.paneId}
          inDrawer
          space={space}
          members={[agent]}
          messages={paneMessages}
          older={{
            more: from !== null,
            loading: messageHistory.loading(space.id),
            load: () => messageHistory.loadOlder(space.id),
            until: (messageId) => messageHistory.loadUntil(space.id, messageId),
          }}
          myName={myName}
          engineUp={engineUp}
          selectedId={null}
          newId={lead.newId}
          mention={null}
          draft={drafts.draftOf(draftKey)}
          onDraft={(_, text) => {
            saveDraft(draftKey, text)
            setLeadTypingLong(deckFolds(text))
          }}
          onDraftSend={(_, sent, phase, stillOpen) => onDraftSend(draftKey, sent, phase, stillOpen)}
          takeFocus={takeFocus}
          focusRequest={asks}
          composerEpoch={drafts.composerEpoch}
          onMentioned={clearMention}
          onDetails={openDetails}
          onWhatItDid={openWhatItDid}
          reactions={reactionChips(reactions)}
          leadReactions={leadReactions}
          acknowledged={acknowledged}
          replying={original ? { messageId: original.id, text: replyStripText(original, myName, agentsByPane) } : null}
          reactError={reactFailure}
          onReact={onReact}
          onReply={(message) => {
            setReplyTargets((targets) => withReplyTarget(targets, message.workspaceId, message.id))
            focusBox()
          }}
          onCancelReply={cancelReply}
          onSend={onSend}
          onNewAgent={(name) => setManage({ kind: "new", space, name: name ?? "" })}
          onEndAgent={endAgent}
          renameDraft={drafts.renameDraftOf(space.id)}
          onRenameDraft={saveRenameDraft}
          onRenameSpace={onRenameSpace}
          onCloseSpace={() => closeSpaceFor(space)}
          renameAsk={0}
          onRenameAsked={renameAsked}
          onAboutSaved={refresh}
          onRenameAgent={onRenameAgent}
          onStandup={onStandup}
          onSwitchSettings={onSwitchSettings}
          onStartFresh={onStartFresh}
          kinds={kinds}
          agentSwitches={agentSwitches}
          onMention={focusBox}
          jump={null}
          onJumped={jumped}
          alerts={alerts.filter((alert) => alert.kind === "context" && alert.paneId === agent.paneId)}
          notes={leadChatNotes((state?.notes ?? NO_NOTES).filter((note) => note.paneId === agent.paneId && (from === null || note.at >= from)))}
          notice={agentNotice.textFor(space.id)}
          permissions={(state?.permissions ?? NO_PERMISSIONS).filter((ask) => ask.paneId === agent.paneId)}
          extraLines={lead.extraLines}
          prefill={lead.prefill}
          composerBesideSend={<TalkButton talk={talk} />}
          composerInsert={talkInsert}
          onStatus={lead.onStatus}
          aboveComposer={lead.deck}
          statusAside={lead.statusAside}
          formatAside={lead.standButton}
          placeholder={`Message ${agent.name}…`}
          emptyText={lead.emptyText ?? `Nothing from ${agent.name} yet. Tell it what to get done.`}
          emptyArt={lead.emptyArt}
        />
    )
  }

  // Lead's box while no lead runs: the same message box, sent through the job route (which starts the lead).
  // The text stays in the box until the server kept it.
  const renderAsk = (prefill: { text: string; n: number } | null) => {
    const name = lead?.name ?? "Got6"
    const refuse = async () => ({ ok: false as const, error: "not_found" as const })
    return (
      <Composer
        key={`lead-ask:${drafts.composerEpoch}`}
        spaceId={LEAD_ASK_KEY}
        channelLabel={name}
        placeholder={`Message ${name}…`}
        hint={askNote ?? undefined}
        prefill={prefill}
        agents={NO_AGENTS}
        disabled={!engineUp}
        mention={null}
        draft={jobText}
        onDraft={(_, text) => {
          setJobText(text)
          setLeadTypingLong(deckFolds(text))
        }}
        onDraftSend={() => undefined}
        takeFocus={takeFocus}
        focusRequest={leadFocus}
        replying={null}
        onCancelReply={() => undefined}
        onMentioned={() => undefined}
        onSend={async () => ({ ok: false, error: "gone" })}
        onNewAgent={() => undefined}
        onEndAgent={() => undefined}
        onRenameSpace={refuse}
        onCloseSpace={() => undefined}
        onRenameAgent={refuse}
        onStandup={async () => ({ ok: false, error: "not_found" })}
        kinds={kinds}
        onSendText={async (text) => {
          const result = await sendToLead(text, true)
          setAskNote(result.ok ? result.note : null)
          return result.ok ? null : (result.note ?? "Not sent. Try again.")
        }}
      />
    )
  }

  const openSettings = (section: string): void => {
    setSettingsTarget((target) => ({ section, n: (target?.n ?? 0) + 1 }))
    navigateTo({ view: "settings" })
  }
  const onProfileItem = (id: ProfileItemId): void => {
    if (id === "settings") navigateTo({ view: "settings" })
    else if (id === "usage") navigateTo({ view: "usage" })
    else if (id === "shortcuts") showHelp()
    else setManage({ kind: id === "reportBug" ? "bugReport" : id })
  }
  const profile = (
    <ProfileBar
      name={myName}
      connected={reachable && !signedOut && engineUp}
      open={profileOpen}
      onOpenChange={setProfileOpen}
      avatar={myAvatar}
      onProfile={() => openSettings("profile")}
      onItem={onProfileItem}
      phone={phone}
      buttonRef={profileButton}
      accounts={state?.accounts ?? NO_ACCOUNTS}
    />
  )

  // Every agent as a card: Lead's cards and the Lead tab's badge.
  const cards = boardCards({ agents, spaces, messages, acknowledged, now: Date.now() })
  const sections = homeSections({ decisions: leadDeskView?.decisions ?? [], asks: state?.permissions ?? NO_PERMISSIONS, agents, spaces })
  // Lead desk in Spaces: the same deck as the Lead tab, over the box; its asks are not listed again.
  const deskDeck =
    deckInSpace(openSpace?.leadDesk, leadDeskView !== undefined) ? (
      <DecisionDeck
        decisions={leadDeskView?.decisions ?? []}
        asks={deckAsks(sections.blocking)}
        {...(state?.spendCaps === undefined ? {} : { caps: state.spendCaps })}
        onCap={answerCap}
        folded={leadTypingLong}
        context={{ leadName: lead?.name ?? "Got6", engineUp, now: Date.now(), agents, messages, onChanged: () => void refresh(), onOpenConversation: openConversation, onOther: (title) => setDeskPrefill((current) => ({ text: otherPrefix(title), n: (current?.n ?? 0) + 1 })) }}
      />
    ) : null
  // On Lead itself no dot shows, in the app or on the favicon.
  const leadDot = leadDotShown(leadTabBadge(sections), tab === "lead")
  useTabBadge(leadDot !== null)
  const statuses = phone ? spaceStatuses(projectLines({ spaces, deskId: desk?.id ?? null, cards, asks: state?.permissions ?? NO_PERMISSIONS, decisions: leadDeskView?.decisions ?? NO_DECISIONS }), agents) : undefined
  // The space sidebar: beside a space on wider windows, in the Lead drawer on phones.
  const sidebar = (
    <Sidebar
      route={leadOpen || spacesShell ? route : current}
      spaces={spaceGroups.spaces}
      groups={spaceGroups.groups}
      groupActions={spaceGroups}
      unread={unread}
      openSpace={phone ? undefined : openSpace}
      {...agentsProps}
      statuses={statuses}
      navigate={navigateTo}
      onNewSpace={() => setManage({ kind: "space" })}
      onRenameSpace={renameSpaceFor}
      onCloseSpace={closeSpaceFor}
      onNewAgentIn={newAgentIn}
      leadDesk={leadDeskView ? { active: deskActive, open: openCount(leadDeskView), leadName: lead?.name ?? "", busy: leadStarting, error: leadError, onOpen: openDesk, pauseLabel: leadPauseLabel(leadDeskView, lead), paused: leadDeskView.paused, onTogglePause: () => void toggleLeadPause() } : undefined}
      activity={{ active: activityPage, unread: activityUnread, onOpen: () => navigateTo({ view: "activity" }) }}
    />
  )
  const tabs = (place: "top" | "bottom") => <ShellNav tab={tab} listOpen={mode === "narrow" ? listShown : null} onTab={onTab} place={place} leadBadge={leadDot} />
  // The agents' Activity list, on the Activity page with keyboard selection.
  const activityList = (heading: string, selectedId: string | null) => (
    <ActivityPane
      heading={heading}
      items={shownActivity}
      hasActivity={loadedActivity.length > 0}
      older={{ more: feedStart !== null, loading: messageHistory.loading(null), load: () => messageHistory.loadOlder(null) }}
      filter={activityFilter}
      unreadCount={activityUnread}
      onFilter={chooseActivityFilter}
      onMarkAllRead={markAllRead}
      spaces={spaces}
      agents={agents}
      lastSeen={lastSeen}
      selectedId={selectedId}
      openedId={null}
      reactError={reactFailure}
      onOpen={openItem}
      recentId={recentItemId}
      focusRequest={0}
      alerts={alerts.filter((alert) => alert.kind === "limit")}
    />
  )

  const openProgress = (spaceId: string): void => {
    if (phone) return navigateTo({ view: "space", id: spaceId, page: "progress" })
    saveChosenTab({ spaceId, tab: "progress" })
    navigateTo({ view: "space", id: spaceId })
  }

  return (
    <AppProviders openContextMenu={setContextMenu} markUnread={(spaceId, beforeMessageId) => void markUnread(spaceId, beforeMessageId)} myAvatar={myAvatar} presence={state?.presence ?? null}>
      <MentionsContext.Provider value={mentions}>
      <RefSpacesContext.Provider value={refSpaces}>
      <LeadNameContext.Provider value={lead?.name ?? null}>
      <LeadPauseContext.Provider value={leadPause}>
      <HandoverOffContext.Provider value={handoverOff}>
      <BackDotContext.Provider value={backDot(where, leadDot)}>
      <div className="app" data-layout={mode} data-tabless={bottomNavShown(where) ? undefined : "1"}>
        <Banner signedOut={signedOut} reachable={reachable} engineUp={engineUp} />
        <UpdateNotice update={state?.update} refresh={refresh} onWhatsNew={() => setManage({ kind: "whatsNew" })} />
        <SetupNote text={setupNote} onOpenSetup={() => setManage({ kind: "setup" })} />
        <TopBar
          spaces={spaces}
          agents={agents}
          focusRequest={searchFocus}
          onPick={pick}
          onOpenChange={setSearchOpen}
          accounts={state?.accounts ?? NO_ACCOUNTS}
          onOpenUsage={() => navigateTo({ view: "usage" })}
          start={tab === "spaces" && !spacesShell && mode !== "compact" ? <SpacesToggle expanded={mode === "wide" ? !spacesCollapsed : listShown} onToggle={toggleSpaces} /> : mode === "compact" && leadOpen ? <div ref={setRailSlot} className="topbar-rail" /> : null}
          nav={mode === "compact" ? null : topNavShown(where) ? tabs("top") : leadReturnShown(where, route.view === "none" ? { view: "lead" } : route) ? <LeadReturn onPress={() => onTab("lead")} /> : null}
          live={mode === "compact" ? <span ref={setLiveSlot} className="topbar-live" /> : null}
          end={
            <>
              {panelsShown(panels.view) && <PanelsButton view={panels.view} open={panelsOpen} onToggle={() => setPanelsOpen(!panelsOpen)} />}
              {devicesPill(state?.presence ?? null) !== null && (
                <span className="devices-pill small" title={`In use: ${state?.presence?.devices.join(", ") ?? ""}`}>
                  {devicesPill(state?.presence ?? null)}
                </span>
              )}
              <div className="topbar-profile">{profile}</div>
            </>
          }
        />
        {phone && <ProgressRing spaces={spaces} agents={agents} messages={messages} deskId={desk?.id ?? null} slot={liveSlot} onOpen={openProgress} onOpenSpaces={() => navigateTo({ view: "spaces" })} />}
        <div className={`shell${details || whatItDid ? " with-details" : ""}${listShown ? " list-open" : ""}${list === null || spacesShell ? " no-list" : ""}${panelsOpen ? " with-drawer" : ""}`}>
          <div className="list-column" ref={listColumn} onClick={onListClick} onKeyDown={onListKey}>
            {!phone && sidebar}
          </div>
          {listShown && <div className="list-backdrop" aria-hidden="true" onMouseDown={() => closeList(true)} />}
          {leadOpen ? (
            <LeadHome
              onOpenSettings={() => openSettings("profile")}
              view={leadDeskView}
              lead={lead}
              deskId={desk?.id ?? null}
              sections={sections}
              counts={homeCounts(sections, cards, leadDeskView, lead)}
              cards={cards}
              agents={agents}
              spaces={spaces}
              asks={state?.permissions ?? NO_PERMISSIONS}
              caps={state?.spendCaps}
              messages={messages}
              leadMessages={leadMessages}
              talkButton={<TalkButton talk={talk} />}
              typingLong={leadTypingLong}
              chatReady={lead !== undefined && desk !== undefined && !lead.gone}
              onSendLead={onSendLead}
              renderChat={(slot) => (lead && desk ? renderChat(lead, desk, leadFocus, slot) : null)}
              renderAsk={renderAsk}
              railSlot={mode === "compact" ? railSlot : undefined}
              showRings={ringsWanted}
              onRingsShown={ringsShown}
              sidebar={phone ? sidebar : undefined}
              liveSlot={mode === "compact" ? liveSlot : undefined}
              loaded={state !== null}
              engineUp={engineUp}
              now={Date.now()}
              text={jobText}
              onText={setJobText}
              onAsk={onAsk}
              starting={leadStarting}
              onStartLead={() => void onStartLead(true)}
              onOpenSpace={(spaceId) => navigateTo({ view: "space", id: spaceId })}
              onOpenSpaces={() => navigateTo({ view: "spaces" })}
              onOpenProgress={openProgress}
              onOpenConversation={openConversation}
              onChanged={() => void refresh()}
            />
          ) : route.view === "settings" ? (
            <SettingsPage target={settingsTarget} profile={{ name: myName, avatar: myAvatar, onSaveName, onChangeAvatar: () => setManage({ kind: "myAvatar" }), notifications: notifications.on, notificationsNote: notifications.note, onToggleNotifications: notifications.toggle, onOpenExtensions: () => setManage({ kind: "extensions" }) }} onOpenSpaces={() => pressSection("home")} onUpdateChecked={() => void refresh()} onBack={() => navigateTo({ view: "lead" })} kindFacts={state?.kindFacts ?? NO_KIND_FACTS} usage={state?.accounts ?? NO_ACCOUNTS} version={state?.update?.version ?? null} />
          ) : route.view === "usage" ? (
            <UsagePage accounts={state?.accounts ?? NO_ACCOUNTS} spaces={spaces} agents={agents} onBack={() => navigateTo({ view: "lead" })} />
          ) : spacesShell ? (
            <SpacesHome spaces={spaces} agents={agents} messages={messages} asks={state?.permissions ?? NO_PERMISSIONS} decisions={leadDeskView?.decisions ?? NO_DECISIONS} cards={cards} deskId={desk?.id ?? null} onOpenSpace={(spaceId) => navigateTo({ view: "space", id: spaceId })} />
          ) : activityPage ? (
            <ActivityView list={activityList("From agents", selected?.id ?? null)} leadName={lead?.name ?? "Got6"} onOpenAgent={openFromLead} onOpenSpace={(spaceId) => navigateTo({ view: "space", id: spaceId })} onOpenUsage={() => navigateTo({ view: "usage" })} onBack={phone ? () => navigateTo({ view: "spaces" }) : undefined} />
          ) : openSpace ? deskWrap(
            <Channel
              phone={phoneSpace}
              page={page}
              space={openSpace}
              members={members}
              messages={spaceMessages}
              older={{
                more: shownFrom !== null,
                loading: messageHistory.loading(openSpace.id),
                load: () => messageHistory.loadOlder(openSpace.id),
                until: (messageId) => messageHistory.loadUntil(openSpace.id, messageId),
              }}
              myName={myName}
              engineUp={engineUp}
              selectedId={current.view === "space" ? (selected?.id ?? null) : null}
              newId={newMarker?.spaceId === openSpace.id ? newMarker.id : null}
              mention={mention?.spaceId === openSpace.id ? mention.name : null}
              draft={drafts.draftOf(openSpace.id)}
              onDraft={(spaceId, text) => {
                saveDraft(spaceId, text)
                if (deskDeck) setLeadTypingLong(deckFolds(text))
              }}
              onDraftSend={onDraftSend}
              takeFocus={takeFocus}
              focusRequest={focusRequest}
              composerEpoch={drafts.composerEpoch}
              onMentioned={clearMention}
              onDetails={openDetails}
          onWhatItDid={openWhatItDid}
              reactions={reactionChips(reactions)}
              leadReactions={leadReactions}
              acknowledged={acknowledged}
              replying={replyOriginal ? { messageId: replyOriginal.id, text: replyStripText(replyOriginal, myName, agentsByPane) } : null}
              reactError={reactFailure}
              onReact={onReact}
              onReply={startReply}
              onCancelReply={cancelReply}
              onSend={onSend}
              onNewAgent={newAgent}
              onEndAgent={endAgent}
              renameDraft={drafts.renameDraftOf(openSpace.id)}
              onRenameDraft={saveRenameDraft}
              onRenameSpace={onRenameSpace}
              onCloseSpace={closeOpenSpace}
              renameAsk={renameAsk?.spaceId === openSpace.id ? renameAsk.n : 0}
              onRenameAsked={renameAsked}
              onAboutSaved={refresh}
              onAskLead={askLead}
              onRenameAgent={onRenameAgent}
              onStandup={onStandup}
              onSwitchSettings={onSwitchSettings}
              onStartFresh={onStartFresh}
                  kinds={kinds}
              agentSwitches={agentSwitches}
              onMention={(agent) => replyTo(agent.workspaceId, agent.name)}
              jump={jump?.spaceId === openSpace.id ? jump : null}
              onJumped={jumped}
              alerts={alerts.filter((alert) => alert.kind === "context" && alert.workspaceId === openSpace.id)}
              notes={(state?.notes ?? NO_NOTES).filter((note) => note.workspaceId === openSpace.id && (shownFrom === null || note.at >= shownFrom))}
              notice={agentNotice.textFor(openSpace.id)}
              permissions={(state?.permissions ?? NO_PERMISSIONS).filter((ask) => members.some((agent) => agent.paneId === ask.paneId))}
              decisions={leadDeskView?.decisions}
              onOpenCards={() => navigateTo({ view: "lead" })}
              aboveComposer={deskDeck}
              asksInDeck={deskDeck !== null}
              prefill={deskDeck ? deskPrefill : undefined}
            />,
          ) : (
            <main className="channel">
              {phone && loaded && (
                <header className="channel-head">
                  <BackButton label="Back to spaces" onClick={() => navigateTo({ view: "spaces" })} />
                </header>
              )}
              <p className="muted pad">{emptyMainText(state !== null, currentSpaceId)}</p>
            </main>
          )}
          {panelsOpen && panelsShown(panels.view) && (
            <PanelsDrawer view={panels.view} onClose={() => setPanelsOpen(false)} onReload={panels.reload} run={onExtensionAction} engineUp={engineUp} onOpenSpace={(spaceId) => navigateTo({ view: "space", id: spaceId })} onOpen={openFromLead} />
          )}
          {whatItDid && <WhatItDid key={whatItDid.id} message={whatItDid} agentName={nameNow(whatItDid)} onClose={closeWhatItDid} />}
          <TalkOverlay talk={talk} />
          {details && <Details message={details} workedMs={workedMs(details, messages)} agentName={nameNow(details)} tag={detailsTagText(kindLabel(kinds, details.agentType), details, agentsByPane.get(details.paneId))} myName={myName} onClose={closeDetails} controls={<AgentSettingsPanel key={details.id} agent={settingsAgentFor(details, agentsByPane.get(details.paneId))} engineUp={engineUp} switches={agentSwitches} />} />}
        </div>
        {mode === "compact" && bottomNavShown(where) && tabs("bottom")}
        {helpOpen && <ShortcutHelp onClose={closeHelp} />}
        <ManageDialogs
          manage={manage}
          spaces={spaces}
          agents={agents}
          messages={messages}
          permissions={state?.permissions ?? NO_PERMISSIONS}
          modelsFor={modelsOf}
          effortsFor={effortsOf}
          kinds={kinds}
          startKinds={startKinds}
          betaKinds={betaKinds}
          onBusy={setManageBusy}
          onStarted={(space, name) => {
            setManage(null)
            setMention({ spaceId: space.id, name, from: current })
            void refresh()
          }}
          onCreated={(workspaceId) => {
            void refresh().then(() => {
              setManage(null)
              setManageBusy(false)
              navigateTo({ view: "space", id: workspaceId })
            })
          }}
          onClosed={() => {
            setManage(null)
            navigateTo({ view: phone ? "spaces" : "lead" })
            void refresh()
          }}
          onEnded={() => {
            setManage(null)
            void refresh()
          }}
          onSwitchAsked={() => void refresh()}
          me={{ displayName: myName, avatar: myAvatar }}
          onAvatarSaved={() => void refresh()}
          onOpenLead={() => {
            setManage(null)
            setManageBusy(false)
            navigateTo({ view: "lead" })
            void refresh()
          }}
          onExtensionsChanged={() => setExtensionsVersion((version) => version + 1)}
          onUpdateChecked={() => void refresh()}
          onClose={closeManage}
        />
        <GroupDialogs
          dialog={spaceGroups.dialog}
          groups={spaceGroups.groups}
          busy={spaceGroups.busy}
          onBusy={spaceGroups.setBusy}
          onDone={() => {
            spaceGroups.close()
            void refresh()
          }}
          onClose={spaceGroups.close}
        />
        {contextMenu && <ContextMenu request={contextMenu} onClose={closeContextMenu} />}
      </div>
      </BackDotContext.Provider>
      </HandoverOffContext.Provider>
      </LeadPauseContext.Provider>
      </LeadNameContext.Provider>
      </RefSpacesContext.Provider>
      </MentionsContext.Provider>
    </AppProviders>
  )
}
