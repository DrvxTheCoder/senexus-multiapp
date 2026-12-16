/**
 * The 730-day interim ceiling, as numbers and as day counting — the one place
 * either is written.
 *
 * Client-safe on purpose: the server rule (`src/server/domain/interim-ceiling.ts`),
 * the meter, the dashboard buckets and the contract form all read these, so a
 * change of the legal figure is one edit rather than a hunt through four files
 * that would otherwise start disagreeing (§6). The contract form counts days
 * with the same `unionDays` the server refuses with, so the form cannot accept
 * what the server would refuse.
 *
 * What *counts* toward the ceiling — contract types, per employer — stays in
 * the server domain file. Only the figures and the arithmetic live here.
 */

/** Cumulative interim days allowed per employer. */
export const INTERIM_CEILING_DAYS = 730

/** Where the meter turns ochre: 85 % of the ceiling, 621 days. */
export const INTERIM_WARNING_RATIO = 0.85
export const INTERIM_WARNING_DAYS = Math.round(
  INTERIM_CEILING_DAYS * INTERIM_WARNING_RATIO
)

const DAY = 86_400_000

function toUtcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
}

/**
 * Total distinct days covered by a set of periods.
 *
 * Overlapping contracts are counted **once** (Q2): a naive sum of spans would
 * inflate the total and block renewals that are in fact lawful. Gaps between
 * contracts contribute nothing.
 *
 * Both bounds are inclusive, because a contract running from the 1st to the
 * 1st is one worked day, not zero.
 */
export function unionDays(periods: { start: Date; end: Date }[]): number {
  if (periods.length === 0) return 0

  const ranges = periods
    .map(({ start, end }) => ({ start: toUtcDay(start), end: toUtcDay(end) }))
    .filter((range) => range.end >= range.start)
    .sort((a, b) => a.start - b.start)

  if (ranges.length === 0) return 0

  let total = 0
  let currentStart = ranges[0].start
  let currentEnd = ranges[0].end

  for (let i = 1; i < ranges.length; i += 1) {
    const range = ranges[i]
    // Adjacent days (end + 1 === next start) merge into one run rather than
    // being double counted at the boundary.
    if (range.start <= currentEnd + DAY) {
      currentEnd = Math.max(currentEnd, range.end)
    } else {
      total += (currentEnd - currentStart) / DAY + 1
      currentStart = range.start
      currentEnd = range.end
    }
  }

  total += (currentEnd - currentStart) / DAY + 1
  return total
}
