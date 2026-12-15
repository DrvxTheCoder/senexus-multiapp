import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"
import { Suspense } from "react"
import { format } from "date-fns"
import { fr } from "date-fns/locale"
import { HugeiconsIcon } from "@hugeicons/react"
import { Login03Icon, Logout03Icon, Sun03Icon } from "@hugeicons/core-free-icons"

import {
  CalendarHeatmap,
  ComposedChart,
  ChartLegend,
  DonutChart,
  GaugeChart,
  HorizontalBars,
} from "@/components/charts"
import { Panel, PanelSkeleton, StatTiles } from "@/components/panel"
import { Avatar, EmptyState } from "@/components/primitives"
import { TopBar } from "@/components/shell/top-bar"
import { CeilingMatrix, type CeilingMatrixRow } from "@/app/[firmSlug]/dashboard/_components/ceiling-matrix"
import { DashboardActions } from "@/app/[firmSlug]/dashboard/_components/dashboard-actions"
import {
  DashboardDecisions,
  type DashboardDecisionTab,
} from "@/app/[firmSlug]/dashboard/_components/dashboard-decisions"
import {
  CEILING_BUCKET_COLORS,
  CEILING_BUCKETS,
  CEILING_LIMIT_DAYS,
  CEILING_VIGILANCE_DAYS,
} from "@/lib/ceiling-buckets"
import { clientDotVar } from "@/lib/client-color"
import { PERIOD_SPECS, parseDashboardPeriod, type DashboardPeriod } from "@/lib/dashboard-period"
import { firmHomeHref, isHrFirm } from "@/lib/firm-home"
import { formatCurrencyCompact, formatNumber, initials } from "@/lib/format"
import { contractsHref } from "@/lib/queries/contract-params"
import { employeesHref } from "@/lib/queries/employee-params"
import { cn } from "@/lib/utils"
import { db } from "@/lib/db"
import { requireFirmPage } from "@/server/auth/firm-page"
import { expireOverdueLeaveRequests } from "@/server/leaves/expiry"
import type { FirmContext } from "@/server/auth/require-firm-access"
import { CONTRACT_TYPE_LABELS } from "@/server/queries/contracts"
import {
  getCeilingDistribution,
  getContractFacts,
  getContractMix,
  getExpiryCalendar,
  getHeadcountTrend,
  getKpis,
  getPendingLeaves,
  getPlacementsByClient,
  getRecentActivity,
  getUsedDays,
  getWeekSummary,
  type ExpiryCalendar,
  type HeadcountPoint,
} from "@/server/queries/dashboard"
import { listDecisions } from "@/server/queries/decisions"
import { roleAtLeast } from "@/types/auth"

export const metadata: Metadata = { title: "Tableau de bord" }

/**
 * §5.3 — the dashboard.
 *
 * Every panel is an independent SQL aggregate behind its own Suspense boundary,
 * so a slow one cannot hold up the rest, and **no panel fetches rows**. Every
 * number drills through to the list that produced it, as a pre-filtered URL
 * built by the same serialiser those lists parse — so the count on the tile and
 * the count on the list cannot disagree.
 *
 * The period (`?periode=30j|90j|12m`) drives every time-based panel and the
 * headcount delta, so a shared link restores the same view. Panels that answer
 * "what is coming" (échéances, plafond, décisions, cette semaine) look forward
 * from today whatever the period.
 */
export default async function DashboardPage({
  params,
  searchParams,
}: PageProps<"/[firmSlug]/dashboard">) {
  const { firmSlug } = await params
  const period = parseDashboardPeriod((await searchParams).periode)
  const ctx = await requireFirmPage(firmSlug)
  // Redirected rather than 404'd: a bookmark from before the firm was marked
  // hors RH should still land somewhere useful.
  if (!isHrFirm(ctx.firm)) redirect(firmHomeHref(ctx.firm))
  // The pending-leave panels must not offer a request that can no longer be
  // decided: those are refused first.
  await expireOverdueLeaveRequests(db, { firmId: ctx.firmId })

  const now = new Date()
  const dateline = `${new Intl.DateTimeFormat("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Africa/Dakar",
  }).format(now)} · données à ${new Intl.DateTimeFormat("fr-FR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Africa/Dakar",
  })
    .format(now)
    .replace(":", " h ")}`

  return (
    <>
      <TopBar
        homeHref={`/${firmSlug}/dashboard`}
        crumbs={[{ label: ctx.firm.name }, { label: "Tableau de bord" }]}
      />

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1680px] p-4.5">
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <div className="mr-auto">
              <h1 className="text-[21px] leading-tight font-semibold tracking-[-0.022em]">
                Tableau de bord
              </h1>
              <p className="mt-0.5 text-[13px] text-ink-3 first-letter:uppercase">{dateline}</p>
            </div>
            <Suspense fallback={<div className="h-8 w-80 animate-pulse rounded-lg bg-sunken" />}>
              <HeaderActions ctx={ctx} period={period} />
            </Suspense>
          </div>

          <Suspense fallback={<PanelSkeleton height={150} />}>
            <OverviewPanel ctx={ctx} period={period} />
          </Suspense>

          <div className="mt-4 grid gap-4 lg:grid-cols-12">
            <Cell span="lg:col-span-8" height={330}>
              <EvolutionPanel ctx={ctx} period={period} />
            </Cell>
            <Cell span="lg:col-span-4" height={330}>
              <TypesPanel ctx={ctx} />
            </Cell>

            <Cell span="lg:col-span-8" height={320}>
              <CalendarPanel ctx={ctx} />
            </Cell>
            <Cell span="lg:col-span-4" height={320}>
              <CeilingPanel ctx={ctx} />
            </Cell>

            <Cell span="lg:col-span-7" height={330}>
              <MatrixPanel ctx={ctx} />
            </Cell>
            <Cell span="lg:col-span-5" height={330}>
              <ClientsPanel ctx={ctx} period={period} />
            </Cell>

            <Cell span="lg:col-span-8" height={360}>
              <DecisionsPanel ctx={ctx} />
            </Cell>
            <Cell span="lg:col-span-4" height={360}>
              <WeekPanel ctx={ctx} />
            </Cell>
          </div>
        </div>
      </div>
    </>
  )
}

