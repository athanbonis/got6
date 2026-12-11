import type { SpaceAbout } from "../../shared/spaceAbout.js"
import { isLocalPagePath } from "../../shared/spaceAbout.js"
import { checkPreviewPath } from "./htmlPreview.js"
import type { PathKind } from "../shell/openPath.js"

// The index of the first new local page link that fails the preview rules, or null when all pass.
// Links already stored are kept as they are (a moved file must not block other edits); opening one checks it again.
export async function badLocalLink(about: SpaceAbout, stored: readonly { url: string }[], roots: readonly string[], kind?: PathKind): Promise<number | null> {
  const known = new Set(stored.map((link) => link.url))
  for (const [index, link] of about.links.entries()) {
    if (!isLocalPagePath(link.url) || known.has(link.url)) continue
    if (!(await checkPreviewPath(link.url, roots, kind)).ok) return index
  }
  return null
}
