import { useCallback, useEffect, useState } from "react"
import type { AgentChanges, ChangedFile, FileDiff } from "../../src/shared/changes.js"
import type { Agent } from "../../src/shared/types.js"
import { fetchChanges, fetchFileDiff } from "./changesApi.js"
import { changesErrorText, countsText, diffRows, pairRows, statusMark, type DiffRow } from "./changesView.js"
import { Dialog } from "./Dialog.js"
import { formatTime } from "./format.js"
import "./changes.css"

type DiffState = { kind: "loading" } | { kind: "error"; text: string } | { kind: "shown"; diff: FileDiff }

function lineNo(value: number | null): string {
  return value === null ? "" : String(value)
}

function UnifiedDiff({ rows }: { rows: DiffRow[] }) {
  return (
    <table className="diff-table">
      <tbody>
        {rows.map((row, index) => (
          <tr key={index} className={`diff-${row.kind}`}>
            <td className="diff-no">{lineNo(row.old)}</td>
            <td className="diff-no">{lineNo(row.new)}</td>
            <td className="diff-text">
              {row.kind === "add" ? "+" : row.kind === "del" ? "-" : row.kind === "context" ? " " : ""}
              {row.text}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function SplitDiff({ rows }: { rows: DiffRow[] }) {
  const side = (row: DiffRow | null, which: "old" | "new") => (
    <>
      <td className="diff-no">{row === null ? "" : lineNo(row[which])}</td>
      <td className={`diff-text${row === null ? " diff-empty" : ` diff-${row.kind}`}`}>{row?.text ?? ""}</td>
    </>
  )
  return (
    <table className="diff-table split">
      <tbody>
        {pairRows(rows).map((pair, index) =>
          pair.wide ? (
            <tr key={index} className={`diff-${pair.left?.kind ?? "meta"}`}>
              <td className="diff-text" colSpan={4}>
                {pair.left?.text}
              </td>
            </tr>
          ) : (
            <tr key={index}>
              {side(pair.left, "old")}
              {side(pair.right, "new")}
            </tr>
          ),
        )}
      </tbody>
    </table>
  )
}

function DiffBody({ state, split }: { state: DiffState; split: boolean }) {
  if (state.kind === "loading") return <p className="muted small">Loading…</p>
  if (state.kind === "error") return <p className="inline-error small" role="alert">{state.text}</p>
  const { diff } = state
  if (diff.binary) return <p className="muted small">Binary file, not shown.</p>
  const rows = diffRows(diff.text)
  if (rows.length === 0) return <p className="muted small">No line changes.</p>
  return (
    <>
      {split ? <SplitDiff rows={rows} /> : <UnifiedDiff rows={rows} />}
      {diff.cut && <p className="muted small">Cut at 1 MB; the rest is not shown.</p>}
    </>
  )
}

function FileRow({ file, chosen, onChoose }: { file: ChangedFile; chosen: boolean; onChoose: () => void }) {
  const counts = countsText(file)
  return (
    <li>
      <button type="button" className={`changes-file${chosen ? " current" : ""}`} aria-pressed={chosen} onClick={onChoose} title={file.oldPath === null ? file.path : `${file.oldPath} → ${file.path}`}>
        <span className={`changes-mark ${file.status}`} aria-label={file.status}>
          {statusMark(file.status)}
        </span>
        <span className="changes-path truncate">{file.path}</span>
        {counts !== "" && <span className="changes-counts small">{counts}</span>}
      </button>
    </li>
  )
}

// Read-only: what the agent changed on its branch, against the default branch.
export function ChangesPanel({ agent, onClose }: { agent: Agent; onClose: () => void }) {
  const [changes, setChanges] = useState<AgentChanges | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [chosen, setChosen] = useState<string | null>(null)
  const [diff, setDiff] = useState<DiffState>({ kind: "loading" })
  const [split, setSplit] = useState(false)
  const [epoch, setEpoch] = useState(0)
  const { paneId } = agent

  const refresh = useCallback(() => setEpoch((count) => count + 1), [])

  useEffect(() => {
    let live = true
    setLoading(true)
    void fetchChanges(paneId).then((result) => {
      if (!live) return
      setLoading(false)
      if (!result.ok) {
        setError(changesErrorText(result.error))
        return
      }
      setError(null)
      setChanges(result.value)
      setChosen((current) => (current !== null && result.value.files.some((file) => file.path === current) ? current : (result.value.files[0]?.path ?? null)))
    })
    return () => {
      live = false
    }
  }, [paneId, epoch])

  useEffect(() => {
    if (chosen === null) return
    let live = true
    setDiff({ kind: "loading" })
    void fetchFileDiff(paneId, chosen).then((result) => {
      if (live) setDiff(result.ok ? { kind: "shown", diff: result.value } : { kind: "error", text: changesErrorText(result.error) })
    })
    return () => {
      live = false
    }
  }, [paneId, chosen, epoch])

  const files = changes?.files ?? []
  const commits = changes?.commits ?? []
  return (
    <Dialog label={`Changes by ${agent.name}`} size="large" onClose={onClose}>
      <header className="dialog-head">
        <h2 className="truncate">Changes · {agent.name}</h2>
        <div className="changes-actions">
          <button type="button" className="btn" onClick={refresh} disabled={loading}>
            {loading ? "Refreshing…" : "Refresh"}
          </button>
          <button type="button" className="btn" onClick={onClose} autoFocus>
            Close
          </button>
        </div>
      </header>
      {changes !== null && (
        <p className="muted small changes-base">
          {changes.branch ?? "Detached HEAD"} since {changes.base.ref ?? "the previous commit"} ({changes.base.sha.slice(0, 7)})
          {changes.truncated && " · list cut, too many changes"}
        </p>
      )}
      {error !== null && (
        <p className="inline-error small" role="alert">
          {error}
        </p>
      )}
      {changes === null && error === null && <p className="muted small">Loading…</p>}
      {changes !== null && commits.length > 0 && (
        <details className="changes-commits" open={commits.length <= 5}>
          <summary className="small">Commits · {commits.length}</summary>
          <ul>
            {commits.map((commit) => (
              <li key={commit.sha} className="small">
                <code>{commit.sha}</code> <span className="truncate">{commit.subject}</span> <span className="muted">{formatTime(new Date(commit.at).toISOString())}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {changes !== null && files.length === 0 && <p className="muted">{commits.length === 0 ? "No changes yet." : "No file changes."}</p>}
      {files.length > 0 && (
        <div className="changes-body">
          <ul className="changes-files" aria-label="Changed files">
            {files.map((file) => (
              <FileRow key={file.path} file={file} chosen={file.path === chosen} onChoose={() => setChosen(file.path)} />
            ))}
          </ul>
          <section className="changes-diff" aria-label={chosen === null ? "Diff" : `Diff of ${chosen}`}>
            <div className="changes-diff-head">
              <span className="truncate small">{chosen}</span>
              <button type="button" className="btn" aria-pressed={split} onClick={() => setSplit((on) => !on)}>
                {split ? "Unified" : "Side by side"}
              </button>
            </div>
            <div className="changes-diff-scroll">
              <DiffBody state={diff} split={split} />
            </div>
          </section>
        </div>
      )}
    </Dialog>
  )
}
