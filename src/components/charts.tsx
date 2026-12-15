"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"

import { Area } from "@/components/charts/area"
import { BarChart } from "@/components/charts/bar-chart"
import { Bar } from "@/components/charts/bar"
import { BarYAxis } from "@/components/charts/bar-y-axis"
import { useChart } from "@/components/charts/chart-context"
import { ComposedChart as BklitComposedChart } from "@/components/charts/composed-chart"
import { FunnelChart as BklitFunnelChart } from "@/components/charts/funnel-chart"
import { Gauge } from "@/components/charts/gauge"
import { Grid } from "@/components/charts/grid"
import {
  HeatmapCells,
  HeatmapChart,
  HeatmapInteractionBoundary,
  HeatmapInteractionProvider,
  HeatmapLegend,
  HeatmapTooltip,
  HeatmapXAxis,
  HeatmapYAxis,
  useHeatmapInteraction,
  type HeatmapColumn,
} from "@/components/charts/heatmap"
import { Line } from "@/components/charts/line"
import { PieCenter } from "@/components/charts/pie-center"
import { PieChart } from "@/components/charts/pie-chart"
import { PieSlice } from "@/components/charts/pie-slice"
import { Ring } from "@/components/charts/ring"
import { RingCenter } from "@/components/charts/ring-center"
import { RingChart as BklitRingChart } from "@/components/charts/ring-chart"
import { SeriesBar } from "@/components/charts/series-bar"
import { AreaSparkline, LineSparkline } from "@/components/charts/sparkline"
import { ChartTooltip } from "@/components/charts/tooltip"
import { XAxis } from "@/components/charts/x-axis"
import { YAxis } from "@/components/charts/y-axis"
import { formatChartValue, type ChartFormat } from "@/lib/chart-format"
import { formatNumber } from "@/lib/format"
import { cn } from "@/lib/utils"

/**
 * §4.6 — the chart vocabulary, drawn by bklit.
 *
 * The primitives live in `src/components/charts/*`, installed from the @bklit
 * registry through the shadcn CLI and kept as shipped. This file is the house
 * layer over them: the same small set of components and props the pages have
 * always used, so a page asks for "a donut of these segments" and never wires
 * a d3 scale itself.
 *
 * Two rules every wrapper keeps:
 *
 * - **Colours are tokens.** Callers pass `var(--…)`; bklit's chrome (grid,
 *   tooltip, crosshair, heat scale) reads the `--chart-*` tokens mapped onto
 *   the Senexus palette in globals.css, so a firm's brand flows through.
 * - **Values are formatted here, in French.** Formatting crosses the
 *   server/client boundary as a name (`ChartFormat`) because a server page
 *   cannot hand a closure to a client chart.
 *
 * Accessibility: the drawing is decorative. Every chart takes an `ariaLabel`
 * summary sentence, and the numbers it shows are present as text beside it, so
 * hover is never the only way to reach a value. Entrance animation is off
 * under `prefers-reduced-motion`.
 */

export type { ChartFormat }

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)"

function subscribeReducedMotion(onChange: () => void) {
  const query = window.matchMedia(REDUCED_MOTION)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

/** True when the visitor asked for less motion. False on the server. */
export function useReducedMotion(): boolean {
  return React.useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia(REDUCED_MOTION).matches,
    () => false
  )
}

/** Axis ticks: `1,2 M`, `850 k`, `40` — the unit is in the panel title. */
function axisValue(value: number, format: ChartFormat): string {
  if (format === "percent") return `${Math.round(value)} %`
  if (format === "ratio") return formatChartValue(value, "ratio")
  const abs = Math.abs(value)
  if (abs >= 1_000_000) {
    return `${(value / 1_000_000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} M`
  }
  if (abs >= 1_000 && format !== "number") {
    return `${Math.round(value / 1_000).toLocaleString("fr-FR")} k`
  }
  return formatNumber(Math.round(value))
}