/** One grid cell: its own Suspense boundary, a skeleton of its final height. */
function Cell({
  span,
  height,
  children,
}: {
  span: string
  height: number
  children: React.ReactNode
}) {
  return (
    <div className={cn("min-w-0", span)}>
      <Suspense fallback={<PanelSkeleton height={height} />}>{children}</Suspense>
    </div>
  )
}

const panelFill = "flex h-full flex-col"
const linkClass = "font-medium hover:text-brand"

const signed = (value: number) => `${value >= 0 ? "+" : "−"}${formatNumber(Math.abs(value))}`

const percent = (value: number, digits = 0) =>
  `${value.toLocaleString("fr-FR", { maximumFractionDigits: digits, minimumFractionDigits: digits })} %`

/* ========================================================================== */

async function HeaderActions({ ctx, period }: { ctx: FirmContext; period: DashboardPeriod }) {
  const canWrite = roleAtLeast(ctx.role, "MANAGER")
  const [kpis, leaves, calendar] = await Promise.all([
    getKpis(ctx, period),
    getPendingLeaves(ctx),
    getExpiryCalendar(ctx),
  ])
  const today = isoToday()
  const inAWeek = addDays(today, 7)
  const renew = calendar.days
    .filter((day) => day.day >= today && day.day < inAWeek)
    .reduce((sum, day) => sum + day.total, 0)

  return (
    <DashboardActions
      firmSlug={ctx.firm.slug}
      period={period}
      canWrite={canWrite}
      exportHref={`/${ctx.firm.slug}/hr/employees/export?status=ACTIVE`}
      counts={{ ceiling: kpis.overCeiling, leaves: leaves.count, renew }}
    />
  )
}

/* ========================================================================== */

/** The KPI row, unchanged; the headcount delta follows the period. */
async function OverviewPanel({ ctx, period }: { ctx: FirmContext; period: DashboardPeriod }) {
  const [kpis, trend] = await Promise.all([getKpis(ctx, period), getHeadcountTrend(ctx, period)])
  const slug = ctx.firm.slug
  const spec = PERIOD_SPECS[period]

  const cards: {
    label: string
    value: string
    unit?: string
    delta?: number
    deltaSuffix?: string
    tone: "ok" | "signal" | "alert"
    href: string
  }[] = [
    {
      label: "Effectif actif",
      value: formatNumber(kpis.headcount),
      delta: kpis.headcountDelta,
      deltaSuffix: spec.caption,
      tone: "ok",
      href: employeesHref(slug, { status: ["ACTIVE"] }),
    },
    {
      label: "Contrats à échéance",
      value: formatNumber(kpis.expiringSoon),
      unit: "sous 90 j",
      delta: kpis.expiringDelta,
      deltaSuffix: "sous 30 j",
      tone: "signal",
      href: contractsHref(slug, { status: ["ACTIVE"], expiringWithin: 90 }),
    },
    {
      label: "Masse salariale",
      value: formatCurrencyCompact(kpis.monthlyPayroll),
      unit: "par mois",
      tone: "ok",
      href: employeesHref(slug, { status: ["ACTIVE"] }),
    },
    {
      label: `Dépassements ${CEILING_LIMIT_DAYS} j`,
      value: formatNumber(kpis.overCeiling),
      unit: "employés",
      tone: kpis.overCeiling > 0 ? "alert" : "ok",
      href: employeesHref(slug, {
        contractType: ["INTERIM"],
        interimDaysMin: CEILING_LIMIT_DAYS,
      }),
    },
  ]

  const hired = trend.reduce((sum, point) => sum + point.hired, 0)
  const left = trend.reduce((sum, point) => sum + point.left, 0)

  return (
    <Panel
      title="Vue d'ensemble de l'effectif"
      description="Effectif, contrats et exposition légale."
      padded={false}
      footer={{
        summary: `${formatNumber(hired)} entrées, ${formatNumber(left)} sorties ${spec.caption}, ${formatNumber(kpis.headcount)} employés aujourd'hui.`,
        action: (
          <Link href={employeesHref(slug, { status: ["ACTIVE"] })} className={linkClass}>
            Voir l'effectif
          </Link>
        ),
      }}
    >
      <dl className="grid border-t border-line sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => (
          <Link
            key={card.label}
            href={card.href}
            className="border-l border-line px-4 py-3.5 first:border-l-0 hover:bg-brand-wash sm:nth-[3]:border-l-0 xl:nth-[3]:border-l"
          >
            <dt className="text-xs text-ink-2">{card.label}</dt>
            <dd className="num mt-1 text-[26px] leading-none font-semibold tracking-[-0.028em]">
              {card.value}
              {card.unit ? (
                <span className="ml-1 text-[12.5px] font-normal tracking-normal text-ink-3">
                  {card.unit}
                </span>
              ) : null}
            </dd>
            {card.delta !== undefined ? (
              <span
                className={`num mt-1.5 inline-flex rounded-md px-1.5 py-px text-[11px] font-medium ${
                  card.tone === "alert"
                    ? "bg-alert-tint text-alert"
                    : card.tone === "signal"
                      ? "bg-signal-tint text-signal"
                      : "bg-ok-tint text-ok"
                }`}
              >
                {card.delta >= 0 ? "+" : "−"}
                {formatNumber(Math.abs(card.delta))} {card.deltaSuffix}
              </span>
            ) : null}
          </Link>
        ))}
      </dl>
    </Panel>
  )
}

