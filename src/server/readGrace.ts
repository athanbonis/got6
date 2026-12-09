// One failed read is not an outage: keep the last good value for a few failed reads in a row.
export interface ReadGrace<T> {
  record(read: T | null): T | null
}

export function createReadGrace<T>(maxFailedReads: number): ReadGrace<T> {
  let lastGood: T | null = null
  let failed = 0
  return {
    record(read) {
      if (read) {
        lastGood = read
        failed = 0
        return read
      }
      failed += 1
      if (failed >= maxFailedReads) lastGood = null
      return lastGood
    },
  }
}
