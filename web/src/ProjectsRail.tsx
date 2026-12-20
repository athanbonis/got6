import { useState, useSyncExternalStore, type CSSProperties } from "react"
import { LeadIcon } from "./LeadIcon.js"
import type { ProjectLine } from "./leadChat.js"
import { readRailFolded, WIDE_QUERY, writeRailFolded } from "./railState.js"
import "./projectsRail.css"

function storage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function subscribeWide(changed: () => void): () => void {
  const list = window.matchMedia(WIDE_QUERY)
  list.addEventListener("change", changed)
  return () => list.removeEventListener("change", changed)
}

export function useWide(): boolean {
  return useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE_QUERY).matches, () => false)
}

function ProjectTile({ line, folded }: { line: ProjectLine; folded: boolean }) {
  return (
    <span className="lead-em" aria-hidden="true">
      {line.emoji !== "" ? line.emoji : (
        <span className="lead-tile" style={{ "--h": line.hue } as CSSProperties}>
          {line.mono}
        </span>
      )}
      {folded && <span className={`lead-st lead-badge ${line.tone}`} />}
    </span>
  )
}

export function ProjectsRail({ lines, onOpenSpace, onAdd }: { lines: readonly ProjectLine[]; onOpenSpace: (workspaceId: string) => void; onAdd: () => void }) {
  const [folded, setFolded] = useState(() => readRailFolded(storage()))
  const fold = (next: boolean): void => {
    setFolded(next)
    writeRailFolded(storage(), next)
  }
  return (
    <aside className={`lead-rail${folded ? " folded" : ""}`} aria-label="Projects">
      <div className="lead-rail-h">
        {!folded && <span>Projects</span>}
        <button type="button" className="icon-btn lead-rail-fold" aria-expanded={!folded} aria-label={folded ? "Show projects" : "Fold projects"} title={folded ? "Show projects" : "Fold projects"} onClick={() => fold(!folded)}>
          <LeadIcon name="collapse" />
        </button>
      </div>
      <ul className="lead-rail-list">
        {lines.map((line) => {
          const label = `${line.name}: ${line.state}`
          return (
            <li key={line.id}>
              <button type="button" className="lead-pj" aria-label={label} title={folded ? label : undefined} onClick={() => onOpenSpace(line.id)}>
                <ProjectTile line={line} folded={folded} />
                {!folded && (
                  <>
                    <b className="lead-pj-nm">{line.name}</b>
                    <span className={`lead-pj-n${line.tone === "needs" ? " needs" : ""}${line.tone === "idle" ? " quiet" : ""}`}>{line.state}</span>
                    <span className={`lead-st ${line.tone}`} aria-hidden="true" />
                  </>
                )}
              </button>
            </li>
          )
        })}
      </ul>
      <button type="button" className="lead-pj-add" title="Ask Got6 to add a project" aria-label="Add a project" onClick={onAdd}>
        <span aria-hidden="true">+</span>
        {!folded && <span>Add a project</span>}
      </button>
    </aside>
  )
}