const DAY = 86_400_000
/**
 * bklit's time-series charts sit on a time scale. Our series are already
 * bucketed and labelled by the server, so each point gets an evenly spaced
 * synthetic date and the real labels travel separately to the axis and the
 * tooltip.
 */
const slotDate = (index: number) => new Date(Date.UTC(2000, 0, 1) + index * DAY)

/** Index of the bar under the pointer, reported up from inside a bklit chart. */
function HoverIndexReporter({ onChange }: { onChange: (index: number | null) => void }) {
  const { tooltipData } = useChart()
  const index = tooltipData?.index ?? null
  React.useEffect(() => {
    onChange(index)
  }, [index, onChange])
  return null
}

/* -------------------------------------------------------------------------- */

const TONE_COLOR = {
  brand: "var(--sx-brand)",
  signal: "var(--sx-signal)",
  alert: "var(--sx-alert)",
  ok: "var(--sx-ok)",
} as const

/** A trend line with no axes: KPI tiles, legend rows. */
export function Sparkline({
  data,
  tone = "brand",
  color,
  width = 84,
  height = 28,
  fill = false,
  ariaLabel,
}: {
  data: number[]
  tone?: keyof typeof TONE_COLOR
  /** Overrides `tone` with any token. */
  color?: string
  /** A number, or "100%" to follow the container. */
  width?: number | string
  height?: number
  /** Washes the area under the line, fading to nothing at the baseline. */
  fill?: boolean
  ariaLabel?: string
}) {
  const reduced = useReducedMotion()
  if (data.length < 2) return null

  const rows = data.map((value) => ({ value }))
  const props = {
    data: rows,
    dataKey: "value" as const,
    color: color ?? TONE_COLOR[tone],
    height,
    width: typeof width === "number" ? width : undefined,
    strokeWidth: 1.5,
    interactive: false,
    animate: !reduced,
    "aria-label": ariaLabel,
  }

  return (
    <div style={{ width, height }} aria-hidden={ariaLabel ? undefined : true}>
      {fill ? <AreaSparkline {...props} fill="gradient" fillOpacity={0.25} /> : <LineSparkline {...props} />}
    </div>
  )
}

/* -------------------------------------------------------------------------- */

/** A legend for a chart whose series are named in the panel header. */
export function ChartLegend({
  items,
}: {
  items: { label: string; color: string; kind?: "bar" | "line" | "dashed" }[]
}) {
  return (
    <div className="flex flex-wrap gap-3 text-[11.5px] text-ink-2">
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5">
          {item.kind === "line" || item.kind === "dashed" ? (
            <span
              aria-hidden
              className="h-0 w-3"
              style={{
                borderTop: `2px ${item.kind === "dashed" ? "dashed" : "solid"} ${item.color}`,
              }}
            />
          ) : (
            <span aria-hidden className="size-2 rounded-[2px]" style={{ background: item.color }} />
          )}
          {item.label}
        </span>
      ))}
    </div>
  )
}

/* -------------------------------------------------------------------------- */

export type ComposedSeries = {
  id: string
  label: string
  kind: "bar" | "area" | "line"
  color: string
  values: number[]
  dashed?: boolean
  /**
   * "secondary" puts the series on its own scale in the lower third of the
   * plot — flows (entrées, sorties) under a stock (effectif).
   */
  axis?: "primary" | "secondary"
}

/**
 * Bars and curves on one time axis — bklit's composed chart.
 *
 * The tooltip lists every series for the hovered point; an optional
 * `difference` row turns two series into the figure the reader is actually
 * after — the month's surplus or deficit — signed and coloured.
 */
