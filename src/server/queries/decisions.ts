import "server-only"

import { Prisma } from "@prisma/client"

import { db } from "@/lib/db"
import {
  DECISION_ACTIONS,
  type DecisionGroup,
} from "@/lib/forms/decision-schemas"
import type { FirmContext } from "@/server/auth/require-firm-access"
import {
  INTERIM_CEILING_DAYS,
  INTERIM_WARNING_DAYS,
} from "@/server/domain/interim-ceiling"
import { interimCeilingCte } from "@/server/queries/ceiling-sql"
import { CONTRACT_TYPE_LABELS } from "@/server/queries/contracts"
import { DOCUMENT_TYPE_LABELS } from "@/server/queries/documents"

/**
 * Q10 — the Décisions queue.
 *
 * Not an approvals inbox: everything demanding *this* caller's attention,
 * access-filtered by default like every other query. Scope for now is contracts
 * (ceiling breaches, expiries, missing visa), employees (incomplete records) and
 * documents (expired, unverified). Leaves and transfers join when those screens
 * land.
 *
 * Sorted by urgency, then by magnitude (§4.7): the furthest over the line is
 * the one that has been ignored longest.
 *
 * Items a manager marked as handled or postponed are left out here, in the one
 * resolver every count goes through — the page, the dashboard panel and the
 * sidebar bell can therefore never disagree.
 */

export type DecisionKind =
  | "ceiling-breach"
  | "ceiling-warning"
  | "contract-expiring"
  | "contract-unvised"
  | "employee-incomplete"
  | "document-expired"
  | "document-unverified"

/** What each kind knows beyond the person, for the columns and the drawer. */
export type DecisionFacts =
  | {
      kind: "ceiling-breach" | "ceiling-warning"
      usedDays: number
      client: string | null
      /** The current contract, which "Clôturer" ends. */
      contractId: string | null
    }
  | {
      kind: "contract-expiring"
      contractId: string
      contractType: string
      client: string | null
      endDate: string
      daysLeft: number
    }
  | {
      kind: "contract-unvised"
      contractId: string
      contractType: string
      client: string | null
      startDate: string
      waitingDays: number
    }
  | { kind: "employee-incomplete"; missing: string[] }
  | {
      kind: "document-expired" | "document-unverified"
      documentId: string
      documentType: string
      fileName: string
      /** Days since expiry, or since upload when awaiting verification. */
      days: number
    }

export type Decision = {
  id: string
  /**
   * What a "traité" or "reporté" is recorded against. It names the situation,
   * not only the record: a new contract, a different missing field or a breach
   * that follows a warning is a new key, so it comes back on its own.
   */
  key: string
  kind: DecisionKind
  group: DecisionGroup
  /** Group heading, as the dashboard shows it. */
  category: "Plafond légal" | "Contrat" | "Dossier" | "Document"
  title: string
  detail: string
  /** Days this has been outstanding. */
  ageDays: number
  /** Drives the secondary sort: days over, days left, days waiting. */
  magnitude: number
  tone: "alert" | "signal" | "muted"
  href: string
  employee: { id: string; name: string; matricule: string }
  facts: DecisionFacts
}

const DAY = 86_400_000
/** Generous: a count the page cannot show in full would be a count that lies. */
const PER_SOURCE = 500
const toNumber = (value: bigint | number | null | undefined): number =>
  value === null || value === undefined ? 0 : Number(value)

function employeeScope(ctx: FirmContext, alias: string): Prisma.Sql {
  if (ctx.assignedClientIds === null) return Prisma.empty
  if (ctx.assignedClientIds.length === 0) return Prisma.sql`AND false`
  return Prisma.sql`AND ${Prisma.raw(`${alias}."assignedClientId"`)} IN (${Prisma.join(
    ctx.assignedClientIds
  )})`
}

