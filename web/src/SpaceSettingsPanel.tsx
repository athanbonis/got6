import { useCallback, useId, useState } from "react"
import type { Space } from "../../src/shared/types.js"
import { spaceSettingsLayout, type SettingId, type SettingsGroup } from "./spaceSettings.js"
import { AdvancedSettings } from "./AdvancedSettings.js"
import { AdvancedChangesContext, withChange } from "./advancedChanges.js"
import { advancedNote } from "./settingsSections.js"
import { LeadMessagesSection } from "./LeadMessagesSection.js"
import { RepoTrustSection } from "./RepoTrustSection.js"
import { LeadPauseSection } from "./LeadPauseSection.js"
import { AutoHandoverSection } from "./AutoHandoverSection.js"
import { ProjectPresetSection } from "./ProjectPresetSection.js"
import { WorkflowPackSection } from "./WorkflowPackSection.js"
import { SpendCapSection } from "./SpendCapSection.js"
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
    case "preset":
      return <ProjectPresetSection spaceId={spaceId} disabled={disabled} />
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
    case "spendCap":
      return <SpendCapSection spaceId={spaceId} disabled={disabled} />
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
  const { first, advanced } = spaceSettingsLayout(props.space)
  const [changed, setChanged] = useState<readonly string[]>([])
  const report = useCallback((id: string, on: boolean) => setChanged((was) => withChange(was, id, on)), [])
  return (
    <div className="space-panel">
      <div className="space-settings-group">
        {first.map((setting) => (
          <Setting key={setting} id={setting} {...props} />
        ))}
      </div>
      <AdvancedChangesContext.Provider value={report}>
        <AdvancedSettings what={advanced.map((group) => group.title.toLowerCase()).join(", ")} note={advancedNote(changed.length)}>
          {advanced.map((group) => (
            <Group key={group.title} group={group} {...props} />
          ))}
        </AdvancedSettings>
      </AdvancedChangesContext.Provider>
    </div>
  )
}
