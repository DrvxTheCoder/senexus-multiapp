/**
 * Dashboard view of the 730-day interim ceiling: how cumulative interim days
 * are bucketed and which buckets are vigilance or breach.
 *
 * One definition, imported by the SQL aggregates and by the client charts, so
 * the gauge zones, the bucket bars, the client matrix columns and the links
 * they drill into can never disagree about where "vigilance" starts.
 *
 * The legal rule itself (what counts, overlaps, per employer) stays in
 * src/server/domain/interim-ceiling.ts. Note that the meter on employee rows
 * turns ochre at 85 % of the ceiling (621 days, INTERIM_WARNING_DAYS); the
 * dashboard buckets use the round 650 the business reports against.
 */

import { INTERIM_CEILING_DAYS } from "@/lib/interim-ceiling-rule"

/** The legal ceiling, from the one shared definition. */
export const CEILING_LIMIT_DAYS = INTERIM_CEILING_DAYS

/** Where the dashboard's vigilance zone starts. */
export const CEILING_VIGILANCE_DAYS = 650

export type CeilingBucketKey = "lt180" | "lt365" | "lt550" | "lt650" | "lt730" | "over"

export type CeilingBucketDef = {
  key: CeilingBucketKey
  label: string
  /** Matrix column heading: shorter. */
  short: string
  /** Inclusive lower bound, in days. */
  min: number
  /** Inclusive upper bound, or null for the open-ended breach bucket. */
  max: number | null
  zone: "conforme" | "vigilance" | "depassement"
}

export const CEILING_BUCKETS: readonly CeilingBucketDef[] = [
  { key: "lt180", label: "Moins de 180 j", short: "< 180 j", min: 0, max: 179, zone: "conforme" },
  { key: "lt365", label: "180 – 365 j", short: "180 – 365", min: 180, max: 364, zone: "conforme" },
  { key: "lt550", label: "365 – 550 j", short: "365 – 550", min: 365, max: 549, zone: "conforme" },
  {
    key: "lt650",
    label: "550 – 650 j",
    short: "550 – 650",
    min: 550,
    max: CEILING_VIGILANCE_DAYS - 1,
    zone: "conforme",
  },
  {
    key: "lt730",
    label: "650 – 730 j",
    short: "650 – 730",
    min: CEILING_VIGILANCE_DAYS,
    max: CEILING_LIMIT_DAYS - 1,
    zone: "vigilance",
  },
  {
    key: "over",
    label: "Au-delà de 730 j",
    short: "> 730 j",
    min: CEILING_LIMIT_DAYS,
    max: null,
    zone: "depassement",
  },
]

/** Bucket colours, as tokens: the last two are load-bearing, not decorative. */
export const CEILING_BUCKET_COLORS: Record<CeilingBucketKey, string> = {
  lt180: "var(--chart-3)",
  lt365: "var(--chart-4)",
  lt550: "var(--chart-5)",
  lt650: "var(--chart-1)",
  lt730: "var(--sx-signal)",
  over: "var(--sx-alert)",
}