export async function listDecisions(
  ctx: FirmContext,
  limit = 60
): Promise<Decision[]> {
  const slug = ctx.firm.slug
  const now = Date.now()
  const decisions: Decision[] = []

  const hr = ctx.firm.modules.includes("hr")
  const documentsModule = ctx.firm.modules.includes("documents")

  if (hr) {
    /* ---- ceiling: breaches and near-breaches ---------------------------- */
    const ceilingRows = await db.$queryRaw<
      {
        id: string
        first_name: string
        last_name: string
        matricule: string
        used_days: bigint
        client_name: string | null
        contract_id: string | null
      }[]
    >(Prisma.sql`
      WITH ${interimCeilingCte(ctx.firmId)}
      SELECT
        e."id", e."firstName" AS first_name, e."lastName" AS last_name,
        e."matricule", cl.used_days, cli."name" AS client_name,
        cur."id" AS contract_id
      FROM employees e
      JOIN ceiling cl ON cl.employee_id = e."id"
      LEFT JOIN clients cli ON cli."id" = e."assignedClientId"
      LEFT JOIN LATERAL (
        SELECT c."id" FROM contracts c
        WHERE c."employeeId" = e."id" AND c."firmId" = ${ctx.firmId} AND c."status" = 'ACTIVE'
        ORDER BY c."startDate" DESC LIMIT 1
      ) cur ON true
      WHERE e."firmId" = ${ctx.firmId}
        AND e."status" = 'ACTIVE'
        AND cl.used_days >= ${INTERIM_WARNING_DAYS}
        ${employeeScope(ctx, "e")}
      ORDER BY cl.used_days DESC
      LIMIT ${PER_SOURCE}
    `)

    for (const row of ceilingRows) {
      const used = toNumber(row.used_days)
      const breach = used >= INTERIM_CEILING_DAYS
      const kind = breach ? "ceiling-breach" : "ceiling-warning"
      decisions.push({
        id: `ceiling-${row.id}`,
        // The current contract is part of the situation: handling a breach
        // does not hide the next contract signed on top of it.
        key: `${kind}:${row.id}:${row.contract_id ?? "none"}`,
        kind,
        group: "plafond",
        category: "Plafond légal",
        title: `${row.first_name} ${row.last_name}`,
        detail: breach
          ? `${used} j cumulés · dépassement de ${used - INTERIM_CEILING_DAYS} j`
          : `${used} j cumulés · ${INTERIM_CEILING_DAYS - used} j de marge`,
        ageDays: Math.max(0, used - (breach ? INTERIM_CEILING_DAYS : INTERIM_WARNING_DAYS)),
        magnitude: used,
        tone: breach ? "alert" : "signal",
        href: `/${slug}/hr/employees/${row.id}?tab=contrats`,
        employee: {
          id: row.id,
          name: `${row.first_name} ${row.last_name}`,
          matricule: row.matricule,
        },
        facts: { kind, usedDays: used, client: row.client_name, contractId: row.contract_id },
      })
    }

    /* ---- contracts: expiring inside their own alert threshold ----------- */
    const expiring = await db.contract.findMany({
      where: {
        firmId: ctx.firmId,
        status: "ACTIVE",
        endDate: { not: null, gte: new Date() },
        ...(ctx.assignedClientIds ? { clientId: { in: ctx.assignedClientIds } } : {}),
      },
      orderBy: { endDate: "asc" },
      take: PER_SOURCE,
      select: {
        id: true,
        type: true,
        endDate: true,
        alertThreshold: true,
        employee: {
          select: { id: true, firstName: true, lastName: true, matricule: true },
        },
        client: { select: { name: true } },
      },
    })

    for (const contract of expiring) {
      if (!contract.endDate) continue
      const daysLeft = Math.round((contract.endDate.getTime() - now) / DAY)
      // §6 — the stored threshold is authoritative, defaulting to 30.
      const threshold = contract.alertThreshold || 30
      if (daysLeft > threshold) continue
      const name = `${contract.employee.firstName} ${contract.employee.lastName}`
      const type = CONTRACT_TYPE_LABELS[contract.type] ?? contract.type

      decisions.push({
        id: `expiry-${contract.id}`,
        key: `contract-expiring:${contract.id}`,
        kind: "contract-expiring",
        group: "contrat",
        category: "Contrat",
        title: name,
        detail: `${type} · échéance dans ${daysLeft} j${
          contract.client ? ` · ${contract.client.name}` : ""
        }`,
        ageDays: threshold - daysLeft,
        magnitude: -daysLeft,
        tone: daysLeft <= 7 ? "alert" : "signal",
        href: `/${slug}/hr/employees/${contract.employee.id}?tab=contrats`,
        employee: {
          id: contract.employee.id,
          name,
          matricule: contract.employee.matricule,
        },
        facts: {
          kind: "contract-expiring",
          contractId: contract.id,
          contractType: type,
          client: contract.client?.name ?? null,
          endDate: contract.endDate.toISOString(),
          daysLeft,
        },
      })
    }

    /* ---- contracts awaiting the labour inspectorate visa ---------------- */
    const unvised = await db.contract.findMany({
      where: {
        firmId: ctx.firmId,
        status: "ACTIVE",
        isVise: false,
        ...(ctx.assignedClientIds ? { clientId: { in: ctx.assignedClientIds } } : {}),
      },
      orderBy: { startDate: "asc" },
      take: PER_SOURCE,
      select: {
        id: true,
        type: true,
        startDate: true,
        employee: {
          select: { id: true, firstName: true, lastName: true, matricule: true },
        },
        client: { select: { name: true } },
      },
    })

    for (const contract of unvised) {
      const age = Math.max(0, Math.round((now - contract.startDate.getTime()) / DAY))
      const name = `${contract.employee.firstName} ${contract.employee.lastName}`
      const type = CONTRACT_TYPE_LABELS[contract.type] ?? contract.type
      decisions.push({
        id: `visa-${contract.id}`,
        key: `contract-unvised:${contract.id}`,
        kind: "contract-unvised",
        group: "contrat",
        category: "Contrat",
        title: name,
        detail: `${type} · visa de l'inspection du travail en attente depuis ${age} j`,
        ageDays: age,
        magnitude: age,
        tone: age > 60 ? "signal" : "muted",
        href: `/${slug}/hr/employees/${contract.employee.id}?tab=contrats`,
        employee: {
          id: contract.employee.id,
          name,
          matricule: contract.employee.matricule,
        },
        facts: {
          kind: "contract-unvised",
          contractId: contract.id,
          contractType: type,
          client: contract.client?.name ?? null,
          startDate: contract.startDate.toISOString(),
          waitingDays: age,
        },
      })
    }

    /* ---- incomplete employee records ------------------------------------ */
    const incomplete = await db.employee.findMany({
      where: {
        firmId: ctx.firmId,
        status: "ACTIVE",
        ...(ctx.assignedClientIds
          ? { assignedClientId: { in: ctx.assignedClientIds } }
          : {}),
        OR: [{ cni: null }, { cni: "" }, { AND: [{ phone: null }, { email: null }] }],
      },
      orderBy: { hireDate: "asc" },
      take: PER_SOURCE,
      select: {
        id: true,
        firstName: true,
        lastName: true,
        matricule: true,
        cni: true,
        phone: true,
        email: true,
        hireDate: true,
      },
    })

    for (const employee of incomplete) {
      const missing: string[] = []
      if (!employee.cni) missing.push("CNI")
      if (!employee.phone && !employee.email) missing.push("Téléphone ou email")
      const name = `${employee.firstName} ${employee.lastName}`
      const age = Math.round((now - employee.hireDate.getTime()) / DAY)

      decisions.push({
        id: `record-${employee.id}`,
        key: `employee-incomplete:${employee.id}:${missing.join("+")}`,
        kind: "employee-incomplete",
        group: "dossier",
        category: "Dossier",
        title: name,
        detail: `${missing.join(" et ")} manquant${missing.length > 1 ? "s" : ""} · ${employee.matricule}`,
        ageDays: age,
        magnitude: age,
        tone: "signal",
        href: `/${slug}/hr/employees/${employee.id}`,
        employee: { id: employee.id, name, matricule: employee.matricule },
        facts: { kind: "employee-incomplete", missing },
      })
    }
  }

  /* ---- documents -------------------------------------------------------- */
  if (documentsModule) {
    const documents = await db.employeeDocument.findMany({
      where: {
        firmId: ctx.firmId,
        ...(ctx.assignedClientIds
          ? { employee: { assignedClientId: { in: ctx.assignedClientIds } } }
          : {}),
        OR: [
          { expiryDate: { not: null, lt: new Date() } },
          { isVerified: false },
        ],
      },
      orderBy: [{ expiryDate: "asc" }, { createdAt: "asc" }],
      take: PER_SOURCE,
      select: {
        id: true,
        documentType: true,
        fileName: true,
        expiryDate: true,
        createdAt: true,
        employee: {
          select: { id: true, firstName: true, lastName: true, matricule: true },
        },
      },
    })

    for (const document of documents) {
      const expired = document.expiryDate !== null && document.expiryDate < new Date()
      const kind = expired ? "document-expired" : "document-unverified"
      const days = Math.max(
        0,
        Math.round(
          (now - (expired ? document.expiryDate!.getTime() : document.createdAt.getTime())) /
            DAY
        )
      )
      const type = DOCUMENT_TYPE_LABELS[document.documentType] ?? document.documentType
      const name = `${document.employee.firstName} ${document.employee.lastName}`

      decisions.push({
        id: `doc-${document.id}`,
        key: `${kind}:${document.id}`,
        kind,
        group: "document",
        category: "Document",
        title: name,
        detail: expired
          ? `${type} expiré depuis ${days} j`
          : `${type} en attente de vérification`,
        ageDays: days,
        magnitude: days,
        tone: expired ? "alert" : "muted",
        href: `/${slug}/hr/employees/${document.employee.id}?tab=documents`,
        employee: {
          id: document.employee.id,
          name,
          matricule: document.employee.matricule,
        },
        facts: {
          kind,
          documentId: document.id,
          documentType: type,
          fileName: document.fileName,
          days,
        },
      })
    }
  }

  const hidden = await hiddenDecisionKeys(ctx.firmId, now)
  const open = decisions.filter((decision) => !hidden.has(decision.key))

  // Alert before warning before note, then the largest magnitude first.
  const toneRank = { alert: 0, signal: 1, muted: 2 } as const
  open.sort(
    (a, b) => toneRank[a.tone] - toneRank[b.tone] || b.magnitude - a.magnitude
  )

  return open.slice(0, limit)
}

