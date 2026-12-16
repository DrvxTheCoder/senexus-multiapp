/**
 * Contract periods, as the contract form reasons about them.
 *
 * Client-safe and dependency-free: the form computes an end date from a
 * duration while the user types, and the server re-derives nothing from it —
 * it receives the end date and judges the ceiling on it. The one thing both
 * sides must share is how a span is counted, and that is `spanDays` below:
 * **both bounds inclusive**, exactly as `createContract` and the ceiling SQL
 * count it. A form that counted 181 days where the server counts 182 would
 * pass a contract the server then refuses.
 *
 * Dates are ISO `yyyy-MM-dd` strings throughout, and arithmetic is done in UTC
 * so a browser east or west of Dakar cannot slip a day.
 */

import { FIXED_TERM_TYPES, type CONTRACT_TYPES } from "@/lib/forms/hr-schemas"
import { unionDays } from "@/lib/interim-ceiling-rule"

export type ContractTypeValue = (typeof CONTRACT_TYPES)[number]

/** The durations offered, in months. */
export const DURATION_PRESETS = [1, 3, 6, 12, 24] as const

/** The trial periods offered, in months. */
export const TRIAL_PRESETS = [1, 2, 3, 6] as const

/**
 * A duration choice in the form: a number of months, a free end date, or no
 * end at all. `""` is "not chosen yet".
 */
export type DurationChoice =
  "" | `${(typeof DURATION_PRESETS)[number]}` | "custom" | "indef"

/** A trial choice: "0" none, a number of months, or a free date. */
export type TrialChoice = "0" | `${(typeof TRIAL_PRESETS)[number]}` | "custom"

/** Types whose relationship runs through a client: the « entreprise utilisatrice ». */
export const TYPES_REQUIRING_CLIENT: readonly ContractTypeValue[] = ["INTERIM"]

/** The trial period a new contract of this type starts with, in months. */
export const DEFAULT_TRIAL_MONTHS: Record<ContractTypeValue, number> = {
  CDI: 3,
  CDD: 1,
  INTERIM: 0,
  STAGE: 0,
  PRESTATION: 0,
}

/** A fixed-term type: created with an end date (see `FIXED_TERM_TYPES`). */
export const requiresEnd = (type: string) =>
  (FIXED_TERM_TYPES as readonly string[]).includes(type)

export const requiresClient = (type: string) =>
  (TYPES_REQUIRING_CLIENT as readonly string[]).includes(type)

/** CDI has no end by definition; a prestation may have none. */
export const allowsOpenEnd = (type: string) =>
  type === "CDI" || type === "PRESTATION"

/* -------------------------------------------------------------------------- */

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/
const DAY = 86_400_000

function toUtc(iso: string): number | null {
  const match = ISO.exec(iso)
  if (!match) return null
  const [, y, m, d] = match
  const time = Date.UTC(Number(y), Number(m) - 1, Number(d))
  const date = new Date(time)
  // Reject 2026-02-31 and friends rather than rolling them into March.
  return date.getUTCDate() === Number(d) ? time : null
}

function fromUtc(time: number): string {
  return new Date(time).toISOString().slice(0, 10)
}

export function isIsoDate(value: string): boolean {
  return toUtc(value) !== null
}

/** Adds days to an ISO date. */
export function addDaysIso(iso: string, days: number): string {
  const time = toUtc(iso)
  if (time === null) return ""
  return fromUtc(time + days * DAY)
}

/**
 * Adds calendar months, clamping to the last day of a shorter month: 31 Jan
 * plus one month is 28 (or 29) Feb, not 3 March.
 */
export function addMonthsIso(iso: string, months: number): string {
  const time = toUtc(iso)
  if (time === null) return ""
  const date = new Date(time)
  const year = date.getUTCFullYear()
  const month = date.getUTCMonth() + months
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return fromUtc(Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay)))
}

/**
 * The last day of a period of `months` starting on `start`, inclusive: a
 * one-month contract from 16 December ends on 15 January.
 */
export function endAfterMonths(start: string, months: number): string {
  const next = addMonthsIso(start, months)
  return next ? addDaysIso(next, -1) : ""
}

/** Days from `start` to `end`, both included. 0 when either is missing or out of order. */
export function spanDays(start: string, end: string): number {
  const a = toUtc(start)
  const b = toUtc(end)
  if (a === null || b === null || b < a) return 0
  return Math.round((b - a) / DAY) + 1
}

/**
 * The duration choice an existing contract corresponds to, so the edit form
 * opens on "6 mois" rather than on a bare date when the dates line up.
 */
export function inferDuration(start: string, end: string): DurationChoice {
  if (!end) return "indef"
  for (const months of DURATION_PRESETS) {
    if (endAfterMonths(start, months) === end)
      return String(months) as DurationChoice
  }
  return "custom"
}

/** Same, for the trial period end. */
export function inferTrial(start: string, trialEnd: string): TrialChoice {
  if (!trialEnd) return "0"
  for (const months of TRIAL_PRESETS) {
    if (endAfterMonths(start, months) === trialEnd)
      return String(months) as TrialChoice
  }
  return "custom"
}

