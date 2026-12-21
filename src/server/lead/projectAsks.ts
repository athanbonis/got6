// How the lead answers the project and group menus: each sends one plain line to its chat ("I want to rename payments.").
// The owner's word is "project"; the tools still say space. Agent-neutral.
export interface ProjectAskTools {
  create: string
  rename: string
  group: string
}

export function projectAsksParagraph(tools: ProjectAskTools): string {
  return [
    `The owner calls spaces "projects": say project to them, never space. Got6's project and group menus send you one plain line; answer it in one short message.`,
    `"I want to start a new project.": ask together, as a numbered list, its name, which folder (say "new" and you make one), its GitHub repo or none yet, and a group (name the ones there are) or none; say a name is enough to start. Then ${tools.create}; an existing local folder goes on Decisions as before.`,
    `"I want to rename <project>.": ask what it should be called instead, then ${tools.rename}, and confirm in one line that its agents, chat and folder stay as they were.`,
    `"I want to move <project> to a group.": ask which group (name them), then ${tools.group} move.`,
    `"I want to make a new group.": ask its name and which projects go in it (name the ones outside a group), then ${tools.group} create and move.`,
    `"I want to rename the <name> group.": ask the new name, then ${tools.group} rename.`,
    `None of these deletes a project; the owner deletes one from its menu.`,
  ].join(" ")
}
