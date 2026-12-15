import { useId } from "react"
import type { Space } from "../../src/shared/types.js"
import { settingsGroups, type SettingId, type SettingsGroup } from "./spaceSettings.js"
import { LeadMessagesSection } from "./LeadMessagesSection.js"
import { RepoTrustSection } from "./RepoTrustSection.js"
import { LeadPauseSection } from "./LeadPauseSection.js"
import { AutoHandoverSection } from "./AutoHandoverSection.js"
import { WorkflowPackSection } from "./WorkflowPackSection.js"
import { SpendLimitSection } from "./SpendLimitSection.js"
import { PermissionModeSection } from "./PermissionModeSection.js"
import { SpaceAccountSection } from "./SpaceAccountSection.js"
import { SpaceProviderSection } from "./SpaceProviderSection.js"
import { ExtraReposSection } from "./ExtraReposSection.js"
import { AttachedReposSection } from "./AttachedReposSection.js"
import { StartInMainSection } from "./StartInMainSection.js"
import { WorktreeSetupSection } from "./WorktreeSetupSection.js"
import { SpaceLimitsSection } from "./SpaceLimitsSection.js"

interface SpaceSettingsPanelProps {
  space: Space
  disabled: boolean
  onSaved: () => Promise<void>
}

function Setting({ id, space, disabled, onSaved }: SpaceSettingsPanelProps & { id: SettingId }) {
  const spaceId = space.id
  switch (id) {
    case "account":
      return <SpaceAccountSection spaceId={spaceId} disabled={disabled} />
    case "provider":
      return <SpaceProviderSection spaceId={spaceId} disabled={disabled} />
    case "permissions":
      return <PermissionModeSection spaceId={spaceId} disabled={disabled} />
    case "startInMain":
      return <StartInMainSection spaceId={spaceId} disabled={disabled} />
    case "autoHandover":
      return <AutoHandoverSection spaceId={spaceId} disabled={disabled} onSaved={onSaved} />
    case "workflowPack":
      return <WorkflowPackSection spaceId={spaceId} disabled={disabled} />
    case "worktreeSetup":
      return <WorktreeSetupSection spaceId={spaceId} disabled={disabled} />
    case "extraRepos":
      return <ExtraReposSection spaceId={spaceId} disabled={disabled} />
    case "attachedRepos":
      return <AttachedReposSection spaceId={spaceId} disabled={disabled} onChanged={onSaved} />
    case "repoTrust":
      return <RepoTrustSection spaceId={spaceId} disabled={disabled} />
    case "spendLimit":
      return <SpendLimitSection spaceId={spaceId} disabled={disabled} />
    case "spaceLimits":
      return <SpaceLimitsSection spaceId={spaceId} limitedBy={space.limitedBy} disabled={disabled} onSaved={onSaved} />
    case "leadMessages":
      return <LeadMessagesSection spaceId={spaceId} disabled={disabled} />
    case "leadPause":
      return <LeadPauseSection disabled={disabled} />
  }
}

function Group({ group, ...props }: SpaceSettingsPanelProps & { group: SettingsGroup }) {
  const id = useId()
  return (
    <section className="space-settings-group" aria-labelledby={id}>
      <h2 id={id} className="space-settings-heading">
        {group.title}
      </h2>
      {group.settings.map((setting) => (
        <Setting key={setting} id={setting} {...props} />
      ))}
    </section>
  )
}

export function SpaceSettingsPanel(props: SpaceSettingsPanelProps) {
  return (
    <div className="space-panel">
      {settingsGroups(props.space).map((group) => (
        <Group key={group.title} group={group} {...props} />
      ))}
    </div>
  )
}
