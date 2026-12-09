import type { SwitchPreset } from "./agentControls.js"
import type { AvatarChoice } from "../../src/shared/avatars.js"
import type { Agent, Message, ModelOption, PendingPermission, Space } from "../../src/shared/types.js"
import { avatarErrorText, setAgentAvatar, setMyAvatar } from "./avatarApi.js"
import { AvatarPickerDialog } from "./AvatarPickerDialog.js"
import { ChangesPanel } from "./ChangesPanel.js"
import { PrCardDialog } from "./PrCardDialog.js"
import { CloseSpaceDialog } from "./CloseSpaceDialog.js"
import { EndAgentDialog } from "./EndAgentDialog.js"
import { NewAgentDialog } from "./NewAgentDialog.js"
import { NewSpaceDialog } from "./NewSpaceDialog.js"
import { SetupDialog } from "./SetupDialog.js"
import { SwitchModelDialog } from "./SwitchModelDialog.js"
import { InviteDialog } from "./InviteDialog.js"
import { PeopleDialog } from "./PeopleDialog.js"
import { GuideDialog } from "./GuideDialog.js"
import { WhatsNewDialog } from "./WhatsNewDialog.js"
import { BugReportDialog } from "./BugReportDialog.js"
import { ScreenDialog } from "./ScreenDialog.js"
import { NotebookDialog } from "./NotebookDialog.js"
import { ExtensionsDialog } from "./ExtensionsDialog.js"

export type Manage = { kind: "new"; space: Space; name: string } | { kind: "end"; agent: Agent } | { kind: "space" } | { kind: "close"; space: Space } | { kind: "model"; agent: Agent; preset?: SwitchPreset } | { kind: "avatar"; agent: Agent } | { kind: "myAvatar" } | { kind: "setup"; auto?: boolean } | { kind: "changes"; agent: Agent } | { kind: "gate"; agent: Agent } | { kind: "screen"; paneId: string; agentName: string; messageId: string | null } | { kind: "notebook"; paneId: string; agentName: string } | { kind: "people" } | { kind: "invite"; space: Space } | { kind: "guide" } | { kind: "whatsNew" } | { kind: "bugReport" } | { kind: "extensions" }

interface ManageDialogsProps {
  manage: Manage | null
  spaces: Space[]
  agents: Agent[]
  messages: Message[]
  // Tool calls waiting for the owner's answer, for the screen's status line.
  permissions: readonly PendingPermission[]
  modelsFor: (agentType: string) => readonly ModelOption[]
  effortsFor: (agentType: string) => readonly ModelOption[]
  // Kind labels, the kinds a new agent can start as, and those still in beta.
  kinds: Readonly<Record<string, string>>
  startKinds: readonly string[]
  betaKinds: readonly string[]
  onBusy: (busy: boolean) => void
  onStarted: (space: Space, name: string) => void
  onCreated: (workspaceId: string) => void
  onClosed: () => void
  onEnded: () => void
  onSwitchAsked: () => void
  me: { displayName: string; avatar: AvatarChoice | null }
  onAvatarSaved: () => void
  onOpenLead: () => void
  onExtensionsChanged: () => void
  onUpdateChecked: () => void
  onClose: () => void
}

