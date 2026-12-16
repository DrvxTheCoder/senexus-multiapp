import { describe, expect, it } from "vitest"

import {
  MARITAL_STATUSES,
  createContractSchema,
  updateContractSchema,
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

describe("createContractSchema", () => {
  const contract = {
    firmSlug: "acme",
    employeeId: "emp-1",
    type: "INTERIM",
    startDate: "2026-12-16",
    endDate: "2027-06-15",
    clientId: "client-1",
    position: "",
    salary: "",
    workingHours: "40",
    trialPeriodEnd: "",
    alertThreshold: 30,
    isAutoRenewal: false,
    isVise: false,
    notes: "",
  }
  const issuePaths = (input: Record<string, unknown>) => {
    const result = createContractSchema.safeParse(input)
    return result.success ? [] : result.error.issues.map((issue) => issue.path.join("."))
  }

  it("asks a fixed-term contract for its end date", () => {
    for (const type of ["INTERIM", "CDD", "STAGE"]) {
      expect(issuePaths({ ...contract, type, endDate: "" })).toContain("endDate")
    }
    expect(issuePaths({ ...contract, type: "CDI", endDate: "" })).toEqual([])
    expect(issuePaths({ ...contract, type: "PRESTATION", endDate: "" })).toEqual([])
  })

  it("asks an interim contract for its client, and no other type", () => {
    expect(issuePaths({ ...contract, clientId: "" })).toEqual(["clientId"])
    expect(issuePaths({ ...contract, type: "CDD", clientId: "" })).toEqual([])
  })

  it("reads a salary typed with thousands separators", () => {
    const result = createContractSchema.safeParse({ ...contract, salary: "1 250 000" })
    expect(result.success && result.data.salary).toBe(1_250_000)
  })

  it("takes a convention and category typed freely, or none at all", () => {
    expect(issuePaths(contract)).toEqual([])
    expect(
      issuePaths({
        ...contract,
        conventionName: "Convention d'entreprise 2027",
        categoryName: "Agent polyvalent",
        conventionCategoryId: "",
      })
    ).toEqual([])
  })
})

describe("updateContractSchema", () => {
  it("leaves an existing contract without end date or client editable", () => {
    const result = updateContractSchema.safeParse({
      firmSlug: "acme",
      id: "contract-1",
      employeeId: "emp-1",
      type: "INTERIM",
      startDate: "2024-01-01",
      endDate: "",
      clientId: "",
      workingHours: "",
      alertThreshold: 30,
      isAutoRenewal: false,
      isVise: false,
    })
    expect(result.success).toBe(true)
  })
})