export function ComposedChart({
  labels,
  tickLabels,
  series,
  height = 210,
  format = "currency",
  difference,
  floor = "zero",
  ariaLabel,
}: {
  /** Full names, for the tooltip. */
  labels: string[]
  tickLabels?: string[]
  series: ComposedSeries[]
  height?: number
  format?: ChartFormat
  difference?: { label: string; plus: string; minus: string }
  /** "data" lets the primary axis float around its values instead of starting at zero. */
  floor?: "zero" | "data"
  ariaLabel?: string
}) {
  const reduced = useReducedMotion()
  const n = labels.length

  const data = React.useMemo(
    () =>
      labels.map((_, index) => {
        const row: Record<string, unknown> = { date: slotDate(index) }
        for (const entry of series) row[entry.id] = entry.values[index] ?? 0
        return row
      }),
    [labels, series]
  )

  const yDomains = React.useMemo(() => {
    const domains: Record<string, [number, number] | ((auto: [number, number]) => [number, number])> = {}
    if (series.some((entry) => entry.axis === "secondary")) {
      domains.secondary = ([, max]) => [0, Math.max(1, max) * 3]
    }
    if (floor === "data") {
      const values = series
        .filter((entry) => entry.axis !== "secondary")
        .flatMap((entry) => entry.values)
      if (values.length) {
        const min = Math.min(...values)
        const max = Math.max(...values)
        const range = Math.max(1, max - min)
        domains.left = [Math.max(0, min - range * 0.6), max + range * 0.08]
      }
    }
    return domains
  }, [series, floor])

  const rows = React.useCallback(
    (point: Record<string, unknown>) => {
      const value = (id: string) => Number(point[id] ?? 0)
      const list = series.map((entry) => ({
        color: entry.color,
        label: entry.label,
        value: formatChartValue(value(entry.id), format),
      }))
      if (difference) {
        const delta = value(difference.plus) - value(difference.minus)
        list.push({
          color: delta >= 0 ? "var(--sx-ok)" : "var(--sx-alert)",
          label: difference.label,
          value: `${delta >= 0 ? "+" : "−"}${formatChartValue(Math.abs(delta), format)}`,
        })
      }
      return list
    },
    [series, format, difference]
  )

  if (n === 0) return null

  return (
    <div role="img" aria-label={ariaLabel}>
      <BklitComposedChart
        data={data}
        aspectRatio=""
        style={{ height }}
        margin={{ top: 12, right: 8, bottom: 26, left: 44 }}
        maxBarSize={n > 20 ? 8 : 16}
        yDomains={yDomains}
        animationDuration={reduced ? 0 : undefined}
      >
        <Grid horizontal numTicksRows={4} strokeDasharray="" />
        {series.map((entry) => {
          const yAxisId = entry.axis === "secondary" ? "secondary" : undefined
          if (entry.kind === "bar") {
            return (
              <SeriesBar
                key={entry.id}
                dataKey={entry.id}
                fill={entry.color}
                radius={2}
                yAxisId={yAxisId}
                animate={!reduced}
              />
            )
          }
          if (entry.kind === "area") {
            return (
              <Area
                key={entry.id}
                dataKey={entry.id}
                fill={entry.color}
                stroke={entry.color}
                fillOpacity={0.28}
                strokeWidth={2}
                yAxisId={yAxisId}
                animate={!reduced}
              />
            )
          }
          return (
            <Line
              key={entry.id}
              dataKey={entry.id}
              stroke={entry.color}
              strokeWidth={entry.dashed ? 1.5 : 2}
              strokeDasharray={entry.dashed ? "4,4" : undefined}
              yAxisId={yAxisId}
              animate={!reduced}
            />
          )
        })}
        <YAxis numTicks={4} formatValue={(value) => axisValue(value, format)} />
        <XAxis labels={tickLabels ?? labels} numTicks={Math.min(n, 12)} />
        <ChartTooltip dateLabels={labels} rows={rows} datePillAnimation="static" />
      </BklitComposedChart>
    </div>
  )
}

/* -------------------------------------------------------------------------- */

export type DonutSegment = {
  id: string
  label: string
  value: number
  color: string
  href?: string
  /** A small trend drawn in the legend row. */
  trend?: number[]
}

