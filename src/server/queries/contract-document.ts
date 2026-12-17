import "server-only"

import { readContractDocumentSettings } from "@/lib/contract-document-settings"
import { db } from "@/lib/db"
import type { FirmContext } from "@/server/auth/require-firm-access"
import { HR_MODULE_SLUG } from "@/server/domain/matricule"
import { clientScopeWhere } from "@/server/queries/scope"

/**
 * Everything the printed contract reads, in one round trip.
 *
 * Scoped like every other resolver: the firm from the context, never from the
 * request, and the client restriction of a responsable applied in the where —
 * a contract they cannot see in the list is a 404 here, not a PDF.
 */
export async function contractDocument(ctx: FirmContext, contractId: string) {
  const row = await db.contract.findFirst({
    where: {
      id: contractId,
      firmId: ctx.firmId,
      ...clientScopeWhere(ctx, "clientId"),
    },
    select: {
      id: true,
      type: true,
      status: true,
      startDate: true,
      endDate: true,
      position: true,
      salary: true,
      trialPeriodEnd: true,
      conventionName: true,
      categoryName: true,
      createdAt: true,
      client: { select: { name: true, address: true } },
      employee: {
        select: {
          firstName: true,
          lastName: true,
          matricule: true,
          gender: true,
          dateOfBirth: true,
          placeOfBirth: true,
          maritalStatus: true,
          fatherName: true,
          motherName: true,
          address: true,
          nationality: true,
          cni: true,
          jobTitle: true,
        },
      },
      firm: {
        select: {
          name: true,
          themeColor: true,
          logo: true,
          letterhead: true,
          stamp: true,
          firmModules: {
            where: { module: { slug: HR_MODULE_SLUG } },
            select: { settings: true },
            take: 1,
          },
        },
      },
    },
  })
  if (!row) return null

  const { firmModules, ...firm } = row.firm
  return {
    ...row,
    salary: row.salary === null ? null : Number(row.salary),
    firm,
    settings: readContractDocumentSettings(firmModules[0]?.settings),
  }
}

export type ContractDocument = NonNullable<
  Awaited<ReturnType<typeof contractDocument>>
>
