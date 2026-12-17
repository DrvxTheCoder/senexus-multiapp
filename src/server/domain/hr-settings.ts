import "server-only"

import { cache } from "react"
import type { Prisma } from "@prisma/client"

import {
  readContractDocumentSettings,
  type ContractDocumentSettings,
} from "@/lib/contract-document-settings"
import { db } from "@/lib/db"
import { HR_MODULE_SLUG } from "@/server/domain/matricule"

/**
 * Per-firm HR settings, kept in `FirmModule.settings` on the firm's HR row —
 * the schema's own JSON extension point, and where the matricule prefix
 * already lives. The schema is frozen, so a firm-level default goes here
 * rather than into a new column.
 */

/** What a contract's alert threshold starts at when the firm has set nothing. */
export const DEFAULT_ALERT_THRESHOLD = 30

type HrSettings = { matriculePrefix?: unknown; alertThreshold?: unknown }

function parseThreshold(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 365
    ? value
    : DEFAULT_ALERT_THRESHOLD
}

/** The firm's default alert threshold for new contracts. Cached per request. */
export const defaultAlertThresholdFor = cache(async (firmId: string): Promise<number> => {
  const row = await db.firmModule.findFirst({
    where: { firmId, module: { slug: HR_MODULE_SLUG } },
    select: { settings: true },
  })
  return parseThreshold((row?.settings as HrSettings | null)?.alertThreshold)
})

/** Reads both HR settings from an already-fetched `settings` value. */
export function readHrSettings(settings: unknown): {
  matriculePrefix: string
  alertThreshold: number
} {
  const value = settings as HrSettings | null
  return {
    matriculePrefix:
      typeof value?.matriculePrefix === "string" ? value.matriculePrefix : "",
    alertThreshold: parseThreshold(value?.alertThreshold),
  }
}

/**
 * Stores the default threshold on the HR row. Returns false when the firm has
 * no HR row, which the caller reports: there is nothing to default without HR.
 */
export async function writeDefaultAlertThreshold(
  tx: Prisma.TransactionClient,
  firmId: string,
  days: number
): Promise<boolean> {
  const row = await tx.firmModule.findFirst({
    where: { firmId, module: { slug: HR_MODULE_SLUG } },
    select: { id: true, settings: true },
  })
  if (!row) return false

  await tx.firmModule.update({
    where: { id: row.id },
    data: {
      settings: {
        ...((row.settings as Record<string, unknown> | null) ?? {}),
        alertThreshold: days,
      } as Prisma.InputJsonObject,
    },
  })
  return true
}

/**
 * Replaces the contract export's employer block on the HR row. Same contract
 * as `writeDefaultAlertThreshold`: `stored: false` when the firm has no HR row.
 *
 * Returns the previous signature URL so the caller can delete the blob once
 * the transaction has committed.
 */
export async function writeContractDocumentSettings(
  tx: Prisma.TransactionClient,
  firmId: string,
  value: ContractDocumentSettings
): Promise<
  { stored: false } | { stored: true; previousSignature: string | null }
> {
  const row = await tx.firmModule.findFirst({
    where: { firmId, module: { slug: HR_MODULE_SLUG } },
    select: { id: true, settings: true },
  })
  if (!row) return { stored: false }

  const previous = readContractDocumentSettings(row.settings)
  await tx.firmModule.update({
    where: { id: row.id },
    data: {
      settings: {
        ...((row.settings as Record<string, unknown> | null) ?? {}),
        contractDocument: value,
      } as Prisma.InputJsonObject,
    },
  })
  return { stored: true, previousSignature: previous.signature }
}