/* ========================================================================== */

/** Axis and tooltip names for a point of the series, by granularity. */
function pointLabels(points: HeadcountPoint[], period: DashboardPeriod) {
  const unit = PERIOD_SPECS[period].unit
  return {
    labels: points.map((point) =>
      unit === "month"
        ? format(point.start, "MMMM yyyy", { locale: fr })
        : unit === "week"
          ? `Semaine du ${format(point.start, "d MMM", { locale: fr })}`
          : format(point.start, "EEEE d MMMM", { locale: fr })
    ),
    ticks: points.map((point) =>
      unit === "month"
        ? format(point.start, "MMM", { locale: fr })
        : format(point.start, unit === "week" ? "d MMM" : "d/MM", { locale: fr })
    ),
    noun: unit === "month" ? "Mois" : unit === "week" ? "Semaine" : "Jour",
    name: (point: HeadcountPoint) =>
      unit === "month"
        ? format(point.start, "MMMM", { locale: fr })
        : unit === "week"
          ? `du ${format(point.start, "d MMM", { locale: fr })}`
          : format(point.start, "d MMMM", { locale: fr }),
  }
}

async function EvolutionPanel({ ctx, period }: { ctx: FirmContext; period: DashboardPeriod }) {
  const trend = await getHeadcountTrend(ctx, period)
  const spec = PERIOD_SPECS[period]
  const hired = trend.reduce((sum, point) => sum + point.hired, 0)
  const left = trend.reduce((sum, point) => sum + point.left, 0)
  const today = trend.at(-1)?.headcount ?? 0
  const first = trend[0]?.headcount ?? 0
  const net = today - first
  const average = trend.length ? trend.reduce((sum, point) => sum + point.headcount, 0) / trend.length : 0
  const months = spec.days / 30.44
  const turnover = average > 0 ? (left / months / average) * 100 : 0

  const { labels, ticks, noun, name } = pointLabels(trend, period)
  const best = trend.reduce<HeadcountPoint | null>(
    (top, point) => (!top || point.hired - point.left > top.hired - top.left ? point : top),
    null
  )

  return (
    <Panel
      className={panelFill}
      bodyClassName="flex-1"
      title="Évolution de l'effectif"
      description={`Effectif en fin de ${noun.toLowerCase()}, entrées et sorties ${spec.caption}.`}
      stats={[
        { label: `Net ${spec.label}`, value: signed(net) },
        { label: "Rotation", value: `${percent(turnover, 1)}/mois` },
      ]}
      footer={{
        summary:
          hired + left === 0
            ? `Aucun mouvement ${spec.caption}.`
            : `${formatNumber(hired)} entrées et ${formatNumber(left)} sorties ${spec.caption}.${
                best && best.hired - best.left > 0
                  ? ` ${noun} le plus fort : ${name(best)}, ${signed(best.hired - best.left)}.`
                  : ""
              }`,
        action: (
          <Link href={employeesHref(ctx.firm.slug, { status: ["ACTIVE"] })} className={linkClass}>
            Voir l'effectif
          </Link>
        ),
      }}
    >
      <div className="mb-2">
        <ChartLegend
          items={[
            { label: "Effectif", color: "var(--chart-1)", kind: "line" },
            { label: "Entrées", color: "var(--chart-2)" },
            { label: "Sorties", color: "var(--sx-alert)" },
          ]}
        />
      </div>
      <ComposedChart
        format="number"
        height={230}
        floor="data"
        labels={labels}
        tickLabels={ticks}
        ariaLabel={`Effectif passé de ${formatNumber(first)} à ${formatNumber(today)} ${spec.caption}, ${formatNumber(hired)} entrées et ${formatNumber(left)} sorties.`}
        series={[
          { id: "headcount", label: "Effectif", kind: "area", color: "var(--chart-1)", values: trend.map((p) => p.headcount) },
          { id: "hired", label: "Entrées", kind: "bar", color: "var(--chart-2)", values: trend.map((p) => p.hired), axis: "secondary" },
          { id: "left", label: "Sorties", kind: "bar", color: "var(--sx-alert)", values: trend.map((p) => p.left), axis: "secondary" },
        ]}
      />
    </Panel>
  )
}