/**
 * The end date a duration choice resolves to. `""` for an open-ended contract
 * or a choice not made yet; `customEnd` passes through for "custom".
 */
export function resolveEnd(
  start: string,
  choice: DurationChoice,
  customEnd: string
): string {
  if (choice === "" || choice === "indef") return ""
  if (choice === "custom") return customEnd
  return isIsoDate(start) ? endAfterMonths(start, Number(choice)) : ""
}

export function resolveTrialEnd(
  start: string,
  choice: TrialChoice,
  customEnd: string
): string {
  if (choice === "0") return ""
  if (choice === "custom") return customEnd
  return isIsoDate(start) ? endAfterMonths(start, Number(choice)) : ""
}

/* -------------------------------------------------------------------------- */

/** One signed interim contract, as the ceiling counts it: a missing end reads as today. */
export type IsoPeriod = { start: string; end: string }

/** Where an employee stands, as `previewInterimCeiling` reports it. */
export type CeilingPreview = {
  /** Days worked to date. */
  usedDays: number
  /** Days worked plus days signed ahead — what the server tests. */
  projectedDays: number
  /** The signed interim periods behind both figures, by start date. */
  periods: IsoPeriod[]
}

function asDates(periods: readonly IsoPeriod[]): { start: Date; end: Date }[] {
  return periods.flatMap((period) => {
    const start = toUtc(period.start)
    const end = toUtc(period.end)
    return start === null || end === null
      ? []
      : [{ start: new Date(start), end: new Date(end) }]
  })
}

/**
 * Days a contract from `start` to `end` adds to the signed ones: its length,
 * less the days it shares with them. The union the server's `addedDays` takes,
 * so an overlap is counted once on both sides — a contract written inside one
 * still running adds nothing.
 */
export function addedDaysIso(
  periods: readonly IsoPeriod[],
  start: string,
  end: string
): number {
  const a = toUtc(start)
  const b = toUtc(end)
  if (a === null || b === null || b < a) return 0
  const signed = asDates(periods)
  return (
    unionDays([...signed, { start: new Date(a), end: new Date(b) }]) -
    unionDays(signed)
  )
}

/** The last day covered by the signed periods; "" when there are none. */
export function signedUntil(periods: readonly IsoPeriod[]): string {
  return periods.reduce(
    (latest, period) => (period.end > latest ? period.end : latest),
    ""
  )
}

/**
 * The day on which the signed periods reach `limit` days — when the ceiling
 * falls, counting overlaps once and skipping gaps. "" when they never reach it.
 */
export function limitReachedOn(
  periods: readonly IsoPeriod[],
  limit: number
): string {
  const ranges = asDates(periods)
    .map((range) => ({
      start: range.start.getTime(),
      end: range.end.getTime(),
    }))
    .filter((range) => range.end >= range.start)
    .sort((a, b) => a.start - b.start)

  let total = 0
  let i = 0
  while (i < ranges.length) {
    const runStart = ranges[i].start
    let runEnd = ranges[i].end
    i += 1
    // Merge overlapping and adjacent periods into one run, as `unionDays` does.
    while (i < ranges.length && ranges[i].start <= runEnd + DAY) {
      runEnd = Math.max(runEnd, ranges[i].end)
      i += 1
    }
    const days = Math.round((runEnd - runStart) / DAY) + 1
    if (total + days >= limit)
      return fromUtc(runStart + (limit - total - 1) * DAY)
    total += days
  }
  return ""
}

/**
 * Where a new interim contract would put the employee against the ceiling.
 *
 * `additionalDays` is what the contract *adds* (`addedDaysIso`), not its
 * length, and `projectedDays` is what the server tests — days worked plus days
 * already signed ahead — so the form refuses exactly what the server would.
 */
export function ceilingProjection(
  ceiling: { usedDays: number; projectedDays: number },
  additionalDays: number,
  limit: number
) {
  const projected = ceiling.projectedDays + additionalDays
  const over = Math.max(0, projected - limit)
  const remaining = limit - ceiling.projectedDays
  return {
    projected,
    over,
    /** Days still available before this contract. Can be ≤ 0. */
    remaining,
    alreadyReached: ceiling.projectedDays >= limit,
  }
}

/**
 * The latest end date that keeps a contract starting on `start` within the
 * ceiling, given what is already signed. "" when even its first day would
 * cross it.
 *
 * Days shared with a signed contract cost nothing, so a start inside a running
 * contract reaches further than `limit − projectedDays` days.
 */
export function latestEndWithin(
  preview: CeilingPreview,
  start: string,
  limit: number
): string {
  if (!isIsoDate(start)) return ""
  const room = limit - preview.projectedDays
  const fits = (offset: number) =>
    addedDaysIso(preview.periods, start, addDaysIso(start, offset)) <= room
  if (!fits(0)) return ""
  // Added days only grow with the end date, so the last day that fits is
  // found by bisection. An end `limit` days out adds more than `room` for
  // certain: at most `projectedDays` of it can be shared.
  let fitting = 0
  let crossing = limit
  while (crossing - fitting > 1) {
    const middle = Math.floor((fitting + crossing) / 2)
    if (fits(middle)) fitting = middle
    else crossing = middle
  }
  return addDaysIso(start, fitting)
}
