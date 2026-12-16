import "server-only"

import type { ContractType } from "@prisma/client"

/**
 * §6 — the 730-day interim ceiling.
 *
 * Senegalese labour law caps cumulative interim employment at 730 days **per
 * employer**. Beyond it the relationship is requalifiable as a CDI.
 *
 * This file is the only place the rule is expressed. The legacy application
 * computed it as calendar time since `Employee.hireDate`, which ignored
 * contract history, contract type and every gap between contracts; that is
 * abandoned. See docs/OPEN_QUESTIONS.md Q2 and Q3 for the decisions encoded
 * here, each of which is one edit away from being changed.
 */

import {
  INTERIM_CEILING_DAYS,
  INTERIM_WARNING_DAYS,
  unionDays,
} from "@/lib/interim-ceiling-rule"

// The figures and the day counting live in one client-safe file, shared with
// the contract form; re-exported so server callers keep importing the rule
// from here.
export { INTERIM_CEILING_DAYS, INTERIM_WARNING_DAYS, unionDays }

/**
 * Only interim employment accumulates against the ceiling (Q3). Everything
 * else renders "non applicable" rather than a zeroed meter, because a zero
 * reads as "plenty of room left" — a different and misleading claim.
 */
export const CEILING_CONTRACT_TYPES: readonly ContractType[] = ["INTERIM"]

export function countsTowardCeiling(type: ContractType): boolean {
  return CEILING_CONTRACT_TYPES.includes(type)
}

export type CeilingPeriod = {
  startDate: Date
  endDate: Date | null
  type: ContractType
}

export type CeilingResult = {
  /** False for CDI, CDD, STAGE, PRESTATION: render "non applicable". */
  applicable: boolean
  /** Days already worked. What the InterimMeter displays. */
  usedDays: number
  /** Days worked plus contracted runway. What the renewal pre-flight tests. */
  projectedDays: number
  /** Ceiling minus usedDays, floored at zero. */
  remainingDays: number
  /** Ceiling minus projectedDays. Negative when a renewal would breach. */
  projectedRemainingDays: number
  tone: "brand" | "signal" | "alert"
}

/**
 * Computes the ceiling position for one employee, from that employee's
 * contracts **within a single firm**. The caller is responsible for having
 * scoped the periods to one `firmId`: the ceiling is per employer, and days
 * worked for another group firm do not count (§6).
 *
 * `currentType` decides applicability — an employee currently on a CDI is not
 * subject to the ceiling even if they were interim in the past.
 */
export function computeCeiling(
  periods: CeilingPeriod[],
  currentType: ContractType | null,
  now: Date = new Date()
): CeilingResult {
  const applicable = currentType !== null && countsTowardCeiling(currentType)

  if (!applicable) {
    return {
      applicable: false,
      usedDays: 0,
      projectedDays: 0,
      remainingDays: INTERIM_CEILING_DAYS,
      projectedRemainingDays: INTERIM_CEILING_DAYS,
      tone: "brand",
    }
  }

  const counted = periods.filter((period) => countsTowardCeiling(period.type))

  // An open-ended interim contract should not exist, but the column is
  // nullable, so treat a missing end as "still running".
  const elapsed = counted
    .map((period) => ({
      start: period.startDate,
      end: period.endDate && period.endDate < now ? period.endDate : now,
    }))
    .filter((range) => range.start <= range.end)

  const contracted = counted.map((period) => ({
    start: period.startDate,
    end: period.endDate ?? now,
  }))

  const usedDays = unionDays(elapsed)
  const projectedDays = Math.max(usedDays, unionDays(contracted))

  return {
    applicable: true,
    usedDays,
    projectedDays,
    remainingDays: Math.max(0, INTERIM_CEILING_DAYS - usedDays),
    projectedRemainingDays: INTERIM_CEILING_DAYS - projectedDays,
    tone: toneFor(usedDays),
  }
}

/**
 * The interim periods that count, as `computeCeiling` counts them: interim
 * contracts only, a missing end read as "still running" (today).
 */
export function contractedPeriods(
  periods: CeilingPeriod[],
  now: Date = new Date()
): { start: Date; end: Date }[] {
  return periods
    .filter((period) => countsTowardCeiling(period.type))
    .map((period) => ({ start: period.startDate, end: period.endDate ?? now }))
}

/**
 * Days a proposed interim period adds to what is already contracted.
 *
 * Days it shares with contracts already signed are not added again (Q2): a
 * contract written inside one that is still running adds nothing, and one that
 * overlaps the tail of another adds only the days past it. This, not the
 * proposal's length, is what `renewalWouldBreach` must be asked about —
 * otherwise an overlap is counted twice and a lawful contract is refused.
 */
export function addedDays(
  periods: CeilingPeriod[],
  proposed: { start: Date; end: Date },
  now: Date = new Date()
): number {
  const contracted = contractedPeriods(periods, now)
  return unionDays([...contracted, proposed]) - unionDays(contracted)
}

export function toneFor(usedDays: number): "brand" | "signal" | "alert" {
  if (usedDays >= INTERIM_CEILING_DAYS) return "alert"
  if (usedDays >= INTERIM_WARNING_DAYS) return "signal"
  return "brand"
}

/**
 * Whether a proposed renewal would cross the ceiling — the pre-flight check
 * §6 requires before a bulk renewal executes. Answered from `projectedDays`,
 * not `usedDays`: a renewal is judged on where it would land, not where the
 * employee stands today.
 */
export function renewalWouldBreach(
  ceiling: CeilingResult,
  additionalDays: number
): boolean {
  if (!ceiling.applicable) return false
  return ceiling.projectedDays + additionalDays > INTERIM_CEILING_DAYS
}