/** The figure in the middle of a donut or rings, sized to its length. */
function CenterFigure({ value, caption }: { value: string; caption: string }) {
  return (
    <div className="text-center">
      <div
        className={cn(
          "num leading-tight font-semibold tracking-[-0.02em] text-ink",
          value.length > 9 ? "text-[13.5px]" : value.length > 6 ? "text-[16px]" : "text-[22px]"
        )}
      >
        {value}
      </div>
      <div className="mx-auto max-w-[96px] truncate text-[11px] text-ink-3">{caption}</div>
    </div>
  )
}

/** Legend rows shared by the donut and the rings: hovering one is hovering its slice. */
function LegendRows<T extends { id: string; label: string; color: string; href?: string }>({
  items,
  active,
  onActive,
  render,
}: {
  items: T[]
  active: number | null
  onActive: (index: number | null) => void
  render: (item: T, index: number) => React.ReactNode
}) {
  return (
    <ul className="w-full min-w-0 flex-1" onPointerLeave={() => onActive(null)}>
      {items.map((item, index) => {
        const isActive = active === index
        const rowClass = cn(
          "block rounded-[5px] px-1.5 py-1.5 transition-[opacity,background-color] duration-150",
          active !== null && !isActive && "opacity-45",
          isActive && "bg-brand-wash"
        )
        return (
          <li key={item.id} onPointerEnter={() => onActive(index)}>
            {item.href ? (
              <Link
                href={item.href}
                className={cn(rowClass, "outline-none focus-visible:ring-2 focus-visible:ring-brand")}
                onFocus={() => onActive(index)}
                onBlur={() => onActive(null)}
              >
                {render(item, index)}
              </Link>
            ) : (
              <div className={rowClass}>{render(item, index)}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/**
 * Parts of a whole — bklit's pie chart as a donut. The ring and its legend are
 * one instrument: pointing at a slice or at its row pulls the slice out, fades
 * the rest and puts that slice in the centre, so a sliver too thin to aim at is
 * reached through its row.
 */
export function DonutChart({
  segments,
  centerLabel = "Total",
  format = "number",
  size = 148,
  ariaLabel,
}: {
  segments: DonutSegment[]
  centerLabel?: string
  format?: ChartFormat
  size?: number
  ariaLabel?: string
}) {
  const reduced = useReducedMotion()
  const [active, setActive] = React.useState<number | null>(null)

  const shown = segments.filter((segment) => segment.value > 0)
  const total = shown.reduce((sum, segment) => sum + segment.value, 0)
  const hasTrends = shown.some((segment) => segment.trend && segment.trend.length > 1)

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <div className="shrink-0" role="img" aria-label={ariaLabel} style={{ width: size, height: size }}>
        {total === 0 ? (
          <div className="grid size-full place-items-center rounded-full border-[12px] border-sunken">
            <CenterFigure value={formatChartValue(0, format)} caption={centerLabel} />
          </div>
        ) : (
          <PieChart
            data={shown.map((segment) => ({ label: segment.label, value: segment.value, color: segment.color }))}
            size={size}
            innerRadius={size * 0.34}
            padAngle={shown.length > 1 ? 0.025 : 0}
            cornerRadius={2}
            hoverOffset={5}
            hoveredIndex={active}
            onHoverChange={setActive}
          >
            {shown.map((segment, index) => (
              <PieSlice key={segment.id} index={index} hoverEffect="translate" hoverOffset={5} animate={!reduced} />
            ))}
            <PieCenter>
              {({ value, label, isHovered }) => (
                <CenterFigure
                  value={formatChartValue(value, format)}
                  caption={
                    isHovered
                      ? `${label} · ${total === 0 ? 0 : Math.round((value / total) * 100)} %`
                      : centerLabel
                  }
                />
              )}
            </PieCenter>
          </PieChart>
        )}
      </div>

      <LegendRows
        items={shown}
        active={active}
        onActive={setActive}
        render={(segment) => (
          <span className="flex items-center gap-2 text-[12.5px]">
            <span aria-hidden className="size-2 shrink-0 rounded-[2px]" style={{ background: segment.color }} />
            <span className="min-w-0 flex-1 truncate text-ink-2">{segment.label}</span>
            {hasTrends ? (
              <span className="hidden w-16 shrink-0 sm:block">
                {segment.trend && segment.trend.length > 1 ? (
                  <Sparkline data={segment.trend} color={segment.color} width={64} height={20} />
                ) : null}
              </span>
            ) : null}
            <span className="num font-medium">{formatChartValue(segment.value, format)}</span>
            <span className="num w-9 text-right text-[11.5px] text-ink-3">
              {total === 0 ? 0 : Math.round((segment.value / total) * 100)} %
            </span>
          </span>
        )}
      />
    </div>
  )
}

/* -------------------------------------------------------------------------- */

export type RingDatum = {
  id: string
  label: string
  value: number
  max: number
  color: string
  /** What the ring measures, under its label in the legend. */
  detail?: string
  href?: string
}

/**
 * Concentric progress rings, one per rate — bklit's ring chart. Each ring is
 * its own whole (`value / max`), so unlike the donut the rings do not add up:
 * three rates that each have their own denominator, side by side.
 */
export function RingChart({
  rings,
  format = "currency",
  size = 148,
  ariaLabel,
}: {
  rings: RingDatum[]
  format?: ChartFormat
  size?: number
  ariaLabel?: string
}) {
  const reduced = useReducedMotion()
  const [active, setActive] = React.useState<number | null>(null)
  const percent = (ring: RingDatum) => (ring.max <= 0 ? 0 : Math.min(100, (ring.value / ring.max) * 100))
  const shown = rings[active ?? 0]

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <div className="shrink-0" role="img" aria-label={ariaLabel} style={{ width: size, height: size }}>
        <BklitRingChart
          data={rings.map((ring) => ({
            label: ring.label,
            value: Math.min(ring.value, ring.max),
            maxValue: Math.max(ring.max, 1),
            color: ring.color,
          }))}
          size={size}
          strokeWidth={8}
          ringGap={4}
          hoveredIndex={active}
          onHoverChange={setActive}
        >
          {rings.map((ring, index) => (
            <Ring key={ring.id} index={index} animate={!reduced} />
          ))}
          <RingCenter>
            {() => (
              <CenterFigure
                value={shown ? `${Math.round(percent(shown))} %` : "—"}
                caption={shown ? shown.label : ""}
              />
            )}
          </RingCenter>
        </BklitRingChart>
      </div>

      <LegendRows
        items={rings}
        active={active}
        onActive={setActive}
        render={(ring) => (
          <>
            <span className="flex items-center gap-2 text-[12.5px]">
              <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: ring.color }} />
              <span className="min-w-0 flex-1 truncate text-ink-2">{ring.label}</span>
              <span className="num font-medium">{Math.round(percent(ring))} %</span>
            </span>
            <span className="mt-0.5 ml-4 block truncate text-[11.5px] text-ink-3">
              {ring.detail ??
                `${formatChartValue(ring.value, format)} sur ${formatChartValue(ring.max, format)}`}
            </span>
          </>
        )}
      />
    </div>
  )
}

/* -------------------------------------------------------------------------- */

export type FunnelStage = {
  id: string
  label: string
  value: number
  href?: string
}

/**
 * A lifecycle as a funnel — bklit's funnel chart. The caption under each
 * stage gives the conversion from the stage before, which is the number the
 * shape only suggests, and links to the list behind the stage.
 */
export function FunnelChart({
  stages,
  height = 128,
  format = "number",
  ariaLabel,
}: {
  stages: FunnelStage[]
  height?: number
  format?: ChartFormat
  ariaLabel?: string
}) {
  const reduced = useReducedMotion()
  const [active, setActive] = React.useState<number | null>(null)
  if (stages.length === 0) return null
  const shade = (index: number) =>
    `color-mix(in oklch, var(--sx-brand) ${100 - (index / Math.max(1, stages.length - 1)) * 45}%, var(--sx-brand-tint))`

  return (
    <div role="img" aria-label={ariaLabel}>
      <BklitFunnelChart
        data={stages.map((stage, index) => ({
          label: stage.label,
          value: stage.value,
          displayValue: formatChartValue(stage.value, format),
          color: shade(index),
        }))}
        orientation="horizontal"
        showLabels={false}
        showValues={false}
        showPercentage={false}
        hoveredIndex={active}
        onHoverChange={setActive}
        staggerDelay={reduced ? 0 : undefined}
        style={{ height }}
      />
      <ol className="mt-2 grid" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }}>
        {stages.map((stage, index) => {
          const previous = index === 0 ? null : stages[index - 1].value
          const rate = previous ? Math.round((stage.value / previous) * 100) : null
          const body = (
            <>
              <span className="block text-[11.5px] text-ink-3">{stage.label}</span>
              <span className="num block text-[15px] font-semibold">{formatChartValue(stage.value, format)}</span>
              <span className="num block text-[11px] text-ink-3">
                {rate === null ? " " : `${rate} % de l'étape précédente`}
              </span>
            </>
          )
          return (
            <li
              key={stage.id}
              className={cn("px-1 text-center", active !== null && active !== index && "opacity-50")}
              onPointerEnter={() => setActive(index)}
              onPointerLeave={() => setActive(null)}
            >
              {stage.href ? (
                <Link href={stage.href} className="block rounded-md hover:bg-brand-wash">
                  {body}
                </Link>
              ) : (
                body
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

/* -------------------------------------------------------------------------- */

/**
 * A reading against zones — bklit's gauge, as a half dial. The zone bands are
 * drawn at all times so the reader sees where the thresholds sit before
 * reading the needle; the figure and the zone it falls in sit underneath.
 */
export function GaugeChart({
  value,
  min = 0,
  max,
  zones,
  label,
  format = "ratio",
  caption,
  ariaLabel,
}: {
  value: number | null
  min?: number
  max: number
  /** Ascending upper bounds; the last one should be `max`. */
  zones: { to: number; color: string; label: string }[]
  label: string
  format?: ChartFormat
  /** Replaces the formatted value in the centre, e.g. "84 %". */
  caption?: { value: string; label: string }
  ariaLabel?: string
}) {
  const reduced = useReducedMotion()
  const span = max - min || 1
  const pct = (v: number) => Math.max(0, Math.min(100, ((v - min) / span) * 100))
  const zone =
    value === null ? null : (zones.find((entry) => value <= entry.to) ?? zones[zones.length - 1])

  return (
    <div className="mx-auto w-full max-w-[300px]" role="img" aria-label={ariaLabel}>
      <div className="relative">
        <Gauge
          value={value === null ? 0 : pct(value)}
          startAngle={180}
          endAngle={360}
          arcStyle="solid"
          arcThickness={0.08}
          zones={zones.map((entry, index) => ({
            from: index === 0 ? 0 : pct(zones[index - 1].to),
            to: pct(entry.to),
            color: entry.color,
          }))}
          zoneDisplay="band"
          activeFill={zone?.color ?? "var(--sx-ink-3)"}
          inactiveFill="var(--sx-sunken)"
          needle={{ variant: "line", color: "var(--sx-ink)", length: 0.62 }}
          minWidth={180}
          enterTransition={reduced ? { duration: 0 } : undefined}
        />
        <div className="pointer-events-none absolute inset-x-0 bottom-1 text-center">
          <div className="num text-[28px] leading-none font-semibold tracking-[-0.02em]">
            {caption ? caption.value : value === null ? "—" : formatChartValue(value, format)}
          </div>
          <div className="mt-1 text-[11.5px] text-ink-3">
            {caption ? caption.label : zone ? zone.label : label}
          </div>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap justify-center gap-3 text-[11px] text-ink-3">
        {zones.map((entry) => (
          <span key={entry.label} className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-full" style={{ background: entry.color }} />
            {entry.label}
          </span>
        ))}
      </div>
    </div>
  )
}

/* -------------------------------------------------------------------------- */

const HEAT_LEVELS = [
  "var(--chart-scale-01)",
  "var(--chart-scale-02)",
  "var(--chart-scale-03)",
  "var(--chart-scale-04)",
  "var(--chart-scale-05)",
] as const

/** Navigates to the hovered day's link on click; must sit inside the provider. */
function HeatmapClickArea({
  columns,
  hrefs,
  children,
}: {
  columns: HeatmapColumn[]
  hrefs?: Record<string, string>
  children: React.ReactNode
}) {
  const router = useRouter()
  const { hoveredCell } = useHeatmapInteraction()
  const bin = hoveredCell ? columns[hoveredCell.column]?.bins[hoveredCell.row] : undefined
  const href = bin && hrefs ? hrefs[isoDay(bin.date)] : undefined
  return (
    <div
      className={cn(href && "cursor-pointer")}
      onClick={() => {
        if (href) router.push(href)
      }}
    >
      {children}
    </div>
  )
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10)

/**
 * A calendar heatmap — bklit's heatmap chart: one column per week, one row per
 * weekday, darker for busier days. It answers what monthly bars cannot: which
 * days a deadline lands on, and whether a busy month is busy throughout or on
 * two days at the end of it.
 *
 * `days` is contiguous, one entry per calendar day; the server builds it so the
 * grid never has to guess a calendar. A day listed in `hrefs` opens that link
 * on click.
 */
export function CalendarHeatmap({
  days,
  unit = "bons",
  details,
  hrefs,
  ariaLabel,
}: {
  days: { date: string; value: number }[]
  unit?: string
  /** Extra line in a day's tooltip, by `yyyy-mm-dd`. */
  details?: Record<string, string>
  hrefs?: Record<string, string>
  ariaLabel?: string
}) {
  const reduced = useReducedMotion()

  const columns = React.useMemo<HeatmapColumn[]>(() => {
    const result: HeatmapColumn[] = []
    days.forEach((day, index) => {
      const column = Math.floor(index / 7)
      if (!result[column]) result[column] = { bin: column, bins: [] }
      result[column].bins.push({
        bin: index % 7,
        count: day.value,
        date: new Date(`${day.date}T00:00:00Z`),
      })
    })
    return result
  }, [days])

  const max = Math.max(1, ...days.map((day) => day.value))
  const colorScale = React.useCallback(
    (count: number | null | undefined) => {
      const value = count ?? 0
      return HEAT_LEVELS[value <= 0 ? 0 : Math.min(4, Math.ceil((value / max) * 4))]
    },
    [max]
  )

  if (days.length === 0) return null
  const weekStartDay = new Date(`${days[0].date}T00:00:00Z`).getUTCDay() as 0 | 1 | 2 | 3 | 4 | 5 | 6

  return (
    <div role="img" aria-label={ariaLabel}>
      <HeatmapInteractionProvider>
        <HeatmapClickArea columns={columns} hrefs={hrefs}>
          <HeatmapInteractionBoundary>
            <HeatmapChart
              data={columns}
              layout="fluid"
              gap={3}
              colorScale={colorScale}
              levelColors={[...HEAT_LEVELS]}
              weekStartDay={weekStartDay}
              margin={{ top: 22, right: 4, bottom: 0, left: 34 }}
              animate={!reduced}
            >
              <HeatmapCells cornerRadius={3} />
              <HeatmapXAxis />
              <HeatmapYAxis />
              <HeatmapTooltip
                instant={reduced}
                formatLabel={(count, date) => {
                  const base =
                    count === 0 ? `Aucun ${unit === "bons" ? "bon" : "élément"}` : `${formatNumber(count)} ${unit}`
                  const extra = details?.[isoDay(date)]
                  return extra ? `${base} · ${extra}` : base
                }}
              />
            </HeatmapChart>
            <div className="mt-2 flex justify-end">
              <HeatmapLegend lessLabel="Moins" moreLabel="Plus" />
            </div>
          </HeatmapInteractionBoundary>
        </HeatmapClickArea>
      </HeatmapInteractionProvider>
    </div>
  )
}

/* -------------------------------------------------------------------------- */

/**
 * Ranked rows as horizontal bars — bklit's bar chart, laid on its side. The
 * value is printed at the end of each bar, so the length is a reading aid, not
 * the only way to the number.
 */
export function HorizontalBars({
  rows,
  labelWidth = 130,
  format = "number",
  rowHeight = 30,
  ariaLabel,
}: {
  rows: {
    id: string
    label: string
    value: number
    color?: string
    href?: string
  }[]
  labelWidth?: number
  /** Kept for callers that sized the old value column; the value now sits on the bar. */
  valueWidth?: number
  format?: ChartFormat
  rowHeight?: number
  ariaLabel?: string
}) {
  const reduced = useReducedMotion()
  const router = useRouter()
  const [hovered, setHovered] = React.useState<number | null>(null)

  const data = React.useMemo(
    () =>
      rows.map((row) => ({
        name: row.label,
        value: row.value,
        color: row.color ?? "var(--sx-brand)",
      })),
    [rows]
  )

  if (rows.length === 0) return null
  const linked = rows.some((row) => row.href)
  const target = hovered === null ? undefined : rows[hovered]?.href

  return (
    <div role="img" aria-label={ariaLabel}>
      <div
        style={{ height: rows.length * rowHeight + 8 }}
        className={cn(target && "cursor-pointer")}
        onClick={() => {
          if (target) router.push(target)
        }}
      >
        <BarChart
          data={data}
          xDataKey="name"
          orientation="horizontal"
          aspectRatio="auto"
          className="h-full"
          barGap={0.35}
          margin={{ top: 4, right: 56, bottom: 4, left: labelWidth }}
          animationDuration={reduced ? 0 : undefined}
        >
          <Bar
            dataKey="value"
            colorKey="color"
            lineCap={3}
            animate={!reduced}
            showValue
            valueLabelFormatter={(value) => formatChartValue(value, format)}
          />
          <BarYAxis />
          <ChartTooltip
            showDatePill={false}
            rows={(point) => [
              {
                color: String(point.color),
                label: String(point.name),
                value: formatChartValue(Number(point.value), format),
              },
            ]}
          />
          {linked ? <HoverIndexReporter onChange={setHovered} /> : null}
        </BarChart>
      </div>
      {linked ? (
        <ul className="sr-only">
          {rows.map((row) =>
            row.href ? (
              <li key={row.id}>
                <Link href={row.href}>
                  {row.label} : {formatChartValue(row.value, format)}
                </Link>
              </li>
            ) : null
          )}
        </ul>
      ) : null}
    </div>
  )
}

/* -------------------------------------------------------------------------- */

/**
 * Signed balances around a zero line — bklit's bar chart on its side, with
 * surpluses in ok and deficits in alert. Each bar opens its row's link.
 */
export function DivergingBars({
  rows,
  format = "currency",
  labelWidth = 150,
  ariaLabel,
}: {
  rows: { id: string; label: string; value: number; href?: string }[]
  format?: ChartFormat
  labelWidth?: number
  ariaLabel?: string
}) {
  return (
    <HorizontalBars
      rows={rows.map((row) => ({
        ...row,
        color: row.value < 0 ? "var(--sx-alert)" : "var(--sx-ok)",
      }))}
      format={format}
      labelWidth={labelWidth}
      ariaLabel={ariaLabel}
    />
  )
}
