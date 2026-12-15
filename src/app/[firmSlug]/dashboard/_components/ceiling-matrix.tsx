"use client"

import Link from "next/link"

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { CEILING_BUCKETS, type CeilingBucketKey } from "@/lib/ceiling-buckets"
import { formatNumber } from "@/lib/format"
import { cn } from "@/lib/utils"

/**
 * Interim staff by client and by bucket of cumulative days.
 *
 * bklit's heatmap is a calendar (weeks × weekdays) and documents no matrix
 * layout, so this is a plain CSS grid on the same tokens: cells tinted by the
 * brand scale, the two risk columns by the alert scale, so the eye goes to the
 * right-hand edge first. Every cell is a link to the employee list filtered on
 * that client and that bucket; the totals are printed, not only implied.
 */

export type CeilingMatrixRow = {
  id: string | null
  name: string
  counts: Record<CeilingBucketKey, number>
  total: number
  /** Per-bucket link; absent for a cell that has no list to open. */
  hrefs: Partial<Record<CeilingBucketKey, string>>
}

export function CeilingMatrix({
  rows,
  columnTotals,
  total,
  ariaLabel,
}: {
  rows: CeilingMatrixRow[]
  columnTotals: Record<CeilingBucketKey, number>
  total: number
  ariaLabel: string
}) {
  const risk = (key: CeilingBucketKey) =>
    CEILING_BUCKETS.find((bucket) => bucket.key === key)?.zone !== "conforme"

  // Each scale saturates on its own maximum, so three people over the line read
  // as loudly as thirty within it.
  const max = (riskOnly: boolean) =>
    Math.max(
      1,
      ...rows.flatMap((row) =>
        CEILING_BUCKETS.filter((bucket) => risk(bucket.key) === riskOnly).map(
          (bucket) => row.counts[bucket.key]
        )
      )
    )
  const maxSafe = max(false)
  const maxRisk = max(true)

  const shade = (key: CeilingBucketKey, value: number) => {
    if (value === 0) return { background: "var(--sx-sunken)", strong: false }
    const isRisk = risk(key)
    const ratio = value / (isRisk ? maxRisk : maxSafe)
    const pct = Math.round(18 + ratio * 72)
    const base = isRisk ? "var(--sx-alert)" : "var(--sx-brand)"
    return {
      background: `color-mix(in oklch, ${base} ${pct}%, var(--sx-surface))`,
      strong: pct >= 55,
    }
  }

  return (
    <div role="table" aria-label={ariaLabel} className="overflow-x-auto">
      {/* The total column drops out on a phone: two templates, not a hidden cell,
          so the grid never shifts a value into the wrong column. */}
      <div className="grid grid-cols-[minmax(84px,1fr)_repeat(6,minmax(28px,1fr))] gap-[3px] text-[12.5px] sm:grid-cols-[minmax(96px,150px)_repeat(6,minmax(0,1fr))_48px]">
        <div role="row" className="contents">
          <span role="columnheader" />
          {CEILING_BUCKETS.map((bucket) => (
            <span
              role="columnheader"
              key={bucket.key}
              className={cn(
                "px-0.5 pb-1.5 text-center text-[11px] leading-tight",
                risk(bucket.key) ? "font-medium text-alert" : "text-ink-3"
              )}
            >
              {bucket.short}
            </span>
          ))}
          <span role="columnheader" className="pb-1.5 text-right text-[11px] text-ink-3 max-sm:hidden">
            Total
          </span>
        </div>

        {rows.map((row) => (
          <div role="row" key={row.id ?? "none"} className="contents">
            <span role="rowheader" className="flex min-w-0 items-center pr-2 text-ink-2">
              <span className="truncate">{row.name}</span>
            </span>
            {CEILING_BUCKETS.map((bucket) => {
              const value = row.counts[bucket.key]
              const { background, strong } = shade(bucket.key, value)
              const href = value > 0 ? row.hrefs[bucket.key] : undefined
              const cellClass = cn(
                "num grid h-[34px] place-items-center rounded-[5px] font-medium outline-none transition-[box-shadow] duration-150",
                strong ? "text-[var(--sx-surface)]" : value === 0 ? "text-ink-3" : "text-ink",
                href && "hover:ring-1 hover:ring-ink focus-visible:ring-2 focus-visible:ring-brand"
              )
              const share = row.total === 0 ? 0 : Math.round((value / row.total) * 100)
              return (
                <Tooltip key={bucket.key}>
                  <TooltipTrigger
                    role="cell"
                    aria-label={`${row.name}, ${bucket.label} : ${value} intérimaires`}
                    render={href ? <Link href={href} /> : <span />}
                    className={cellClass}
                    style={{ background }}
                  >
                    {value}
                  </TooltipTrigger>
                  <TooltipContent>
                    <span className="font-medium">{row.name}</span>
                    <span>
                      {bucket.label} : {formatNumber(value)} intérimaire{value > 1 ? "s" : ""} ·{" "}
                      {share} %
                    </span>
                  </TooltipContent>
                </Tooltip>
              )
            })}
            <span role="cell" className="num flex items-center justify-end text-[12px] text-ink-3 max-sm:hidden">
              {formatNumber(row.total)}
            </span>
          </div>
        ))}

        <div role="row" className="contents">
          <span role="rowheader" className="flex items-center pt-1 text-ink-3">
            Total
          </span>
          {CEILING_BUCKETS.map((bucket) => (
            <span
              role="cell"
              key={bucket.key}
              className={cn(
                "num pt-1 text-center font-semibold",
                risk(bucket.key) && columnTotals[bucket.key] > 0 ? "text-alert" : "text-ink"
              )}
            >
              {formatNumber(columnTotals[bucket.key])}
            </span>
          ))}
          <span role="cell" className="num pt-1 text-right font-semibold max-sm:hidden">
            {formatNumber(total)}
          </span>
        </div>
      </div>
    </div>
  )
}
