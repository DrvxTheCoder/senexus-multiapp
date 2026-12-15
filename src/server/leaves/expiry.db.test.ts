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
import { approveLeave } from "@/server/actions/leaves"
import { requireFirmAccess } from "@/server/auth/require-firm-access"
import {
  AUTO_REJECTION_REASON,
  expireOverdueLeaveRequests,
  isLeaveOverdue,
  leaveDecisionDeadline,
} from "@/server/leaves/expiry"
import { databaseAvailable } from "@/test/pharmacy-fixture"

/**
 * Leave requests left pending past their deadline are refused.
 *
 * The rule is checked on its own first; then the sweep and the approval
 * against the real database, since what matters there is which rows move.
 * The database part is skipped when no local database is reachable.
 */

const day = (iso: string) => new Date(`${iso}T12:00:00.000Z`)

describe("leaveDecisionDeadline / isLeaveOverdue", () => {
  const now = new Date("2026-06-15T09:00:00.000Z")

  it("gives a request made in advance until the end of its first day", () => {
    const request = { startDate: day("2026-06-15"), requestedAt: day("2026-06-01") }
    expect(leaveDecisionDeadline(request).toISOString()).toBe("2026-06-15T00:00:00.000Z")
    expect(isLeaveOverdue(request, now)).toBe(false)
    expect(isLeaveOverdue(request, new Date("2026-06-15T23:59:00.000Z"))).toBe(false)
    expect(isLeaveOverdue(request, new Date("2026-06-16T00:00:00.000Z"))).toBe(true)
  })

  it("gives a back-dated request until the end of the day it was made", () => {
    const request = {
      startDate: day("2026-06-10"),
      requestedAt: new Date("2026-06-15T08:00:00.000Z"),
    }
    expect(isLeaveOverdue(request, now)).toBe(false)
    expect(isLeaveOverdue(request, new Date("2026-06-16T08:00:00.000Z"))).toBe(true)
  })
})

const available = await databaseAvailable()

type Fixture = Awaited<ReturnType<typeof build>>
let fixture: Fixture | undefined

async function build() {
  const tag = randomBytes(5).toString("hex")
  const holding = await db.holding.create({ data: { name: `test-leaves-${tag}` } })
  const [firm, otherFirm] = await Promise.all([
    db.firm.create({
      data: { holdingId: holding.id, name: `RH ${tag}`, slug: `test-leaves-${tag}` },
    }),
    db.firm.create({
      data: { holdingId: holding.id, name: `Autre ${tag}`, slug: `test-leaves-o-${tag}` },
    }),
  ])
  const user = await db.user.create({
    data: { email: `rh-${tag}@test.invalid`, name: "Gestionnaire Test" },
  })
  const employee = (firmId: string, suffix: string) =>
    db.employee.create({
      data: {
        firmId,
        firstName: "Awa",
        lastName: "Diop",
        matricule: `L${suffix}${tag}`,
        hireDate: day("2024-01-01"),
      },
    })
  const [mine, theirs] = await Promise.all([
    employee(firm.id, "A"),
    employee(otherFirm.id, "B"),
  ])

  vi.mocked(requireFirmAccess).mockResolvedValue({
    userId: user.id,
    userName: "Gestionnaire Test",
    userEmail: user.email,
    firm: { slug: firm.slug },
    firmId: firm.id,
    role: "MANAGER",
    assignedClientIds: null,
  } as never)

  return {
    holdingId: holding.id,
    firmId: firm.id,
    otherFirmId: otherFirm.id,
    slug: firm.slug,
    userId: user.id,
    employeeId: mine.id,
    otherEmployeeId: theirs.id,
  }
}

async function leave(input: {
  startDate: Date
  requestedAt: Date
  status?: "PENDING" | "APPROVED"
  firmId?: string
  employeeId?: string
}) {
  const f = fixture!
  return db.leaveRequest.create({
    data: {
      firmId: input.firmId ?? f.firmId,
      employeeId: input.employeeId ?? f.employeeId,
      leaveType: "ANNUAL",
      startDate: input.startDate,
      endDate: new Date(input.startDate.getTime() + 2 * 86_400_000),
      totalDays: 3,
      requestedAt: input.requestedAt,
      status: input.status ?? "PENDING",
    },
    select: { id: true },
  })
}

const statusOf = async (id: string) =>
  db.leaveRequest.findUniqueOrThrow({
    where: { id },
    select: { status: true, rejectionReason: true, reviewedBy: true, reviewedAt: true },
  })

describe.skipIf(!available)("expireOverdueLeaveRequests", () => {
  beforeAll(async () => {
    fixture = await build()
  })

  afterAll(async () => {
    const f = fixture
    if (f) {
      await db.auditLog.deleteMany({ where: { firmId: { in: [f.firmId, f.otherFirmId] } } })
      await db.firm.deleteMany({ where: { id: { in: [f.firmId, f.otherFirmId] } } })
      await db.holding.delete({ where: { id: f.holdingId } })
      await db.user.delete({ where: { id: f.userId } })
    }
    await db.$disconnect()
  })

  it("refuses only this firm's pending requests past their deadline, once", async () => {
    const f = fixture!
    const now = new Date("2026-06-15T09:00:00.000Z")

    const started = await leave({ startDate: day("2026-06-14"), requestedAt: day("2026-06-01") })
    const lateBackDated = await leave({
      startDate: day("2026-06-10"),
      requestedAt: day("2026-06-14"),
    })
    const startsToday = await leave({ startDate: day("2026-06-15"), requestedAt: day("2026-06-01") })
    const backDatedToday = await leave({
      startDate: day("2026-06-10"),
      requestedAt: new Date("2026-06-15T08:00:00.000Z"),
    })
    const approved = await leave({
      startDate: day("2026-06-01"),
      requestedAt: day("2026-05-20"),
      status: "APPROVED",
    })
    const elsewhere = await leave({
      startDate: day("2026-06-01"),
      requestedAt: day("2026-05-20"),
      firmId: f.otherFirmId,
      employeeId: f.otherEmployeeId,
    })

    expect(await expireOverdueLeaveRequests(db, { now, firmId: f.firmId })).toEqual({
      rejected: 2,
    })

    for (const { id } of [started, lateBackDated]) {
      expect(await statusOf(id)).toEqual({
        status: "REJECTED",
        rejectionReason: AUTO_REJECTION_REASON,
        reviewedBy: null,
        reviewedAt: now,
      })
    }
    for (const { id } of [startsToday, backDatedToday, elsewhere]) {
      expect((await statusOf(id)).status).toBe("PENDING")
    }
    expect((await statusOf(approved.id)).status).toBe("APPROVED")

    // A second run finds nothing left to do.
    expect(await expireOverdueLeaveRequests(db, { now, firmId: f.firmId })).toEqual({
      rejected: 0,
    })
  })

  it("refuses to approve a request past its deadline, even before the sweep", async () => {
    const f = fixture!
    const past = (days: number) => new Date(Date.now() - days * 86_400_000)
    const overdue = await leave({ startDate: past(10), requestedAt: past(20) })

    const result = await approveLeave({ firmSlug: f.slug, id: overdue.id })

    expect(result).toMatchObject({
      ok: false,
      message: "Le délai de validation est dépassé : la demande est refusée automatiquement.",
    })
    // Nothing written: the refusal itself is the sweep's to store.
    expect((await statusOf(overdue.id)).status).toBe("PENDING")
    expect(await db.leaveBalance.count({ where: { employeeId: f.employeeId } })).toBe(0)
  })
})