/* ========================================================================== */

const TYPE_COLORS: Record<string, string> = {
  INTERIM: "var(--chart-1)",
  CDD: "var(--chart-2)",
  CDI: "var(--chart-3)",
  STAGE: "var(--chart-5)",
  PRESTATION: "var(--chart-7)",
}

async function TypesPanel({ ctx }: { ctx: FirmContext }) {
  const [mix, facts] = await Promise.all([getContractMix(ctx), getContractFacts(ctx)])
  const total = mix.reduce((sum, entry) => sum + entry.count, 0)
  const interim = mix.find((entry) => entry.type === "INTERIM")?.count ?? 0
  const slug = ctx.firm.slug
  const month = format(new Date(), "MMM", { locale: fr })

  return (
    <Panel
      className={panelFill}
      bodyClassName="flex-1"
      title="Contrats par type"
      description={`${formatNumber(total)} contrats actifs.`}
      footer={{
        summary:
          total === 0
            ? "Aucun contrat actif."
            : `${Math.round((interim / total) * 100)} % des contrats actifs sont en intérim.`,
        action: (
          <Link href={contractsHref(slug, { status: ["ACTIVE"] })} className={linkClass}>
            Ouvrir les contrats
          </Link>
        ),
      }}
    >
      {total === 0 ? (
        <EmptyState title="Aucun contrat actif" description="Les contrats en cours apparaissent ici." />
      ) : (
        <DonutChart
          size={150}
          centerLabel="contrats actifs"
          ariaLabel={`${formatNumber(total)} contrats actifs : ${mix
            .map((entry) => `${formatNumber(entry.count)} ${CONTRACT_TYPE_LABELS[entry.type] ?? entry.type}`)
            .join(", ")}.`}
          segments={mix.map((entry) => ({
            id: entry.type,
            label: CONTRACT_TYPE_LABELS[entry.type] ?? entry.type,
            value: entry.count,
            color: TYPE_COLORS[entry.type] ?? "var(--chart-6)",
            href: contractsHref(slug, { status: ["ACTIVE"], type: [entry.type as "CDI"] }),
          }))}
        />
      )}
      <StatTiles
        className="mt-4 sm:grid-cols-3"
        stats={[
          {
            label: "Durée moy. intérim",
            value:
              facts.avgInterimMonths === null
                ? "—"
                : facts.avgInterimMonths.toLocaleString("fr-FR", { maximumFractionDigits: 1 }),
            hint: "mois",
          },
          {
            label: "Renouvelés",
            value: facts.renewalRate === null ? "—" : percent(facts.renewalRate * 100),
            hint: "sur 12 mois",
          },
          { label: `Signés en ${month}`, value: formatNumber(facts.signedThisMonth), hint: "contrats" },
        ]}
      />
    </Panel>
  )
}

/* ========================================================================== */

function isoToday(): string {
  return new Date().toISOString().slice(0, 10)
}

function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