export async function countDecisions(ctx: FirmContext): Promise<number> {
  const decisions = await listDecisions(ctx, 5000)
  return decisions.length
}

/**
 * The keys currently out of the queue.
 *
 * Read from the audit log rather than a table of its own: the schema is
 * frozen, and a "traité" or "reporté" is an audited event anyway. The latest
 * entry per key wins — handled, postponed until a date, or put back.
 */
async function hiddenDecisionKeys(firmId: string, now: number): Promise<Set<string>> {
  const rows = await db.auditLog.findMany({
    where: {
      firmId,
      entity: "DECISION",
      action: { in: Object.values(DECISION_ACTIONS) },
      createdAt: { gte: new Date(now - 400 * DAY) },
    },
    orderBy: { createdAt: "desc" },
    select: { entityId: true, action: true, metadata: true },
  })

  const hidden = new Set<string>()
  const seen = new Set<string>()
  for (const row of rows) {
    if (seen.has(row.entityId)) continue
    seen.add(row.entityId)

    if (row.action === DECISION_ACTIONS.done) {
      hidden.add(row.entityId)
    } else if (row.action === DECISION_ACTIONS.snooze) {
      const until = (row.metadata as { until?: string } | null)?.until
      if (until && new Date(until).getTime() > now) hidden.add(row.entityId)
    }
  }
  return hidden
}
