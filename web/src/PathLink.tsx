import { useEffect, useState, type ReactNode } from "react"
import { openLocalPath, vsCodeFound } from "./api.js"
import { useContextMenu } from "./ContextMenu.js"
import { HOST_ONLY_TIP, useOnHost } from "./onHost.js"
import { artifactKindOf, type ArtifactKind } from "./artifactKinds.js"
import { ArtifactModal } from "./ArtifactModal.js"
import { openPathErrorText, pathMenuItems, posixPathsOpen, type OpenApp, type OpenPathError } from "./localPaths.js"

const POSIX_OPEN = posixPathsOpen(navigator.userAgent)

const HINT = "Show in file manager (right-click for more)"

// On a phone: the path opens in the viewer for what it names.
function ViewLink({ path, kind, children }: { path: string; kind: ArtifactKind; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="text-link path-link" title={path} onClick={() => setOpen(true)}>
        {children}
      </button>
      {open && <ArtifactModal path={path} kind={kind} onClose={() => setOpen(false)} />}
    </>
  )
}

// A local path the server shows in the file manager or opens in VS Code; it never runs a file.
// children is a Markdown link's label, shown instead of the path, which stays in the tooltip.
export function PathLink({ path, posix, code = false, children }: { path: string; posix: boolean; code?: boolean; children?: ReactNode }) {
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
  const text = labelled ? children : code ? <code className="rt-code">{path}</code> : path
  if (!usable) return labelled ? <span title={path}>{text}</span> : text
  // Opening in the file manager is for the PC. A phone opens what it can view itself: a page, a note, a picture, a video, a folder.
  if (!onHost) return kind === null ? <span title={`${path}\n${HOST_ONLY_TIP}`}>{text}</span> : <ViewLink path={path} kind={kind}>{text}</ViewLink>
  return (
    <>
      <button
        type="button"
        className="text-link path-link"
        title={labelled ? `${path}\n${HINT}` : HINT}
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