const dayMonth = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`)
  )

function calendarDays(calendar: ExpiryCalendar) {
  const byDay = new Map(calendar.days.map((day) => [day.day, day]))
  return Array.from({ length: calendar.weeks * 7 }, (_, index) => {
    const date = addDays(calendar.start, index)
    const entry = byDay.get(date)
    return { date, value: entry?.total ?? 0, interim: entry?.interim ?? 0 }
  })
}

async function CalendarPanel({ ctx }: { ctx: FirmContext }) {
  const calendar = await getExpiryCalendar(ctx)
  const slug = ctx.firm.slug
  const days = calendarDays(calendar)
  const today = isoToday()
  const daysFrom = (iso: string) => Math.round((Date.parse(iso) - Date.parse(today)) / 86_400_000)

  const thisWeek = days.slice(0, 7).reduce((sum, day) => sum + day.value, 0)
  const next30 = days
    .filter((day) => day.date >= today && daysFrom(day.date) < 30)
    .reduce((sum, day) => sum + day.value, 0)
  const total = days.reduce((sum, day) => sum + day.value, 0)
  const interim = days.reduce((sum, day) => sum + day.interim, 0)
  const peak = days.reduce((top, day) => (day.value > top.value ? day : top), days[0])

  // The busiest week, for the one-line insight.
  const weekly = Array.from({ length: calendar.weeks }, (_, week) => ({
    start: days[week * 7].date,
    total: days.slice(week * 7, week * 7 + 7).reduce((sum, day) => sum + day.value, 0),
  }))
  const busiest = weekly.reduce((top, week) => (week.total > top.total ? week : top), weekly[0])

  const details: Record<string, string> = {}
  const hrefs: Record<string, string> = {}
  for (const day of days) {
    if (day.value === 0) continue
    details[day.date] = `dont ${formatNumber(day.interim)} en intérim`
    const ahead = daysFrom(day.date)
    if (ahead >= 0) {
      hrefs[day.date] = contractsHref(slug, {
        status: ["ACTIVE"],
        expiringWithin: ahead + 1,
        sort: [{ id: "remaining", desc: false }],
      })
    }
  }

  return (
    <Panel
      className={panelFill}
      bodyClassName="flex-1"
      title="Calendrier des échéances"
      description="Fins de contrat par jour, 26 prochaines semaines."
      footer={{
        summary:
          total === 0
            ? "Aucune échéance sur les 26 prochaines semaines."
            : `La semaine du ${dayMonth(busiest.start)} concentre ${formatNumber(busiest.total)} échéance${busiest.total > 1 ? "s" : ""} : anticipez les renouvellements.`,
        action: (
          <Link
            href={contractsHref(slug, { status: ["ACTIVE"], expiringWithin: 30, sort: [{ id: "remaining", desc: false }] })}
            className={linkClass}
          >
            Planifier les renouvellements
          </Link>
        ),
      }}
    >
      {total === 0 ? (
        <EmptyState title="Aucune échéance sur la période" description="Les fins de contrat des six prochains mois apparaissent ici." />
      ) : (
        <CalendarHeatmap
          days={days.map(({ date, value }) => ({ date, value }))}
          unit="fins de contrat"
          details={details}
          hrefs={hrefs}
          ariaLabel={`${formatNumber(total)} fins de contrat sur 26 semaines, dont ${formatNumber(thisWeek)} cette semaine. Jour le plus chargé : ${dayMonth(peak.date)}, ${formatNumber(peak.value)} fins.`}
        />
      )}
      <StatTiles
        className="mt-4 sm:grid-cols-4"
        stats={[
          { label: "Cette semaine", value: formatNumber(thisWeek), hint: "contrats" },
          { label: "30 prochains jours", value: formatNumber(next30), hint: "contrats" },
          {
            label: "Jour le plus chargé",
            value: peak && peak.value > 0 ? dayMonth(peak.date) : "—",
            hint: peak && peak.value > 0 ? `${formatNumber(peak.value)} fins` : "aucune échéance",
          },
          { label: "Dont intérim", value: formatNumber(interim), hint: `sur ${formatNumber(total)}` },
        ]}
      />
    </Panel>
  )
}

/* ========================================================================== */

async function CeilingPanel({ ctx }: { ctx: FirmContext }) {
  const dist = await getCeilingDistribution(ctx)
  const slug = ctx.firm.slug
  const over = dist.counts.over
  const watch = dist.counts.lt730
  const compliant = dist.total - over - watch

  return (
    <Panel
      className={panelFill}
      bodyClassName="flex-1"
      title={`Plafond légal ${CEILING_LIMIT_DAYS} jours`}
      description={`Jours cumulés des ${formatNumber(dist.total)} intérimaires.`}
      footer={{
        summary:
          dist.total === 0 ? (
            "Aucun intérimaire en poste."
          ) : (
            <>
              <b className="font-semibold text-alert">{formatNumber(over)}</b> à régulariser,{" "}
              <b className="font-semibold text-signal">{formatNumber(watch)}</b> à surveiller.
            </>
          ),
        action: (
          <Link href={`/${slug}/decisions?categorie=plafond`} className={linkClass}>
            Traiter
          </Link>
        ),
      }}
    >
      {dist.total === 0 ? (
        <EmptyState title="Aucun intérimaire" description="Le plafond ne s'applique qu'aux contrats d'intérim." />
      ) : (
        <>
          <GaugeChart
            value={compliant}
            max={dist.total}
            label="Conformes"
            format="number"
            caption={{
              value: percent((compliant / dist.total) * 100),
              label: `sous ${CEILING_VIGILANCE_DAYS} jours`,
            }}
            ariaLabel={`${percent((compliant / dist.total) * 100)} des intérimaires sont sous ${CEILING_VIGILANCE_DAYS} jours ; ${formatNumber(watch)} en vigilance, ${formatNumber(over)} au-delà de ${CEILING_LIMIT_DAYS} jours.`}
            zones={[
              { to: compliant, color: "var(--sx-ok)", label: "Conforme" },
              { to: compliant + watch, color: "var(--sx-signal)", label: "Vigilance" },
              { to: dist.total, color: "var(--sx-alert)", label: "Dépassement" },
            ]}
          />
          <div className="mt-3">
            <HorizontalBars
              labelWidth={112}
              rowHeight={26}
              ariaLabel="Répartition des intérimaires par tranche de jours cumulés."
              rows={CEILING_BUCKETS.map((bucket) => ({
                id: bucket.key,
                label: bucket.label,
                value: dist.counts[bucket.key],
                color: CEILING_BUCKET_COLORS[bucket.key],
                href: employeesHref(slug, {
                  contractType: ["INTERIM"],
                  interimDaysMin: bucket.min,
                  ...(bucket.max === null ? {} : { interimDaysMax: bucket.max }),
                }),
              }))}
            />
          </div>
        </>
      )}
    </Panel>
  )
}

/* ========================================================================== */

const MATRIX_ROWS = 7

async function MatrixPanel({ ctx }: { ctx: FirmContext }) {
  const dist = await getCeilingDistribution(ctx)
  const slug = ctx.firm.slug

  const head = dist.clients.slice(0, MATRIX_ROWS)
  const tail = dist.clients.slice(MATRIX_ROWS)

  const rows: CeilingMatrixRow[] = head.map((client) => ({
    ...client,
    hrefs: Object.fromEntries(
      CEILING_BUCKETS.map((bucket) => [
        bucket.key,
        employeesHref(slug, {
          contractType: ["INTERIM"],
          interimDaysMin: bucket.min,
          ...(bucket.max === null ? {} : { interimDaysMax: bucket.max }),
          ...(client.id ? { clientId: [client.id] } : {}),
        }),
      ])
    ),
  }))
  if (tail.length) {
    const counts = Object.fromEntries(
      CEILING_BUCKETS.map((bucket) => [
        bucket.key,
        tail.reduce((sum, client) => sum + client.counts[bucket.key], 0),
      ])
    ) as CeilingMatrixRow["counts"]
    rows.push({
      id: "others",
      name: `Autres clients (${tail.length})`,
      counts,
      total: tail.reduce((sum, client) => sum + client.total, 0),
      hrefs: {},
    })
  }

  const atRisk = (row: { counts: CeilingMatrixRow["counts"] }) => row.counts.lt730 + row.counts.over
  const riskTotal = dist.counts.lt730 + dist.counts.over
  const top = dist.clients.reduce<(typeof dist.clients)[number] | null>(
    (best, client) => (!best || atRisk(client) > atRisk(best) ? client : best),
    null
  )

  return (
    <Panel
      className={panelFill}
      bodyClassName="flex-1"
      title="Risque plafond par client"
      description="Intérimaires placés, par tranche de jours cumulés."
      footer={{
        summary:
          riskTotal === 0 || !top
            ? `Aucun intérimaire au-delà de ${CEILING_VIGILANCE_DAYS} jours.`
            : `${top.name} porte ${formatNumber(atRisk(top))} des ${formatNumber(riskTotal)} intérimaires au-delà de ${CEILING_VIGILANCE_DAYS} jours.`,
        action: (
          <Link
            href={employeesHref(slug, { contractType: ["INTERIM"], interimDaysMin: CEILING_VIGILANCE_DAYS })}
            className={linkClass}
          >
            Voir par client
          </Link>
        ),
      }}
    >
      {rows.length === 0 ? (
        <EmptyState title="Aucun intérimaire placé" description="La répartition par client apparaît ici." />
      ) : (
        <CeilingMatrix
          rows={rows}
          columnTotals={dist.counts}
          total={dist.total}
          ariaLabel={`Intérimaires par client et par tranche de jours cumulés ; ${formatNumber(riskTotal)} au-delà de ${CEILING_VIGILANCE_DAYS} jours.`}
        />
      )}
    </Panel>
  )
}

/* ========================================================================== */

async function ClientsPanel({ ctx, period }: { ctx: FirmContext; period: DashboardPeriod }) {
  const placements = await getPlacementsByClient(ctx, period)
  const slug = ctx.firm.slug
  const total = placements.reduce((sum, entry) => sum + entry.placed, 0)
  const named = placements.filter((entry) => entry.id !== "others" && entry.id !== "none")
  const topTwo = named.slice(0, 2).reduce((sum, entry) => sum + entry.share, 0)

  const colorOf = (id: string) =>
    id === "others" ? "var(--chart-7)" : id === "none" ? "var(--sx-line-2)" : clientDotVar(id)

  return (
    <Panel
      className={panelFill}
      bodyClassName="flex-1"
      title="Effectif placé par client"
      description={`${formatNumber(named.length + (placements.some((e) => e.id === "others") ? 1 : 0))} groupes de clients, ${formatNumber(total)} employés actifs.`}
      footer={{
        summary:
          named.length === 0
            ? "Aucun employé placé chez un client."
            : named.length === 1
              ? `${named[0].name} : ${percent(named[0].share * 100)} de l'effectif.`
              : `Top 2 clients : ${percent(topTwo * 100)} de l'effectif.`,
        action: ctx.firm.modules.includes("crm") ? (
          <Link href={`/${slug}/crm/clients`} className={linkClass}>
            Voir les clients
          </Link>
        ) : null,
      }}
    >
      {total === 0 ? (
        <EmptyState title="Aucun employé actif" description="La répartition par client apparaît ici." />
      ) : (
        <DonutChart
          size={140}
          centerLabel="actifs"
          ariaLabel={`${formatNumber(total)} employés actifs répartis entre ${formatNumber(named.length)} clients nommés.`}
          segments={placements.map((entry) => ({
            id: entry.id,
            label: entry.name,
            value: entry.placed,
            color: colorOf(entry.id),
            trend: entry.trend,
            href:
              entry.id === "others" || entry.id === "none"
                ? undefined
                : employeesHref(slug, { status: ["ACTIVE"], clientId: [entry.id] }),
          }))}
        />
      )}
    </Panel>
  )
}

