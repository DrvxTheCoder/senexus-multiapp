import "server-only"

import type { ContractType, Prisma } from "@prisma/client"

import { computeCeiling } from "@/server/domain/interim-ceiling"

/**
 * The ceiling for one employee, from their whole history in this firm.
 *
 * The single place a write path asks the question, shared by the contract
 * writes and by the form's live preview: the gauge a user sees while filling
 * the form and the refusal they would get on submit come from the same call,
 * so they cannot disagree.
 *
 * `excludeContractId` leaves the contract being edited out of the count, so
 * changing its dates is judged against everything *else* rather than against
 * itself.
 */
export async function employeeCeiling(
  tx: Prisma.TransactionClient,
  firmId: string,
  employeeId: string,
  type: ContractType,
  excludeContractId?: string
) {
  const history = await tx.contract.findMany({
    where: {
      firmId,
      employeeId,
      ...(excludeContractId ? { NOT: { id: excludeContractId } } : {}),
    },
    select: { startDate: true, endDate: true, type: true },
  })
  // The periods come back with the result: the contract writes ask how many
  // days a proposal *adds* (`addedDays`), and the form's preview draws them.
  return { ...computeCeiling(history, type, new Date()), history }
}
