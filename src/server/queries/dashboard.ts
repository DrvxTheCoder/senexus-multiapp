import "server-only"

import { cache } from "react"
import { Prisma } from "@prisma/client"

import { db } from "@/lib/db"
import {
  CEILING_BUCKETS,
  type CeilingBucketKey,
} from "@/lib/ceiling-buckets"
import { PERIOD_SPECS, type DashboardPeriod } from "@/lib/dashboard-period"
import type { FirmContext } from "@/server/auth/require-firm-access"
import {
  INTERIM_CEILING_DAYS,
  INTERIM_WARNING_DAYS,
} from "@/server/domain/interim-ceiling"
import { interimCeilingCte } from "@/server/queries/ceiling-sql"

/**
 * §5.3 — the dashboard.
 *
 * Every number here is a SQL aggregate. **The dashboard must not fetch rows**:
 * the old one pulled the employee table and counted in JavaScript, which is why
 * it got slower every month. Each panel is an independent function so the page
 * can stream them in parallel behind their own Suspense boundaries.
 *
 * Figures that appear in more than one panel come from **one** function,
 * wrapped in React's `cache` so it runs once per request however many panels
 * read it: the headcount on the KPI strip, the last point of the trend and the
 * total of the client donut are the same population by construction, and the
 * ceiling gauge, its bucket bars and the client matrix are one query.
 *
 * All of them are firm-scoped and role-scoped: a responsable sees a dashboard
 * of their own portfolio, not a blurred version of the firm's.
 */

const toNumber = (value: bigint | number | string | null | undefined): number =>
  value === null || value === undefined ? 0 : Number(value)

/** The caller's client restriction, as a fragment on the employees table. */
function employeeScope(ctx: FirmContext, alias = "e"): Prisma.Sql {
  if (ctx.assignedClientIds === null) return Prisma.empty
  if (ctx.assignedClientIds.length === 0) return Prisma.sql`AND false`
  return Prisma.sql`AND ${Prisma.raw(`${alias}."assignedClientId"`)} IN (${Prisma.join(
    ctx.assignedClientIds
  )})`
}

function contractScope(ctx: FirmContext, alias = "c"): Prisma.Sql {
  if (ctx.assignedClientIds === null) return Prisma.empty
  if (ctx.assignedClientIds.length === 0) return Prisma.sql`AND false`
  return Prisma.sql`AND ${Prisma.raw(`${alias}."clientId"`)} IN (${Prisma.join(
    ctx.assignedClientIds
  )})`
}

/**
 * One row per point of the period's time series: `start_at`, `end_at` and
 * `is_last`. The unit and count come from a fixed table, never from input, so
 * `Prisma.raw` here carries no user data.
 */
function bucketsCte(period: DashboardPeriod): Prisma.Sql {
  const spec = PERIOD_SPECS[period]
  const step = Prisma.raw(`INTERVAL '1 ${spec.unit}'`)
  const back = Prisma.raw(`INTERVAL '${spec.points - 1} ${spec.unit}s'`)
  const unit = Prisma.raw(`'${spec.unit}'`)
  return Prisma.sql`
    buckets AS (
      SELECT
        s AS start_at,
        s + ${step} AS end_at,
        s = date_trunc(${unit}, now()) AS is_last
      FROM generate_series(
        date_trunc(${unit}, now()) - ${back},
        date_trunc(${unit}, now()),
        ${step}
      ) s
    )
  `
}

/**
 * Whether employee `e` was on the books at the end of bucket `b`.
 *
 * Reconstructed from hire dates rather than stored anywhere — the schema has no
 * headcount history table and §1.1 forbids adding one. `updatedAt` is the only
 * available proxy for a termination date, which is honest but approximate for
 * anyone edited after leaving. The last bucket is "today" and is exactly the
 * KPI's population: every ACTIVE employee, whatever their hire date.
 */
const onBooksAtBucketEnd = Prisma.sql`
  (
    (b.is_last AND e."status" = 'ACTIVE')
    OR (
      NOT b.is_last
      AND e."hireDate" < b.end_at
      AND (
        e."status" = 'ACTIVE'
        OR (e."status" = 'TERMINATED' AND e."updatedAt" >= b.end_at)
      )
    )
  )
`

/* ==========================================================================
 * KPI strip
 * ========================================================================== */

