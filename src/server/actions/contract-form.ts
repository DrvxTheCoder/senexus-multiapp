"use server"

import type { CeilingPreview } from "@/lib/contract-period"
import type { ContractFormCatalog } from "@/lib/conventions"
import { db } from "@/lib/db"
import {
  requireFirmAccess,
  requireModule,
} from "@/server/auth/require-firm-access"
import { contractedPeriods } from "@/server/domain/interim-ceiling"
import { contractFormCatalog } from "@/server/queries/conventions"
import { employeeCeiling } from "@/server/queries/employee-ceiling"

/**
 * Reads behind the contract and employee forms.
 *
 * Actions rather than page props: the conventions catalogue is a few dozen
 * kilobytes that only a form uses, so it is fetched when a form first opens
 * instead of riding along with every list page that *could* open one. Like the
 * command palette's search, these are firm-scoped reads, so the action gets the
 * caller's access check for free.
 */

export async function loadContractFormCatalog(
  firmSlug: string
): Promise<ContractFormCatalog> {
  const ctx = await requireFirmAccess(firmSlug)
  requireModule(ctx, "hr")
  return contractFormCatalog(ctx.firmId)
}

/**
 * Where an employee stands against the interim ceiling, as the contract write
 * will judge it. `null` when the employee is not visible to the caller.
 *
 * `excludeContractId` is the contract being edited: its own days are not
 * counted against it, exactly as `updateContract` does.
 *
 * The signed interim periods come with the totals, so the form can count the
 * days a new contract *adds* (overlaps once, as the write does) and say how far
 * the signed contracts already run.
 */
export async function previewInterimCeiling(
  firmSlug: string,
  employeeId: string,
  excludeContractId?: string
): Promise<CeilingPreview | null> {
  const ctx = await requireFirmAccess(firmSlug)
  requireModule(ctx, "hr")

  const employee = await db.employee.findFirst({
    where: {
      id: employeeId,
      firmId: ctx.firmId,
      ...(ctx.assignedClientIds
        ? { assignedClientId: { in: ctx.assignedClientIds } }
        : {}),
    },
    select: { id: true },
  })
  if (!employee) return null

  const ceiling = await employeeCeiling(
    db,
    ctx.firmId,
    employee.id,
    "INTERIM",
    excludeContractId
  )
  const now = new Date()
  const iso = (date: Date) => date.toISOString().slice(0, 10)
  return {
    usedDays: ceiling.usedDays,
    projectedDays: ceiling.projectedDays,
    periods: contractedPeriods(ceiling.history, now)
      .map((period) => ({ start: iso(period.start), end: iso(period.end) }))
      .sort((a, b) => a.start.localeCompare(b.start)),
  }
}
