// One reading of an account's plan limits, as kept in limits-history.jsonl.
export interface LimitsSample {
  at: number
  // The account label, as limits.json keeps it; "" is the usual login.
  account: string
  // Percent used of the 5-hour window and when it resets (ms); null when not known.
  fiveHour: number | null
  fiveHourResetsAt: number | null
  sevenDay: number | null
}

export interface LimitsHistoryAccount {
  account: string
  samples: LimitsSample[]
}