/* ========================================================================== */

const DECISION_ROWS = 6

/** Whole days elapsed since a timestamp. */
function daysSince(at: Date): number {
  return Math.floor((Date.now() - at.getTime()) / 86_400_000)
}

async function DecisionsPanel({ ctx }: { ctx: FirmContext }) {
  const slug = ctx.firm.slug
  const [decisions, leaves] = await Promise.all([
    listDecisions(ctx, 5000),
    getPendingLeaves(ctx, DECISION_ROWS),
  ])

  const breaches = decisions.filter((decision) => decision.kind === "ceiling-breach")
  const expiring = decisions.filter((decision) => decision.kind === "contract-expiring")
  const shownExpiring = expiring.slice(0, DECISION_ROWS)
  const used = await getUsedDays(
    ctx,
    shownExpiring.map((decision) => decision.employee.id)
  )
  const oldestLeave = leaves.rows[0]
  const leaveWait = oldestLeave ? daysSince(oldestLeave.requestedAt) : 0

  const tabs: DashboardDecisionTab[] = [
    {
      key: "ceiling",
      label: `Dépassement ${CEILING_LIMIT_DAYS} j`,
      count: breaches.length,
      href: `/${slug}/decisions?categorie=plafond`,
      summary:
        breaches.length === 0
          ? "Aucun dépassement à régulariser."
          : `${formatNumber(breaches.length)} dépassement${breaches.length > 1 ? "s" : ""} à régulariser : CDI, fin de mission ou changement de client.`,
      rows: breaches.slice(0, DECISION_ROWS).flatMap((decision) =>
        decision.facts.kind === "ceiling-breach"
          ? [
              {
                kind: "ceiling" as const,
                key: decision.key,
                employee: decision.employee,
                client: decision.facts.client,
                usedDays: decision.facts.usedDays,
                contractId: decision.facts.contractId,
              },
            ]
          : []
      ),
    },
    {
      key: "expiry",
      label: "Fin de contrat",
      count: expiring.length,
      href: `/${slug}/decisions?categorie=contrat`,
      summary:
        expiring.length === 0
          ? "Aucun contrat n'arrive à échéance dans son délai d'alerte."
          : `${formatNumber(expiring.length)} contrat${expiring.length > 1 ? "s arrivent" : " arrive"} à échéance dans leur délai d'alerte.`,
      rows: shownExpiring.flatMap((decision) =>
        decision.facts.kind === "contract-expiring"
          ? [
              {
                kind: "expiry" as const,
                key: decision.key,
                employee: decision.employee,
                client: decision.facts.client,
                contractId: decision.facts.contractId,
                contractType: decision.facts.contractType,
                endDate: decision.facts.endDate,
                daysLeft: decision.facts.daysLeft,
                usedDays: used.get(decision.employee.id) ?? 0,
              },
            ]
          : []
      ),
    },
    {
      key: "leave",
      label: "Congés",
      count: leaves.count,
      href: `/${slug}/hr/leaves?status=PENDING`,
      summary:
        leaves.count === 0
          ? "Aucune demande de congé en attente."
          : `${formatNumber(leaves.count)} demande${leaves.count > 1 ? "s" : ""} de congé à valider, la plus ancienne date de ${formatNumber(leaveWait)} jour${leaveWait > 1 ? "s" : ""}.`,
      rows: leaves.rows.map((leave) => ({
        kind: "leave" as const,
        key: leave.id,
        employee: leave.employee,
        client: leave.client,
        leaveType: leave.leaveType,
        startDate: leave.startDate.toISOString(),
        endDate: leave.endDate.toISOString(),
        totalDays: leave.totalDays,
        waitingDays: daysSince(leave.requestedAt),
      })),
    },
  ]

  return <DashboardDecisions firmSlug={slug} tabs={tabs} canAct={roleAtLeast(ctx.role, "MANAGER")} />
}