export type DashboardKpis = {
  headcount: number
  /** Net change over the selected period. */
  headcountDelta: number
  expiringSoon: number
  expiringDelta: number
  monthlyPayroll: number
  overCeiling: number
  atRisk: number
}

export const getKpis = cache(async function getKpis(
  ctx: FirmContext,
  period: DashboardPeriod
): Promise<DashboardKpis> {
  const days = PERIOD_SPECS[period].days
  const window = Prisma.raw(`INTERVAL '${days} days'`)
  const [row] = await db.$queryRaw<
    {
      headcount: bigint
      hired: bigint
      departed: bigint
      payroll: string | null
      expiring_30: bigint
      expiring_90: bigint
      over_ceiling: bigint
      at_risk: bigint
    }[]
  >(Prisma.sql`
    WITH ${interimCeilingCte(ctx.firmId)}
    SELECT
      COUNT(*) FILTER (WHERE e."status" = 'ACTIVE') AS headcount,
      COUNT(*) FILTER (
        WHERE e."status" = 'ACTIVE' AND e."hireDate" >= now() - ${window}
      ) AS hired,
      COUNT(*) FILTER (
        WHERE e."status" = 'TERMINATED' AND e."updatedAt" >= now() - ${window}
      ) AS departed,
      COALESCE(SUM(e."netSalary") FILTER (WHERE e."status" = 'ACTIVE'), 0) AS payroll,
      COUNT(*) FILTER (
        WHERE cur."endDate" IS NOT NULL
          AND cur."endDate" BETWEEN now() AND now() + INTERVAL '30 days'
      ) AS expiring_30,
      COUNT(*) FILTER (
        WHERE cur."endDate" IS NOT NULL
          AND cur."endDate" BETWEEN now() AND now() + INTERVAL '90 days'
      ) AS expiring_90,
      COUNT(*) FILTER (
        WHERE cur."type" = 'INTERIM' AND COALESCE(cl.used_days, 0) >= ${INTERIM_CEILING_DAYS}
      ) AS over_ceiling,
      COUNT(*) FILTER (
        WHERE cur."type" = 'INTERIM'
          AND COALESCE(cl.used_days, 0) >= ${INTERIM_WARNING_DAYS}
          AND COALESCE(cl.used_days, 0) < ${INTERIM_CEILING_DAYS}
      ) AS at_risk
    FROM employees e
    LEFT JOIN ceiling cl ON cl.employee_id = e."id"
    LEFT JOIN LATERAL (
      SELECT c."type", c."endDate"
      FROM contracts c
      WHERE c."employeeId" = e."id" AND c."firmId" = ${ctx.firmId} AND c."status" = 'ACTIVE'
      ORDER BY c."startDate" DESC
      LIMIT 1
    ) cur ON true
    WHERE e."firmId" = ${ctx.firmId}
    ${employeeScope(ctx)}
  `)

  return {
    headcount: toNumber(row?.headcount),
    headcountDelta: toNumber(row?.hired) - toNumber(row?.departed),
    expiringSoon: toNumber(row?.expiring_90),
    expiringDelta: toNumber(row?.expiring_30),
    monthlyPayroll: toNumber(row?.payroll),
    overCeiling: toNumber(row?.over_ceiling),
    atRisk: toNumber(row?.at_risk),
  }
})

/* ==========================================================================
 * Headcount over the period
 * ========================================================================== */

export type HeadcountPoint = {
  /** Start of the day, week or month this point covers. */
  start: Date
  /** On the books at the end of the bucket; today for the last one. */
  headcount: number
  hired: number
  left: number
}

export const getHeadcountTrend = cache(async function getHeadcountTrend(
  ctx: FirmContext,
  period: DashboardPeriod
): Promise<HeadcountPoint[]> {
  const rows = await db.$queryRaw<
    { start_at: Date; headcount: bigint; hired: bigint; departed: bigint }[]
  >(Prisma.sql`
    WITH ${bucketsCte(period)}
    SELECT
      b.start_at,
      COUNT(e."id") FILTER (WHERE ${onBooksAtBucketEnd}) AS headcount,
      COUNT(e."id") FILTER (
        WHERE e."hireDate" >= b.start_at AND e."hireDate" < b.end_at
      ) AS hired,
      COUNT(e."id") FILTER (
        WHERE e."status" = 'TERMINATED'
          AND e."updatedAt" >= b.start_at
          AND e."updatedAt" < b.end_at
      ) AS departed
    FROM buckets b
    LEFT JOIN employees e
      ON e."firmId" = ${ctx.firmId}
      ${employeeScope(ctx)}
    GROUP BY b.start_at, b.end_at, b.is_last
    ORDER BY b.start_at
  `)

  return rows.map((row) => ({
    start: row.start_at,
    headcount: toNumber(row.headcount),
    hired: toNumber(row.hired),
    left: toNumber(row.departed),
  }))
})

