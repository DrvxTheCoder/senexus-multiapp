import "server-only"

import { Prisma } from "@prisma/client"

import { db } from "@/lib/db"
import {
  categoryLabel,
  conventionLabel,
  type ContractFormCatalog,
  type ConventionOption,
} from "@/lib/conventions"

/**
 * Reads over the conventions collectives.
 *
 * The catalogue is national and read in full (25 conventions, ~800
 * categories — a few dozen kilobytes); the browser filters it. Beside it, what
 * this firm has actually used: conventions and categories typed by hand
 * included, since the catalogue helps input and does not restrict it.
 */

/** What a screen needs to show and edit a contract's classification. */
export const CONTRACT_CLASSIFICATION_SELECT = {
  conventionName: true,
  categoryName: true,
  conventionCategory: {
    select: { id: true, monthlyMin: true, hourlyMin: true },
  },
} satisfies Prisma.ContractSelect

/**
 * The whole catalogue. Held for the life of the server process: it changes
 * only by migration, which ships with a deployment and so a restart.
 */
let catalogue: Promise<ConventionOption[]> | null = null

export function listConventions(): Promise<ConventionOption[]> {
  catalogue ??= db.convention
    .findMany({
      orderBy: [{ name: "asc" }, { year: "desc" }],
      select: {
        id: true,
        name: true,
        year: true,
        sector: true,
        categories: {
          // Up the grid, as the minimums climb (1A, 1B … 11), rather than by
          // college name: the source lists colleges alphabetically, which
          // puts "Agents de direction" before "Employés". `sortOrder`
          // (college, then category) settles equal minimums.
          orderBy: [{ monthlyMin: "asc" }, { sortOrder: "asc" }],
          select: {
            id: true,
            group: true,
            name: true,
            monthlyMin: true,
            hourlyMin: true,
          },
        },
      },
    })
    .catch((error: unknown) => {
      // Never cache a failure: the next caller retries.
      catalogue = null
      throw error
    })
  return catalogue
}

/** Convention names on this firm's contracts, most used first. */
async function usedConventions(firmId: string): Promise<string[]> {
  const rows = await db.$queryRaw<{ name: string }[]>(Prisma.sql`
    SELECT TRIM(c."conventionName") AS name
    FROM contracts c
    WHERE c."firmId" = ${firmId}
      AND c."conventionName" IS NOT NULL AND TRIM(c."conventionName") <> ''
    GROUP BY TRIM(c."conventionName")
    ORDER BY COUNT(*) DESC, name
    LIMIT 8
  `)
  return rows.map((row) => row.name)
}

/** Categories typed by hand in this firm (no catalogue link), so they are offered again. */
async function customCategories(
  firmId: string
): Promise<{ convention: string; category: string }[]> {
  const rows = await db.$queryRaw<
    { convention: string; category: string }[]
  >(Prisma.sql`
    SELECT COALESCE(TRIM(c."conventionName"), '') AS convention, TRIM(c."categoryName") AS category
    FROM contracts c
    WHERE c."firmId" = ${firmId}
      AND c."conventionCategoryId" IS NULL
      AND c."categoryName" IS NOT NULL AND TRIM(c."categoryName") <> ''
    GROUP BY 1, 2
    ORDER BY COUNT(*) DESC, 2
    LIMIT 200
  `)
  return rows
}

/**
 * Positions already in use in this firm — on contracts and on employee
 * records — most frequent first, so the field suggests what this firm calls
 * its jobs rather than a generic list.
 */
async function positionSuggestions(firmId: string): Promise<string[]> {
  const rows = await db.$queryRaw<{ label: string }[]>(Prisma.sql`
    SELECT label FROM (
      SELECT TRIM(c."position") AS label FROM contracts c
      WHERE c."firmId" = ${firmId} AND c."position" IS NOT NULL AND TRIM(c."position") <> ''
      UNION ALL
      SELECT TRIM(e."jobTitle") AS label FROM employees e
      WHERE e."firmId" = ${firmId} AND e."jobTitle" IS NOT NULL AND TRIM(e."jobTitle") <> ''
    ) used
    GROUP BY label
    ORDER BY COUNT(*) DESC, label
    LIMIT 60
  `)
  return rows.map((row) => row.label)
}

export async function contractFormCatalog(
  firmId: string
): Promise<ContractFormCatalog> {
  const [conventions, used, custom, positions] = await Promise.all([
    listConventions(),
    usedConventions(firmId),
    customCategories(firmId),
    positionSuggestions(firmId),
  ])
  return {
    conventions,
    usedConventions: used,
    customCategories: custom,
    positions,
  }
}

/**
 * The classification a contract stores, from what a form sent.
 *
 * A catalogue category id wins: the names are re-read from the catalogue, so a
 * tampered label cannot sit beside a real link. An unknown id is not an error —
 * the catalogue may have moved on since the form loaded — it simply falls back
 * to the typed names. Without an id, the names are stored as typed.
 */
export async function resolveClassification(
  tx: Prisma.TransactionClient,
  input: {
    conventionCategoryId?: string | null
    conventionName?: string | null
    categoryName?: string | null
  }
): Promise<{
  conventionCategoryId: string | null
  conventionName: string | null
  categoryName: string | null
}> {
  const typed = {
    conventionName: input.conventionName?.trim() || null,
    categoryName: input.categoryName?.trim() || null,
  }

  const id = input.conventionCategoryId?.trim()
  if (!id) return { conventionCategoryId: null, ...typed }

  const row = await tx.conventionCategory.findUnique({
    where: { id },
    select: {
      id: true,
      group: true,
      name: true,
      convention: { select: { name: true, year: true } },
    },
  })
  if (!row) return { conventionCategoryId: null, ...typed }

  return {
    conventionCategoryId: row.id,
    conventionName: conventionLabel(row.convention),
    categoryName: categoryLabel(row),
  }
}
