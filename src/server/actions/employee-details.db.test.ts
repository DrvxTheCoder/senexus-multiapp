import { randomBytes } from "node:crypto"

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

// The session layer reaches next-auth; the caller is supplied directly instead.
vi.mock("@/server/auth/require-firm-access", () => ({
  getSession: vi.fn(),
  requireFirmAccess: vi.fn(),
  requireHoldingAccess: vi.fn(),
  requireModule: vi.fn(),
}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))

import { db } from "@/lib/db"
import { updateEmployeeDetails } from "@/server/actions/employees"
import { requireFirmAccess } from "@/server/auth/require-firm-access"
import { databaseAvailable } from "@/test/pharmacy-fixture"

/**
 * The inline edit on the employee record, against the real database.
 *
 * What is proved is that it is a patch: a field that was not sent keeps its
 * value, an empty string clears one, the active contract follows only the
 * fields that changed, and a manager limited to some clients cannot reach or
 * move an employee outside them.
 *
 * Skipped when no local database is reachable (CI without Postgres).
 */

const available = await databaseAvailable()

type Fixture = Awaited<ReturnType<typeof build>>

let fixture: Fixture | undefined

function actAs(f: Fixture, assignedClientIds: string[] | null) {
  vi.mocked(requireFirmAccess).mockResolvedValue({
    userId: f.userId,
    userName: "Gestionnaire Test",
    userEmail: "rh@test.invalid",
    firm: { slug: f.slug },
    firmId: f.firmId,
    role: "MANAGER",
    assignedClientIds,
  } as never)
}

async function build() {
  const tag = randomBytes(5).toString("hex")
  const holding = await db.holding.create({ data: { name: `test-details-${tag}` } })
  const firm = await db.firm.create({
    data: { holdingId: holding.id, name: `RH test ${tag}`, slug: `test-details-${tag}` },
  })
  const otherFirm = await db.firm.create({
    data: { holdingId: holding.id, name: `Autre ${tag}`, slug: `test-details-other-${tag}` },
  })
  const user = await db.user.create({
    data: { email: `rh-${tag}@test.invalid`, name: "Gestionnaire Test" },
  })
  const [clientA, clientB, foreignClient] = await Promise.all([
    db.client.create({ data: { firmId: firm.id, name: "Client A", status: "ACTIVE" } }),
    db.client.create({ data: { firmId: firm.id, name: "Client B", status: "ACTIVE" } }),
    db.client.create({ data: { firmId: otherFirm.id, name: "Ailleurs", status: "ACTIVE" } }),
  ])
  const employee = await db.employee.create({
    data: {
      firmId: firm.id,
      firstName: "Awa",
      lastName: "Diop",
      matricule: `T${tag}`,
      hireDate: new Date("2024-01-01T12:00:00Z"),
      phone: "+221 77 000 00 00",
      email: "awa@example.sn",
      jobTitle: "Soudeuse",
      netSalary: 200_000,
      photoUrl: "https://storage.test/u/awa.jpg",
      assignedClientId: clientA.id,
    },
  })
  const contractEnd = new Date("2027-01-31T12:00:00Z")
  const contract = await db.contract.create({
    data: {
      firmId: firm.id,
      employeeId: employee.id,
      clientId: clientA.id,
      type: "INTERIM",
      status: "ACTIVE",
      startDate: new Date("2024-01-01T12:00:00Z"),
      endDate: contractEnd,
      position: "Soudeuse",
      salary: 200_000,
      isActive: true,
    },
  })

  return {
    holdingId: holding.id,
    firmId: firm.id,
    otherFirmId: otherFirm.id,
    slug: firm.slug,
    userId: user.id,
    employeeId: employee.id,
    contractId: contract.id,
    contractEnd,
    clientA: clientA.id,
    clientB: clientB.id,
    foreignClient: foreignClient.id,
  }
}

async function destroy(f: Fixture | undefined) {
  if (!f) return
  await db.auditLog.deleteMany({ where: { firmId: { in: [f.firmId, f.otherFirmId] } } })
  // Employees, contracts and clients go with the firm (cascade).
  await db.firm.deleteMany({ where: { id: { in: [f.firmId, f.otherFirmId] } } })
  await db.holding.delete({ where: { id: f.holdingId } })
  await db.user.delete({ where: { id: f.userId } })
}