/* ==========================================================================
 * Contract type mix, and three facts about it
 * ========================================================================== */

export type TypeMix = { type: string; count: number }

export async function getContractMix(ctx: FirmContext): Promise<TypeMix[]> {
  const rows = await db.$queryRaw<{ type: string; count: bigint }[]>(Prisma.sql`
    SELECT c."type"::text AS type, COUNT(*) AS count
    FROM contracts c
    WHERE c."firmId" = ${ctx.firmId} AND c."status" = 'ACTIVE'
    ${contractScope(ctx)}
    GROUP BY 1
    ORDER BY count DESC
  `)

  return rows.map((row) => ({ type: row.type, count: toNumber(row.count) }))
}

export type ContractFacts = {
  /** Average planned length of an active interim contract, in months; null without data. */
  avgInterimMonths: number | null
  /** Share of contracts ended over the last 12 months that were renewed; null without data. */
  renewalRate: number | null
  /** Contracts created since the first of the month. */
  signedThisMonth: number
}

export async function getContractFacts(ctx: FirmContext): Promise<ContractFacts> {
  const [row] = await db.$queryRaw<
    {
      avg_interim_days: string | null
      ended: bigint
      renewed: bigint
      signed: bigint
    }[]
  >(Prisma.sql`
    SELECT
      AVG(EXTRACT(EPOCH FROM (c."endDate" - c."startDate")) / 86400) FILTER (
        WHERE c."status" = 'ACTIVE' AND c."type" = 'INTERIM' AND c."endDate" IS NOT NULL
      ) AS avg_interim_days,
      COUNT(*) FILTER (
        WHERE c."endDate" >= now() - INTERVAL '365 days' AND c."endDate" < now()
      ) AS ended,
      COUNT(*) FILTER (
        WHERE c."endDate" >= now() - INTERVAL '365 days' AND c."endDate" < now()
          AND (
            c."status" = 'RENEWED'
            OR EXISTS (SELECT 1 FROM contracts r WHERE r."renewedFromId" = c."id")
          )
      ) AS renewed,
      COUNT(*) FILTER (WHERE c."createdAt" >= date_trunc('month', now())) AS signed
    FROM contracts c
    WHERE c."firmId" = ${ctx.firmId}
    ${contractScope(ctx)}
  `)

  const avgDays = row?.avg_interim_days === null ? null : Number(row?.avg_interim_days)
  const ended = toNumber(row?.ended)

  return {
    avgInterimMonths: avgDays === null || Number.isNaN(avgDays) ? null : avgDays / 30.44,
    renewalRate: ended === 0 ? null : toNumber(row?.renewed) / ended,
    signedThisMonth: toNumber(row?.signed),
  }
}

/* ==========================================================================
 * Contract end dates, day by day, next 26 weeks
 * ========================================================================== */

export type ExpiryDay = { day: string; total: number; interim: number }

export type ExpiryCalendar = {
  /** Monday of the current week, `yyyy-mm-dd`. */
  start: string
  weeks: number
  /** Only days with at least one end date. */
  days: ExpiryDay[]
}

