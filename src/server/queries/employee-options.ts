import "server-only"

import { Prisma } from "@prisma/client"

import { db } from "@/lib/db"
import type { EmployeePickerOption } from "@/lib/employee-picker"
import type { FirmContext } from "@/server/auth/require-firm-access"
import { interimCeilingCte } from "@/server/queries/ceiling-sql"

/**
 * The people a form may pick from: active or on leave, in the caller's client
 * scope (a responsable writes only for their own portfolio), sorted by last
 * name.
 *
 * `withInterimDays` adds each person's cumulative interim days from the shared
 * ceiling CTE, so the contract picker can flag who is near the limit before
 * they are chosen. One extra join, not one query per person.
 */
export async function listEmployeeOptions(
  ctx: FirmContext,
  { withInterimDays = false }: { withInterimDays?: boolean } = {}
): Promise<EmployeePickerOption[]> {
  const employees = await db.employee.findMany({
    where: {
      firmId: ctx.firmId,
      status: { in: ["ACTIVE", "ON_LEAVE"] },
      ...(ctx.assignedClientIds
        ? { assignedClientId: { in: ctx.assignedClientIds } }
        : {}),
    },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      matricule: true,
      jobTitle: true,
    },
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    take: 2000,
  })

  let interimDays = new Map<string, number>()
  if (withInterimDays && employees.length > 0) {
    const rows = await db.$queryRaw<
      { employee_id: string; used_days: bigint | number }[]
    >(
      Prisma.sql`
        WITH ${interimCeilingCte(ctx.firmId)}
        SELECT employee_id, used_days FROM ceiling
      `
    )
    interimDays = new Map(
      rows.map((row) => [row.employee_id, Number(row.used_days)])
    )
  }

  return employees.map((employee) => ({
    id: employee.id,
    name: `${employee.firstName} ${employee.lastName}`,
    matricule: employee.matricule,
    jobTitle: employee.jobTitle,
    interimDays: withInterimDays
      ? (interimDays.get(employee.id) ?? null)
      : undefined,
  }))
}
