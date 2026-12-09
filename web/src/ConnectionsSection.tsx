import { useCallback, useEffect, useState } from "react"
import { CONNECTION_SOURCES, CELL_LABELS, SOURCE_LABELS, CONNECTIONS_NOTE, type Matrix } from "../../src/shared/connections.js"
import { fetchConnections } from "./connectionsApi.js"

// Settings > Agents & providers > Connections: what each agent can reach. Checked on open and on "Check again" only.
export function ConnectionsSection() {
  const [matrix, setMatrix] = useState<Matrix | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  const check = useCallback(async (): Promise<void> => {
    setBusy(true)
    const found = await fetchConnections()
    setBusy(false)
    if (found === null) setFailed(true)
    else {
      setMatrix(found)
      setFailed(false)
    }
  }, [])

  useEffect(() => {
    void check()
  }, [check])

  return (
    <>
      <h3 className="grp-sub" id="settings-row-connectionsGroup">
        Connections
      </h3>
      <div className="card connections">
        <p className="muted small">{CONNECTIONS_NOTE}</p>
        {matrix === null ? (
          failed ? <p className="inline-error small">Could not check connections.</p> : <p className="muted">Checking…</p>
        ) : (
          <div className="connections-scroll">
            <table className="connections-table">
              <thead>
                <tr>
                  <th>Agent</th>
                  {CONNECTION_SOURCES.map((source) => (
                    <th key={source}>{SOURCE_LABELS[source]}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrix.map((row) => (
                  <tr key={row.id}>
                    <th>{row.label}</th>
                    {CONNECTION_SOURCES.map((source) => {
                      const cell = row.cells[source]
                      return (
                        <td key={source} data-label={SOURCE_LABELS[source]}>
                          <span className="conn-src">{SOURCE_LABELS[source]}</span>
                          <span className={`conn-pill ${cell.state}`}>{CELL_LABELS[cell.state]}</span>
                          {cell.state !== "available" && (
                            <details className="small">
                              <summary>How to enable</summary>
                              <p className="muted">{cell.hint}</p>
                            </details>
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="conn-check">
          <button type="button" disabled={busy} onClick={() => void check()}>
            {busy ? "Checking…" : "Check again"}
          </button>
        </p>
      </div>
    </>
  )
}
