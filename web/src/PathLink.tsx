import { useEffect, useState, type ReactNode } from "react"
import { openLocalPath, vsCodeFound } from "./api.js"
import { useContextMenu } from "./ContextMenu.js"
import { HOST_ONLY_TIP, useOnHost } from "./onHost.js"
import { artifactKindOf, type ArtifactKind } from "./artifactKinds.js"
import { usePathPopover } from "./PathPopover.js"
import { useGalleryOpener } from "./MessageGallery.js"
import { ArtifactModal } from "./ArtifactModal.js"
import { pathIconShape, pathLabel } from "./pathLabel.js"
import { openPathErrorText, pathMenuItems, posixPathsOpen, type OpenApp, type OpenPathError } from "./localPaths.js"

const POSIX_OPEN = posixPathsOpen(navigator.userAgent)

// The short form of a path: an icon by type and the last name. The full path is the tooltip and the accessible name.
function PathChip({ path }: { path: string }) {
  const { name, icon } = pathLabel(path)
  return (
    <span className="path-chip">
      <svg className="path-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d={pathIconShape(icon)} />
      </svg>
      <span className="path-name">{name}</span>
    </span>
  )
}

const HINT = "Show in file manager (right-click for more)"

// On a phone: the path opens in the viewer for what it names.
function ViewLink({ path, kind, children }: { path: string; kind: ArtifactKind; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const press = usePathPopover(path)
  const gallery = useGalleryOpener()
  return (
    <>
      <button type="button" className="text-link path-link" title={path} aria-label={path} onClick={() => ((kind === "image" || kind === "video") && gallery(path) ? undefined : setOpen(true))} onContextMenu={press.onContextMenu}>
        {children}
      </button>
      {press.popover}
      {open && <ArtifactModal path={path} kind={kind} onClose={() => setOpen(false)} />}
    </>
  )
}

// On a phone, a path it can't open: long-press still shows the full path.
function PlainPath({ path, children }: { path: string; children: ReactNode }) {
  const press = usePathPopover(path)
  return (
    <>
      <span title={`${path}\n${HOST_ONLY_TIP}`} aria-label={path} onContextMenu={press.onContextMenu}>
        {children}
      </span>
      {press.popover}
    </>
  )
}

// A local path the server shows in the file manager or opens in VS Code; it never runs a file.
// children is a Markdown link's label, shown instead of the path, which stays in the tooltip.
export function PathLink({ path, posix, children }: { path: string; posix: boolean; code?: boolean; children?: ReactNode }) {
  const [error, setError] = useState<OpenPathError | null>(null)
  const [codeFound, setCodeFound] = useState(false)
  const onHost = useOnHost()
  const usable = !posix || POSIX_OPEN
  const kind = artifactKindOf(path)
  useEffect(() => {
    if (!usable) return
    let live = true
    void vsCodeFound().then((found) => {
      if (live) setCodeFound(found)
    })
    return () => {
      live = false
    }
  }, [usable])
  const open = async (app: OpenApp): Promise<void> => {
    setError(null)
    const result = await openLocalPath(path, app)
    if (!result.ok) setError(result.error)
  }
  const menu = useContextMenu(() => ({ label: "Path menu", items: pathMenuItems(codeFound, (app) => void open(app)) }))
  const labelled = children !== undefined && children !== null && children !== false
  const text = labelled ? children : <PathChip path={path} />
  if (!usable) return <span title={path}>{text}</span>
  // Opening in the file manager is for the PC. A phone opens what it can view itself: a page, a note, a picture, a video, a folder.
  if (!onHost) return kind === null ? <PlainPath path={path}>{text}</PlainPath> : <ViewLink path={path} kind={kind}>{text}</ViewLink>
  return (
    <>
      <button
        type="button"
        className="text-link path-link"
        title={`${path}\n${HINT}`}
        aria-label={path}
        onClick={() => void open("files")}
        onContextMenu={menu.onContextMenu}
        onKeyDown={menu.onKeyDown}
      >
        {text}
      </button>
      {error !== null && (
        <span className="path-error" role="status">
          {" "}
          {openPathErrorText(error)}
        </span>
      )}
    </>
  )
}