export const getExpiryCalendar = cache(async function getExpiryCalendar(
  ctx: FirmContext
): Promise<ExpiryCalendar> {
  const weeks = 26
  const rows = await db.$queryRaw<
    { day: string; start: string; total: bigint; interim: bigint }[]
  >(Prisma.sql`
    SELECT
      to_char(c."endDate"::date, 'YYYY-MM-DD') AS day,
      to_char(date_trunc('week', now())::date, 'YYYY-MM-DD') AS start,
      COUNT(*) AS total,
      COUNT(*) FILTER (WHERE c."type" = 'INTERIM') AS interim
    FROM contracts c
    WHERE c."firmId" = ${ctx.firmId}
      AND c."status" = 'ACTIVE'
      AND c."endDate" >= date_trunc('week', now())
      AND c."endDate" < date_trunc('week', now()) + INTERVAL '182 days'
      ${contractScope(ctx)}
    GROUP BY 1, 2
    ORDER BY 1
  `)

  const [{ start }] = rows.length
    ? rows
    : await db.$queryRaw<{ start: string }[]>(
        Prisma.sql`SELECT to_char(date_trunc('week', now())::date, 'YYYY-MM-DD') AS start`
      )

  return {
    start,
    weeks,
    days: rows.map((row) => ({
      day: row.day,
      total: toNumber(row.total),
      interim: toNumber(row.interim),
    })),
  }
})

/* ==========================================================================
 * Exposure to the legal ceiling — buckets, and the same buckets by client
 * ========================================================================== */

export type CeilingClientRow = {
  /** null for interim staff with no assigned client. */
  id: string | null
  name: string
  counts: Record<CeilingBucketKey, number>
  total: number
}

export type CeilingDistribution = {
  counts: Record<CeilingBucketKey, number>
  /** Interim headcount: every employee whose current contract is interim. */
  total: number
  /** Every client with interim staff, largest first. */
  clients: CeilingClientRow[]
}

const emptyCounts = (): Record<CeilingBucketKey, number> =>
  Object.fromEntries(CEILING_BUCKETS.map((bucket) => [bucket.key, 0])) as Record<
    CeilingBucketKey,
    number
  >

/** `CASE WHEN used >= 730 THEN 'over' …`, generated from the one bucket table. */
const bucketCase = Prisma.sql`CASE ${Prisma.join(
  [...CEILING_BUCKETS]
    .reverse()
    .map((bucket) => Prisma.sql`WHEN p.used >= ${bucket.min} THEN ${bucket.key}`),
  " "
)} END`

/**
 * The population is the KPI's: every employee whose current active contract is
 * interim, with no worked days counting as zero. So the breach bucket here is
 * the "Dépassements 730 j" tile, exactly.
 */
export const getCeilingDistribution = cache(async function getCeilingDistribution(
  ctx: FirmContext
): Promise<CeilingDistribution> {
  const rows = await db.$queryRaw<
    { client_id: string | null; client_name: string | null; bucket: CeilingBucketKey; count: bigint }[]
  >(Prisma.sql`
    WITH ${interimCeilingCte(ctx.firmId)},
    pop AS (
      SELECT e."assignedClientId" AS client_id, COALESCE(cl.used_days, 0) AS used
      FROM employees e
      LEFT JOIN ceiling cl ON cl.employee_id = e."id"
      JOIN LATERAL (
        SELECT c."type"
        FROM contracts c
        WHERE c."employeeId" = e."id" AND c."firmId" = ${ctx.firmId} AND c."status" = 'ACTIVE'
        ORDER BY c."startDate" DESC
        LIMIT 1
      ) cur ON cur."type" = 'INTERIM'
      WHERE e."firmId" = ${ctx.firmId}
      ${employeeScope(ctx)}
    )
    SELECT p.client_id, cli."name" AS client_name, ${bucketCase} AS bucket, COUNT(*) AS count
    FROM pop p
    LEFT JOIN clients cli ON cli."id" = p.client_id
    GROUP BY 1, 2, 3
  `)

  const counts = emptyCounts()
  const byClient = new Map<string, CeilingClientRow>()
  for (const row of rows) {
    const n = toNumber(row.count)
    counts[row.bucket] += n
    const key = row.client_id ?? ""
    let entry = byClient.get(key)
    if (!entry) {
      entry = {
        id: row.client_id,
        name: row.client_name ?? "Sans client",
        counts: emptyCounts(),
        total: 0,
      }
      byClient.set(key, entry)
    }
    entry.counts[row.bucket] += n
    entry.total += n
  }

  const clients = [...byClient.values()].sort((a, b) => b.total - a.total)
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0)
  return { counts, total, clients }
})

/* ==========================================================================
 * Headcount by client, with each client's series over the period
 * ========================================================================== */

