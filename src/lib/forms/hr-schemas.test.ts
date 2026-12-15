import { describe, expect, it } from "vitest"

import {
  MARITAL_STATUSES,
  canonicalMaritalStatus,
  maritalStatusOptions,
} from "@/lib/forms/hr-schemas"

describe("canonicalMaritalStatus", () => {
  it("reads older spellings and import codes as the matching choice", () => {
    expect(canonicalMaritalStatus("MARIE")).toBe("Marié(e)")
    expect(canonicalMaritalStatus("mariée")).toBe("Marié(e)")
    expect(canonicalMaritalStatus("Married")).toBe("Marié(e)")
    expect(canonicalMaritalStatus("CELIBATAIRE")).toBe("Célibataire")
    expect(canonicalMaritalStatus("Divorcée")).toBe("Divorcé(e)")
    expect(canonicalMaritalStatus("Veuve")).toBe("Veuf(ve)")
    expect(canonicalMaritalStatus("Veuf / Veuve")).toBe("Veuf(ve)")
  })

  it("leaves every choice as it is", () => {
    for (const choice of MARITAL_STATUSES) {
      expect(canonicalMaritalStatus(choice)).toBe(choice)
    }
  })

  it("keeps a value it does not recognise, trimmed, and reads nothing as empty", () => {
    expect(canonicalMaritalStatus("  Concubinage ")).toBe("Concubinage")
    expect(canonicalMaritalStatus(null)).toBe("")
    expect(canonicalMaritalStatus("")).toBe("")
  })
})

describe("maritalStatusOptions", () => {
  it("offers the choices, and a stored value outside them last", () => {
    expect(maritalStatusOptions("Marié(e)").map((o) => o.value)).toEqual([
      ...MARITAL_STATUSES,
    ])
    expect(maritalStatusOptions("Concubinage").at(-1)).toEqual({
      value: "Concubinage",
      label: "Concubinage",
    })
  })
})
