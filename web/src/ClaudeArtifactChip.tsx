import { artifactChipLine, type ArtifactLink } from "../../src/shared/artifactLinks.js"
import "./htmlPreview.css"

// A claude.ai artifact the reply's turn created or updated: opens its page on claude.ai in a new tab.
export function ClaudeArtifactChip({ link }: { link: ArtifactLink }) {
  return (
    <a className="preview-chip claude-artifact-chip" href={link.url} target="_blank" rel="noopener noreferrer" title={link.url}>
      <span className="preview-chip-icon">
        <svg className="preview-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M14 4h6v6M20 4l-9 9" />
          <path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" />
        </svg>
      </span>
      <span className="preview-chip-text">
        <b>{link.title === "" ? "Untitled artifact" : link.title}</b>
        <small>{artifactChipLine(link)}</small>
      </span>
    </a>
  )
}