export type ClientPlacement = {
  /** A client id, "others" for the tail, or "none" for unplaced staff. */
  id: string
  name: string
  placed: number
  share: number
  /** On the books for this client at each point of the period. */
  trend: number[]
}

/** Clients shown by name; the rest fold into one "Autres clients" row. */
const NAMED_CLIENTS = 6

export const getPlacementsByClient = cache(async function getPlacementsByClient(
  ctx: FirmContext,
  period: DashboardPeriod
): Promise<ClientPlacement[]> {
  const rows = await db.$queryRaw<
    { start_at: Date; is_last: boolean; client_id: string | null; client_name: string | null; headcount: bigint }[]
  >(Prisma.sql`
    WITH ${bucketsCte(period)}
    SELECT b.start_at, b.is_last, e."assignedClientId" AS client_id, cli."name" AS client_name,
      COUNT(e."id") FILTER (WHERE ${onBooksAtBucketEnd}) AS headcount
    FROM buckets b
    JOIN employees e
      ON e."firmId" = ${ctx.firmId}
      ${employeeScope(ctx)}
    LEFT JOIN clients cli ON cli."id" = e."assignedClientId"
    GROUP BY b.start_at, b.is_last, e."assignedClientId", cli."name"
    ORDER BY b.start_at
  `)

  const points = [...new Set(rows.map((row) => row.start_at.getTime()))].sort((a, b) => a - b)
  const index = new Map(points.map((time, i) => [time, i]))

  const series = new Map<string, { id: string; name: string; placed: number; trend: number[] }>()
  for (const row of rows) {
    const id = row.client_id ?? "none"
    let entry = series.get(id)
    if (!entry) {
      entry = {
        id,
        name: row.client_name ?? "Sans client",
        placed: 0,
        trend: points.map(() => 0),
      }
      series.set(id, entry)
    }
    const n = toNumber(row.headcount)
    entry.trend[index.get(row.start_at.getTime()) ?? 0] = n
    if (row.is_last) entry.placed = n
  }

  const placed = [...series.values()].filter((entry) => entry.placed > 0 || entry.trend.some(Boolean))
  const named = placed
    .filter((entry) => entry.id !== "none")
    .sort((a, b) => b.placed - a.placed)
  const head = named.slice(0, NAMED_CLIENTS)
  const tail = named.slice(NAMED_CLIENTS)
  const unplaced = placed.find((entry) => entry.id === "none")

  const result = [...head]
  if (tail.length) {
    result.push({
      id: "others",
      name: `Autres clients (${tail.length})`,
      placed: tail.reduce((sum, entry) => sum + entry.placed, 0),
      trend: points.map((_, i) => tail.reduce((sum, entry) => sum + entry.trend[i], 0)),
    })
  }
  if (unplaced) result.push(unplaced)

  const total = result.reduce((sum, entry) => sum + entry.placed, 0)
  return result
    .filter((entry) => entry.placed > 0)
    .map((entry) => ({ ...entry, share: total === 0 ? 0 : entry.placed / total }))
})

/* ==========================================================================
 * Leave requests awaiting a decision
 * ========================================================================== */

export type PendingLeave = {
  id: string
  employee: { id: string; name: string; matricule: string }
  client: string | null
  leaveType: string
  startDate: Date
  endDate: Date
  totalDays: number
  requestedAt: Date
}

export const getPendingLeaves = cache(async function getPendingLeaves(
  ctx: FirmContext,
  take = 8
): Promise<{ count: number; rows: PendingLeave[] }> {
  const where: Prisma.LeaveRequestWhereInput = {
    firmId: ctx.firmId,
    status: "PENDING",
    ...(ctx.assignedClientIds
      ? { employee: { assignedClientId: { in: ctx.assignedClientIds } } }
      : {}),
  }
  const [count, rows] = await Promise.all([
    db.leaveRequest.count({ where }),
    db.leaveRequest.findMany({
      where,
      orderBy: { requestedAt: "asc" },
      take,
      select: {
        id: true,
        leaveType: true,
        startDate: true,
        endDate: true,
        totalDays: true,
        requestedAt: true,
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            matricule: true,
            assignedClient: { select: { name: true } },
          },
        },
      },
    }),
  ])

  return {
    count,
    rows: rows.map((row) => ({
      id: row.id,
      employee: {
        id: row.employee.id,
        name: `${row.employee.firstName} ${row.employee.lastName}`,
        matricule: row.employee.matricule,
      },
      client: row.employee.assignedClient?.name ?? null,
      leaveType: row.leaveType,
      startDate: row.startDate,
      endDate: row.endDate,
      totalDays: Number(row.totalDays),
      requestedAt: row.requestedAt,
    })),
  }
})

