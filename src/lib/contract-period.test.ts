import { describe, expect, it } from "vitest"

import {
  addDaysIso,
  addMonthsIso,
  addedDaysIso,
  ceilingProjection,
  endAfterMonths,
  inferDuration,
  inferTrial,
  latestEndWithin,
  limitReachedOn,
  resolveEnd,
  signedUntil,
  spanDays,
  type CeilingPreview,
} from "@/lib/contract-period"

describe("contract periods", () => {
  it("ends a month-long contract the day before the same date next month", () => {
    expect(endAfterMonths("2026-12-16", 1)).toBe("2027-01-15")
    expect(endAfterMonths("2026-12-16", 6)).toBe("2027-06-15")
    expect(endAfterMonths("2026-01-01", 12)).toBe("2026-12-31")
  })

  it("clamps to the end of a shorter month", () => {
    expect(addMonthsIso("2027-01-31", 1)).toBe("2027-02-28")
    expect(addMonthsIso("2028-01-31", 1)).toBe("2028-02-29")
    expect(endAfterMonths("2027-01-31", 1)).toBe("2027-02-27")
  })

  it("counts both bounds, as the server does", () => {
    expect(spanDays("2026-01-01", "2026-01-01")).toBe(1)
    expect(spanDays("2026-12-16", "2027-06-15")).toBe(182)
    expect(spanDays("2026-01-02", "2026-01-01")).toBe(0)
    expect(spanDays("", "2026-01-01")).toBe(0)
  })

  it("makes 24 months 731 days when the period crosses 29 February", () => {
    expect(spanDays("2027-03-01", endAfterMonths("2027-03-01", 24))).toBe(731)
    expect(spanDays("2025-01-01", endAfterMonths("2025-01-01", 24))).toBe(730)
  })

  it("recognises a preset when the stored dates line up", () => {
    expect(inferDuration("2026-12-16", "2027-06-15")).toBe("6")
    expect(inferDuration("2026-12-16", "2027-06-20")).toBe("custom")
    expect(inferDuration("2026-12-16", "")).toBe("indef")
    expect(inferTrial("2026-12-16", "2027-03-15")).toBe("3")
    expect(inferTrial("2026-12-16", "")).toBe("0")
  })

  it("resolves a duration choice into an end date", () => {
    expect(resolveEnd("2026-12-16", "3", "")).toBe("2027-03-15")
    expect(resolveEnd("2026-12-16", "custom", "2027-02-01")).toBe("2027-02-01")
    expect(resolveEnd("2026-12-16", "indef", "2027-02-01")).toBe("")
    expect(resolveEnd("", "3", "")).toBe("")
  })

  it("projects the ceiling the way the server tests it", () => {
    const ceiling = { usedDays: 600, projectedDays: 620 }
    expect(ceilingProjection(ceiling, 90, 730)).toMatchObject({
      projected: 710,
      over: 0,
      remaining: 110,
    })
    expect(ceilingProjection(ceiling, 182, 730)).toMatchObject({ over: 72 })
    expect(
      ceilingProjection({ usedDays: 730, projectedDays: 730 }, 0, 730)
        .alreadyReached
    ).toBe(true)
  })
})

describe("the ceiling, from the signed contracts", () => {
  // Serigne Ba (CI0379) in the seed: renewed back to back, the current
  // contract running to 22 June 2027 — 611 days worked on 16 Dec 2026, but
  // 799 signed.
  const serigne = [
    { start: "2025-04-15", end: "2026-01-03" },
    { start: "2026-01-03", end: "2027-06-22" },
  ]

  it("finds the day the signed contracts reach the ceiling", () => {
    expect(limitReachedOn(serigne, 730)).toBe("2027-04-14")
    expect(signedUntil(serigne)).toBe("2027-06-22")
    // Gaps do not count: 10 days in January, then the 5th day of February.
    expect(
      limitReachedOn(
        [
          { start: "2026-01-01", end: "2026-01-10" },
          { start: "2026-02-01", end: "2026-02-28" },
        ],
        15
      )
    ).toBe("2026-02-05")
    expect(limitReachedOn(serigne, 10_000)).toBe("")
  })

  it("counts only the days a contract adds to the signed ones", () => {
    // Entirely inside the running contract: adds nothing.
    expect(addedDaysIso(serigne, "2026-12-16", "2027-03-15")).toBe(0)
    // Over its tail: only 23 June → 31 July.
    expect(addedDaysIso(serigne, "2027-06-01", "2027-07-31")).toBe(39)
    // After it: the whole span.
    expect(addedDaysIso(serigne, "2027-06-23", "2027-09-22")).toBe(
      spanDays("2027-06-23", "2027-09-22")
    )
  })

  it("gives the latest end that stays within the ceiling", () => {
    // 620 days signed, all in the past: 110 days left from the start.
    const past: CeilingPreview = {
      usedDays: 620,
      projectedDays: 620,
      periods: [{ start: "2024-01-01", end: addDaysIso("2024-01-01", 619) }],
    }
    expect(latestEndWithin(past, "2026-12-16", 730)).toBe("2027-04-04")
    expect(
      spanDays("2026-12-16", latestEndWithin(past, "2026-12-16", 730))
    ).toBe(110)

    // Starting inside a running contract, the shared days are free.
    const running: CeilingPreview = {
      usedDays: 348,
      projectedDays: 363,
      periods: [{ start: "2026-01-03", end: "2026-12-31" }],
    }
    const end = latestEndWithin(running, "2026-12-16", 730)
    expect(
      running.projectedDays + addedDaysIso(running.periods, "2026-12-16", end)
    ).toBe(730)
    expect(
      addedDaysIso(running.periods, "2026-12-16", addDaysIso(end, 1))
    ).toBe(368)

    // Already over: nothing fits, wherever it starts.
    const over: CeilingPreview = {
      usedDays: 611,
      projectedDays: 799,
      periods: serigne,
    }
    expect(latestEndWithin(over, "2027-06-23", 730)).toBe("")
  })
})
