import { checkCustomTheme, MAX_CUSTOM_THEMES, MAX_DRAFTS } from "../../shared/customThemes.js"
import type { CustomThemes } from "./customThemes.js"

// make_theme: the lead proposes tokens; they pass the same checks as the owner's own and are kept as a draft only.
// Nothing here can apply a theme: the owner previews and applies it under Settings > Appearance.
export async function draftTheme(store: CustomThemes, input: unknown): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const checked = checkCustomTheme(input)
  if (!checked.ok) return { ok: false, error: checked.error }
  const added = await store.add({ name: checked.name, tokens: checked.tokens }, { draft: true })
  if (!added.ok) return { ok: false, error: added.error === "full" ? `The owner has ${MAX_CUSTOM_THEMES} themes already. Don't retry; tell them.` : `There are ${MAX_DRAFTS} drafts waiting. Don't retry until the owner can keep or delete some.` }
  return { ok: true, text: `Saved "${added.theme.name}" as a draft. It is not applied: the owner previews and applies it under Settings > Appearance. Tell them where to find it.` }
}
