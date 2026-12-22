import type { AccountChoiceView } from "../../src/shared/accounts.js"
import { ACCOUNT_FRESH_NOTE, accountChipNote, accountRelationText } from "./accountPick.js"

// The Claude login's accounts, inside "Where it runs". Only with 2 or more; picked is the chip chosen in the sheet.
export function AccountRow({ view, picked, onPick }: { view: AccountChoiceView; picked: string; onPick: (id: string) => void }) {
  if (view.list.length < 2) return null
  return (
    <div className="mp-account">
      <h4 className="mp-sublabel">Account</h4>
      <div className="mp-chips">
        {view.list.map((account) => {
          const on = account.id === picked
          const note = accountChipNote(view, account.id)
          return (
            <button key={account.id} type="button" className={`mp-chip${on ? " on" : ""}`} aria-pressed={on} onClick={() => onPick(account.id)}>
              <span>{account.label}</span>
              {note !== null && <small>{note}</small>}
            </button>
          )
        })}
      </div>
      <p className="mp-detail muted small">{accountRelationText(view, picked)}</p>
      {picked !== view.current && <p className="mp-account-note small">{ACCOUNT_FRESH_NOTE}</p>}
    </div>
  )
}
