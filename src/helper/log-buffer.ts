// Retention can change between messages and the throttled UI update.
// Keep at most the largest selectable window until the limit is read at flush.
export const MAX_LOG_ROWS = 9999

export const createLogBuffer = <T>() => {
  const rows: T[] = []
  let next = 0
  return {
    get size() {
      return rows.length
    },
    push(row: T) {
      rows[next] = row
      next = (next + 1) % MAX_LOG_ROWS
    },
    flush(previous: readonly T[], retention: number): T[] {
      const limit = Math.trunc(Math.min(MAX_LOG_ROWS, Math.max(0, Number(retention) || 0)))
      const count = Math.min(limit, rows.length)
      const result: T[] = []
      for (let i = 1; i <= count; i++) {
        result.push(rows[(next - i + MAX_LOG_ROWS) % MAX_LOG_ROWS])
      }
      rows.length = 0
      next = 0
      return result.concat(previous.slice(0, limit - count))
    },
  }
}