export function ManageDialogs({ manage, spaces, agents, messages, permissions, modelsFor, effortsFor, kinds, startKinds, betaKinds, onBusy, onStarted, onCreated, onClosed, onEnded, onSwitchAsked, me, onAvatarSaved, onOpenLead, onExtensionsChanged, onUpdateChecked, onClose }: ManageDialogsProps) {
  switch (manage?.kind) {
    case undefined:
      return null
    case "new":
      return (
        <NewAgentDialog
          space={manage.space}
          initialName={manage.name}
          members={agents.filter((agent) => agent.workspaceId === manage.space.id)}
          messages={messages}
          modelsFor={modelsFor}
          effortsFor={effortsFor}
          kinds={kinds}
          startKinds={startKinds}
          betaKinds={betaKinds}
          onBusy={onBusy}
          onStarted={(name) => onStarted(manage.space, name)}
          onClose={onClose}
        />
      )
    case "space":
      return <NewSpaceDialog spaces={spaces} onBusy={onBusy} onCreated={onCreated} onClose={onClose} />
    case "close":
      return (
        <CloseSpaceDialog
          space={spaces.find((space) => space.id === manage.space.id) ?? manage.space}
          members={agents.filter((agent) => agent.workspaceId === manage.space.id)}
          onBusy={onBusy}
          onClosed={onClosed}
          onClose={onClose}
        />
      )
    case "end":
      return (
        <EndAgentDialog
          agent={manage.agent}
          live={agents.find((agent) => agent.paneId === manage.agent.paneId)}
          onBusy={onBusy}
          onEnded={onEnded}
          onClose={onClose}
        />
      )
    case "model":
      return (
        <SwitchModelDialog
          agent={manage.agent}
          options={modelsFor(manage.agent.agentType)}
          efforts={effortsFor(manage.agent.agentType)}
          preset={manage.preset}
          onBusy={onBusy}
          onAsked={onSwitchAsked}
          onClose={onClose}
        />
      )
    case "avatar": {
      // As it was when opened: the name the server checks.
      const { agent } = manage
      const current = agents.find((candidate) => candidate.paneId === agent.paneId)?.avatar ?? agent.avatar
      return (
        <AvatarPickerDialog
          name={agent.name}
          me={false}
          current={current}
          onPick={async (choice) => {
            const result = await setAgentAvatar(agent.paneId, choice, agent.name)
            if (!result.ok) return avatarErrorText(agent.name, result.error)
            onAvatarSaved()
            return null
          }}
          onClose={onClose}
        />
      )
    }
    case "myAvatar":
      return (
        <AvatarPickerDialog
          name={me.displayName}
          me
          current={me.avatar}
          onPick={async (choice) => {
            const result = await setMyAvatar(choice)
            if (!result.ok) return avatarErrorText(me.displayName, result.error)
            onAvatarSaved()
            return null
          }}
          onClose={onClose}
        />
      )
    case "setup":
      return <SetupDialog me={me} onChanged={onAvatarSaved} onOpenLead={onOpenLead} onClose={onClose} auto={manage.auto === true} />
    case "changes":
      return <ChangesPanel agent={manage.agent} onClose={onClose} />
    case "gate":
      return <PrCardDialog agent={manage.agent} onClose={onClose} />
    case "screen": {
      const { paneId } = manage
      return <ScreenDialog key={`${paneId}:${manage.messageId ?? ""}`} paneId={paneId} agentName={manage.agentName} agent={agents.find((agent) => agent.paneId === paneId)} waiting={permissions.some((ask) => ask.paneId === paneId)} messageId={manage.messageId} onClose={onClose} />
    }
    case "notebook":
      return <NotebookDialog key={manage.paneId} paneId={manage.paneId} agentName={manage.agentName} onClose={onClose} />
    case "whatsNew":
      return <WhatsNewDialog onChecked={onUpdateChecked} onClose={onClose} />
    case "bugReport":
      return <BugReportDialog onClose={onClose} />
    case "guide":
      return <GuideDialog onClose={onClose} />
    case "people":
      return <PeopleDialog spaces={spaces} onChanged={onAvatarSaved} onClose={onClose} />
    case "extensions":
      return <ExtensionsDialog onChanged={onExtensionsChanged} onClose={onClose} />
    case "invite":
      return (
        <InviteDialog
          space={manage.space}
          members={agents.filter((agent) => agent.workspaceId === manage.space.id)}
          messages={messages}
          onBusy={onBusy}
          onInvited={(name) => onStarted(manage.space, name)}
          onClose={onClose}
        />
      )
    default:
      manage satisfies never
      return null
  }
}
