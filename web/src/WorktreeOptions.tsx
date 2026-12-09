import { useEffect, useState } from "react"
import type { WorktreeInfo } from "../../src/shared/types.js"
import { defaultChecked, worktreeOption, worktreeRequest } from "./worktreeCleanup.js"

// Loads the worktrees once per key; until they arrive nothing is removed.
export function useWorktreeChoices(key: string, load: (key: string) => Promise<WorktreeInfo[]>) {
  const [infos, setInfos] = useState<WorktreeInfo[]>([])
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    let live = true
    void load(key).then((loaded) => {
      if (!live) return
      setInfos(loaded)
      setChecked(defaultChecked(loaded))
    })
    return () => {
      live = false
    }
  }, [key, load])
  const toggle = (paneId: string, on: boolean): void => {
    setChecked((current) => {
      const next = new Set(current)
      if (on) next.add(paneId)
      else next.delete(paneId)
      return next
    })
  }
  return { infos, checked, toggle, request: () => worktreeRequest(infos, checked) }
}

interface WorktreeOptionsProps {
  infos: readonly WorktreeInfo[]
  checked: ReadonlySet<string>
  named: boolean
  disabled: boolean
  onToggle: (paneId: string, on: boolean) => void
}

export function WorktreeOptions({ infos, checked, named, disabled, onToggle }: WorktreeOptionsProps) {
  return (
    <>
      {infos.map((info) => {
        const option = worktreeOption(info, named)
        if (!option) return null
        return (
          <div key={option.paneId}>
            {option.note && <p className={option.label ? "warning" : undefined}>{option.note}</p>}
            {option.label && (
              <label className="checkbox">
                <input type="checkbox" checked={checked.has(option.paneId)} disabled={disabled} onChange={(event) => onToggle(option.paneId, event.target.checked)} />
                {option.label}
              </label>
            )}
          </div>
        )
      })}
    </>
  )
}