/* ==========================================================================
 * This week: starts, ends, absences — and what just happened
 * ========================================================================== */

export type WeekSummary = {
  weekStart: Date
  weekEnd: Date
  starts: number
  startClients: string[]
  ends: number
  endsInterim: number
  onLeave: number
  onLeaveSample: { id: string; name: string }[]
}

export async function getWeekSummary(ctx: FirmContext): Promise<WeekSummary> {
  const [row] = await db.$queryRaw<
    {
      week_start: Date
      starts: bigint
      start_clients: string[] | null
      ends: bigint
      ends_interim: bigint
    }[]
  >(Prisma.sql`
    WITH wk AS (SELECT date_trunc('week', now()) AS s)
    SELECT
      wk.s AS week_start,
      COUNT(c."id") FILTER (
        WHERE c."startDate" >= wk.s AND c."startDate" < wk.s + INTERVAL '7 days'
      ) AS starts,
      (ARRAY_AGG(DISTINCT cli."name") FILTER (
        WHERE c."startDate" >= wk.s AND c."startDate" < wk.s + INTERVAL '7 days'
          AND cli."name" IS NOT NULL
      ))[1:3] AS start_clients,
      COUNT(c."id") FILTER (
        WHERE c."status" = 'ACTIVE'
          AND c."endDate" >= wk.s AND c."endDate" < wk.s + INTERVAL '7 days'
      ) AS ends,
      COUNT(c."id") FILTER (
        WHERE c."status" = 'ACTIVE' AND c."type" = 'INTERIM'
          AND c."endDate" >= wk.s AND c."endDate" < wk.s + INTERVAL '7 days'
      ) AS ends_interim
    FROM wk
    LEFT JOIN contracts c ON c."firmId" = ${ctx.firmId} ${contractScope(ctx)}
    LEFT JOIN clients cli ON cli."id" = c."clientId"
    GROUP BY wk.s
  `)

  const weekStart = row?.week_start ?? new Date()
  const weekEnd = new Date(weekStart.getTime() + 7 * 86_400_000)

  const leaveWhere: Prisma.LeaveRequestWhereInput = {
    firmId: ctx.firmId,
    status: "APPROVED",
    startDate: { lt: weekEnd },
    endDate: { gte: weekStart },
    ...(ctx.assignedClientIds
      ? { employee: { assignedClientId: { in: ctx.assignedClientIds } } }
      : {}),
  }
  const onLeave = await db.leaveRequest.findMany({
    where: leaveWhere,
    distinct: ["employeeId"],
    orderBy: { employeeId: "asc" },
    select: { employee: { select: { id: true, firstName: true, lastName: true } } },
  })

  return {
    weekStart,
    weekEnd: new Date(weekEnd.getTime() - 86_400_000),
    starts: toNumber(row?.starts),
    startClients: row?.start_clients ?? [],
    ends: toNumber(row?.ends),
    endsInterim: toNumber(row?.ends_interim),
    onLeave: onLeave.length,
    onLeaveSample: onLeave.slice(0, 4).map(({ employee }) => ({
      id: employee.id,
      name: `${employee.firstName} ${employee.lastName}`,
    })),
  }
}

export type ActivityEntry = {
  id: string
  at: Date
  tone: "ok" | "brand" | "alert" | "muted"
  /** Verb phrase before the name, e.g. "Contrat renouvelé pour". */
  text: string
  employee: { id: string; name: string } | null
}

