import { describe, expect, it } from "vitest"

import {
  contractSpan,
  copiesInWords,
  durationProse,
  longDate,
  numericDate,
} from "@/lib/contract-duration"

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`)

describe("contractSpan", () => {
  it("reads the reference contract as exactly one year", () => {
    expect(contractSpan(d("2026-06-01"), d("2027-05-31"))).toEqual({
      years: 1,
      months: 0,
      days: 0,
    })
  })

  it("counts whole months first, end date included", () => {
    expect(contractSpan(d("2026-06-15"), d("2026-12-14"))).toEqual({
      years: 0,
      months: 6,
      days: 0,
    })
    expect(contractSpan(d("2026-01-01"), d("2026-01-15"))).toEqual({
      years: 0,
      months: 0,
      days: 15,
    })
    expect(contractSpan(d("2026-03-10"), d("2027-05-19"))).toEqual({
      years: 1,
      months: 2,
      days: 10,
    })
  })

  it("clamps a start on the 31st to the last day of shorter months", () => {
    // 31 January + 1 month lands on 28 February, so the 27th is the last day.
    expect(contractSpan(d("2026-01-31"), d("2026-02-27"))).toEqual({
      years: 0,
      months: 1,
      days: 0,
    })
    expect(contractSpan(d("2026-01-31"), d("2026-03-30"))).toEqual({
      years: 0,
      months: 2,
      days: 0,
    })
  })

  it("is one day for a single-day contract and null when reversed", () => {
    expect(contractSpan(d("2026-06-01"), d("2026-06-01"))).toEqual({
      years: 0,
      months: 0,
      days: 1,
    })
    expect(contractSpan(d("2026-06-02"), d("2026-06-01"))).toBeNull()
  })
})

describe("prose", () => {
  it("joins only the units that are there", () => {
    expect(durationProse({ years: 1, months: 0, days: 0 })).toBe("1 an")
    expect(durationProse({ years: 2, months: 6, days: 0 })).toBe(
      "2 ans et 6 mois"
    )
    expect(durationProse({ years: 1, months: 2, days: 3 })).toBe(
      "1 an, 2 mois et 3 jours"
    )
    expect(durationProse({ years: 0, months: 0, days: 1 })).toBe("1 jour")
  })

  it("writes dates and copies the way the contract does", () => {
    expect(longDate(d("2026-06-01"))).toBe("1er juin 2026")
    expect(longDate(d("2027-05-31"))).toBe("31 mai 2027")
    expect(numericDate(d("2026-06-01"))).toBe("01/06/2026")
    expect(copiesInWords(4)).toBe("quatre (4)")
  })
})