describe.skipIf(!available)("updateEmployeeDetails", () => {
  beforeAll(async () => {
    fixture = await build()
  })

  afterAll(async () => {
    await destroy(fixture)
    await db.$disconnect()
  })

  it("writes the fields sent, clears an emptied one, and leaves the rest alone", async () => {
    const f = fixture!
    actAs(f, null)

    const result = await updateEmployeeDetails({
      firmSlug: f.slug,
      id: f.employeeId,
      address: "  Thiaroye  ",
      phone: "",
    })

    expect(result).toEqual({
      ok: true,
      data: { fields: ["phone", "address"], syncedContractId: null },
    })
    const after = await db.employee.findUniqueOrThrow({ where: { id: f.employeeId } })
    expect(after.address).toBe("Thiaroye")
    expect(after.phone).toBeNull()
    // Never sent, so never touched — the photo above all, which the page
    // does not even load.
    expect(after.email).toBe("awa@example.sn")
    expect(after.photoUrl).toBe("https://storage.test/u/awa.jpg")
    expect(after.jobTitle).toBe("Soudeuse")
    expect(Number(after.netSalary)).toBe(200_000)

    const audit = await db.auditLog.findFirst({
      where: { firmId: f.firmId, entityId: f.employeeId, action: "UPDATE" },
      orderBy: { createdAt: "desc" },
    })
    expect(audit?.metadata).toMatchObject({ fields: ["phone", "address"] })
  })

  it("carries only the changed poste, salaire and client onto the active contract", async () => {
    const f = fixture!
    actAs(f, null)

    const result = await updateEmployeeDetails({
      firmSlug: f.slug,
      id: f.employeeId,
      jobTitle: "Peintre industriel",
      netSalary: "241 000",
      syncActiveContract: true,
    })

    expect(result).toMatchObject({ ok: true, data: { syncedContractId: f.contractId } })
    const contract = await db.contract.findUniqueOrThrow({ where: { id: f.contractId } })
    expect(contract.position).toBe("Peintre industriel")
    expect(Number(contract.salary)).toBe(241_000)
    // Not sent: the contract keeps its client and, above all, its end date.
    expect(contract.clientId).toBe(f.clientA)
    expect(contract.endDate?.toISOString()).toBe(f.contractEnd.toISOString())
  })

  it("leaves the contract alone when asked to", async () => {
    const f = fixture!
    actAs(f, null)

    await updateEmployeeDetails({
      firmSlug: f.slug,
      id: f.employeeId,
      jobTitle: "Chef d'équipe",
      syncActiveContract: false,
    })

    const contract = await db.contract.findUniqueOrThrow({ where: { id: f.contractId } })
    expect(contract.position).toBe("Peintre industriel")
  })

  it("refuses a client from another firm, on its field", async () => {
    const f = fixture!
    actAs(f, null)

    const result = await updateEmployeeDetails({
      firmSlug: f.slug,
      id: f.employeeId,
      assignedClientId: f.foreignClient,
    })

    expect(result).toMatchObject({
      ok: false,
      fieldErrors: { assignedClientId: ["Client introuvable dans cette entreprise."] },
    })
  })

  it("refuses an empty hire date: it can change, not be cleared", async () => {
    const f = fixture!
    actAs(f, null)

    const result = await updateEmployeeDetails({
      firmSlug: f.slug,
      id: f.employeeId,
      hireDate: "",
    })

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.fieldErrors?.hireDate).toBeDefined()
  })

  it("keeps a client-limited manager inside their clients", async () => {
    const f = fixture!

    // Moving the employee to a client outside their list, or to none.
    actAs(f, [f.clientA])
    for (const assignedClientId of [f.clientB, ""]) {
      const result = await updateEmployeeDetails({
        firmSlug: f.slug,
        id: f.employeeId,
        assignedClientId,
      })
      expect(result).toMatchObject({
        ok: false,
        fieldErrors: { assignedClientId: ["Choisissez un client de votre périmètre."] },
      })
    }

    // An employee placed with a client they do not hold is out of reach.
    actAs(f, [f.clientB])
    const hidden = await updateEmployeeDetails({
      firmSlug: f.slug,
      id: f.employeeId,
      category: "2e catégorie",
    })
    expect(hidden).toMatchObject({ ok: false, message: "Employé introuvable." })

    const after = await db.employee.findUniqueOrThrow({ where: { id: f.employeeId } })
    expect(after.assignedClientId).toBe(f.clientA)
    expect(after.category).toBeNull()
  })
})
