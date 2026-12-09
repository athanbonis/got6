import { HtmlPreviewChip } from "./HtmlPreviewChip.js"
import { useHtmlPreview } from "./useHtmlPreview.js"
import { pageName } from "./htmlPreview.js"

// A local design page in a space's links: opens in the preview modal; a page that no longer passes says so.
export function LocalPageLink({ path, label }: { path: string; label: string }) {
  const state = useHtmlPreview(path)
  if (state.kind !== "hidden") return <HtmlPreviewChip link={{ path, query: "", hash: "" }} label={label} />
  return (
    <span className="link-row-name muted" title={path}>
      {label === "" ? pageName(path) : label} · Not found
    </span>
  )
}
