/**
 * The dashboard's period selector, as a URL parameter (`?periode=90j`).
 *
 * Shared by the server page that reads it and the client toggle that writes
 * it, so a shared link restores the same view. Anything unrecognised falls back
 * to twelve months, which is what the dashboard showed before it had a choice.
 */

export const DASHBOARD_PERIODS = ["30j", "90j", "12m"] as const

export type DashboardPeriod = (typeof DASHBOARD_PERIODS)[number]

export type PeriodSpec = {
  /** Toggle label. */
  label: string
  /** "sur 12 mois", for captions and deltas. */
  caption: string
  /** Length of the window, in days. */
  days: number
  /** Granularity of the time series: one point per day, week or month. */
  unit: "day" | "week" | "month"
  /** Number of points in the time series. */
  points: number
}

export const PERIOD_SPECS: Record<DashboardPeriod, PeriodSpec> = {
  "30j": { label: "30 j", caption: "sur 30 jours", days: 30, unit: "day", points: 30 },
  "90j": { label: "90 j", caption: "sur 90 jours", days: 90, unit: "week", points: 13 },
  "12m": { label: "12 mois", caption: "sur 12 mois", days: 365, unit: "month", points: 12 },
}

export const DEFAULT_PERIOD: DashboardPeriod = "12m"

export function parseDashboardPeriod(value: string | string[] | undefined): DashboardPeriod {
  const raw = Array.isArray(value) ? value[0] : value
  return (DASHBOARD_PERIODS as readonly string[]).includes(raw ?? "")
    ? (raw as DashboardPeriod)
    : DEFAULT_PERIOD
}