/* ========================================================================== */

const FEED_TONE: Record<string, string> = {
  ok: "bg-ok",
  brand: "bg-brand",
  alert: "bg-alert",
  muted: "bg-ink-3",
}

function feedTime(at: Date): string {
  const zone = "Africa/Dakar"
  const day = (date: Date) => new Intl.DateTimeFormat("fr-CA", { timeZone: zone }).format(date)
  const today = day(new Date())
  const yesterday = day(new Date(Date.now() - 86_400_000))
  if (day(at) === today) {
    return new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: zone }).format(at)
  }
  if (day(at) === yesterday) return "hier"
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: zone }).format(at)
}

async function WeekPanel({ ctx }: { ctx: FirmContext }) {
  const [week, activity] = await Promise.all([getWeekSummary(ctx), getRecentActivity(ctx)])
  const slug = ctx.firm.slug
  const range = `Du ${format(week.weekStart, "d", { locale: fr })} au ${format(week.weekEnd, "d MMMM", { locale: fr })}.`

  const rows = [
    {
      icon: Login03Icon,
      tone: "text-ok",
      title: "Prises de poste",
      detail: week.startClients.length ? week.startClients.join(", ") : "Aucune cette semaine",
      value: week.starts,
    },
    {
      icon: Logout03Icon,
      tone: "text-signal",
      title: "Fins de contrat",
      detail: week.ends === 0 ? "Aucune cette semaine" : `dont ${formatNumber(week.endsInterim)} en intérim`,
      value: week.ends,
    },
  ]

  return (
    <Panel
      className={panelFill}
      bodyClassName="flex-1"
      title="Cette semaine"
      description={range}
      footer={{
        summary:
          week.onLeave === 0
            ? "Personne en congé cette semaine."
            : `${formatNumber(week.onLeave)} employé${week.onLeave > 1 ? "s" : ""} en congé cette semaine.`,
        action: (
          <Link href={`/${slug}/hr/leaves`} className={linkClass}>
            Congés
          </Link>
        ),
      }}
    >
      <div className="grid gap-3.5">
        {rows.map((row) => (
          <div key={row.title} className="flex items-center gap-3">
            <span className={cn("grid size-[30px] shrink-0 place-items-center rounded-lg bg-sunken", row.tone)}>
              <HugeiconsIcon icon={row.icon} size={15} />
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-medium">{row.title}</p>
              <p className="truncate text-xs text-ink-3">{row.detail}</p>
            </div>
            <span className="num ml-auto text-lg font-semibold">{formatNumber(row.value)}</span>
          </div>
        ))}
        <div className="flex items-center gap-3">
          <span className="grid size-[30px] shrink-0 place-items-center rounded-lg bg-sunken text-[var(--chart-3)]">
            <HugeiconsIcon icon={Sun03Icon} size={15} />
          </span>
          <div className="min-w-0">
            <p className="text-[13px] font-medium">En congé</p>
            {week.onLeave === 0 ? (
              <p className="text-xs text-ink-3">Personne</p>
            ) : (
              <div className="mt-1 flex">
                {week.onLeaveSample.map((person) => {
                  const [first, ...rest] = person.name.split(" ")
                  return (
                    <Link
                      key={person.id}
                      href={`/${slug}/hr/employees/${person.id}`}
                      title={person.name}
                      className="-ml-1.5 rounded-full ring-2 ring-surface first:ml-0"
                    >
                      <Avatar initials={initials(first, rest.join(" "))} />
                    </Link>
                  )
                })}
                {week.onLeave > week.onLeaveSample.length ? (
                  <span className="num -ml-1.5 grid size-6 place-items-center rounded-full bg-sunken text-[10px] text-ink-2 ring-2 ring-surface">
                    +{week.onLeave - week.onLeaveSample.length}
                  </span>
                ) : null}
              </div>
            )}
          </div>
          <span className="num ml-auto text-lg font-semibold">{formatNumber(week.onLeave)}</span>
        </div>
      </div>

      <p className="mt-4 mb-1 text-[11px] font-medium tracking-[0.06em] text-ink-3 uppercase">
        Activité récente
      </p>
      {activity.length === 0 ? (
        <p className="py-2 text-[12.5px] text-ink-3">Aucune activité enregistrée.</p>
      ) : (
        <ul>
          {activity.map((entry) => (
            <li
              key={entry.id}
              className="grid grid-cols-[12px_1fr_auto] items-start gap-2.5 border-t border-line py-2 text-[12.5px] text-ink-2 first:border-t-0"
            >
              <span aria-hidden className={cn("mt-[5px] size-2 rounded-full", FEED_TONE[entry.tone])} />
              <span className="min-w-0">
                {entry.text}{" "}
                {entry.employee ? (
                  <Link href={`/${slug}/hr/employees/${entry.employee.id}`} className="font-medium text-ink hover:text-brand">
                    {entry.employee.name}
                  </Link>
                ) : null}
              </span>
              <time dateTime={entry.at.toISOString()} className="text-[11.5px] whitespace-nowrap text-ink-3">
                {feedTime(entry.at)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}