const ACTIVITY: Record<string, Record<string, { text: string; tone: ActivityEntry["tone"] }>> = {
  EMPLOYEE: {
    CREATE: { text: "Nouvel employé :", tone: "ok" },
    UPDATE: { text: "Fiche mise à jour :", tone: "muted" },
    IMPORT: { text: "Import d'employés", tone: "ok" },
    DELETE: { text: "Fiche supprimée", tone: "alert" },
  },
  CONTRACT: {
    CREATE: { text: "Contrat créé pour", tone: "brand" },
    UPDATE: { text: "Contrat modifié pour", tone: "muted" },
    RENEW: { text: "Contrat renouvelé pour", tone: "brand" },
    TERMINATE: { text: "Contrat résilié pour", tone: "alert" },
  },
  LEAVE_REQUEST: {
    CREATE: { text: "Demande de congé de", tone: "muted" },
    APPROVE: { text: "Congé validé pour", tone: "ok" },
    REJECT: { text: "Congé refusé pour", tone: "alert" },
  },
  EMPLOYEE_TRANSFER: {
    REQUEST: { text: "Transfert demandé pour", tone: "brand" },
    APPROVE: { text: "Transfert validé pour", tone: "ok" },
    COMPLETE: { text: "Transfert effectué pour", tone: "ok" },
    REJECT: { text: "Transfert refusé pour", tone: "alert" },
  },
}

/**
 * The last few HR events from the audit log, named after the employee they
 * concern. Entries the caller could not see on the lists (another client's
 * staff, for a scoped responsable) are left out.
 */
export async function getRecentActivity(ctx: FirmContext, take = 5): Promise<ActivityEntry[]> {
  const logs = await db.auditLog.findMany({
    where: { firmId: ctx.firmId, entity: { in: Object.keys(ACTIVITY) } },
    orderBy: { createdAt: "desc" },
    take: take * 4,
    select: { id: true, action: true, entity: true, entityId: true, metadata: true, createdAt: true },
  })

  const known = logs.filter((log) => ACTIVITY[log.entity]?.[log.action])

  // Resolve each entry to an employee id: directly, from metadata, or through
  // the leave request it names.
  const leaveIds = known.filter((log) => log.entity === "LEAVE_REQUEST").map((log) => log.entityId)
  const leaves = leaveIds.length
    ? await db.leaveRequest.findMany({
        where: { id: { in: leaveIds }, firmId: ctx.firmId },
        select: { id: true, employeeId: true },
      })
    : []
  const leaveEmployee = new Map(leaves.map((leave) => [leave.id, leave.employeeId]))

  const employeeIdOf = (log: (typeof known)[number]): string | null => {
    if (log.entity === "EMPLOYEE") return log.entityId
    if (log.entity === "LEAVE_REQUEST") return leaveEmployee.get(log.entityId) ?? null
    const meta = log.metadata as { employeeId?: unknown } | null
    return typeof meta?.employeeId === "string" ? meta.employeeId : null
  }

  const ids = [...new Set(known.map(employeeIdOf).filter((id): id is string => Boolean(id)))]
  const employees = ids.length
    ? await db.employee.findMany({
        where: {
          id: { in: ids },
          firmId: ctx.firmId,
          ...(ctx.assignedClientIds ? { assignedClientId: { in: ctx.assignedClientIds } } : {}),
        },
        select: { id: true, firstName: true, lastName: true },
      })
    : []
  const byId = new Map(employees.map((e) => [e.id, `${e.firstName} ${e.lastName}`]))

  const entries: ActivityEntry[] = []
  for (const log of known) {
    const id = employeeIdOf(log)
    // An entry naming someone the caller cannot see is skipped, not anonymised.
    if (id && !byId.has(id)) continue
    if (!id && ctx.assignedClientIds !== null) continue
    const def = ACTIVITY[log.entity][log.action]
    entries.push({
      id: log.id,
      at: log.createdAt,
      tone: def.tone,
      text: def.text,
      employee: id ? { id, name: byId.get(id) ?? "" } : null,
    })
    if (entries.length >= take) break
  }
  return entries
}

/** Interim days already worked, for a handful of employees (the renew dialog shows them). */
export async function getUsedDays(
  ctx: FirmContext,
  employeeIds: string[]
): Promise<Map<string, number>> {
  if (employeeIds.length === 0) return new Map()
  const rows = await db.$queryRaw<{ employee_id: string; used_days: bigint }[]>(Prisma.sql`
    WITH ${interimCeilingCte(ctx.firmId)}
    SELECT employee_id, used_days FROM ceiling
    WHERE employee_id IN (${Prisma.join(employeeIds)})
  `)
  return new Map(rows.map((row) => [row.employee_id, toNumber(row.used_days)]))
}
