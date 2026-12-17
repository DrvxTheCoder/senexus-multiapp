/**
 * La durée d'un contrat, comme un contrat l'écrit.
 *
 * `01/06/2026 → 31/05/2027` is « 1 an », not « 365 jours »: contracts state
 * their term in calendar units, with the end date **included**, exactly as
 * `spanDays` counts it in `contract-period.ts`. So the span is measured to the
 * day *after* the end date, and whole months are taken first, anchored on the
 * start day — the 31st of a month that has no 31st clamps to its last day.
 *
 * Arithmetic is in UTC: the dates are stored at UTC midnight, and a server
 * east or west of Dakar must not slip a day.
 */

export type ContractSpan = { years: number; months: number; days: number }

const DAY = 86_400_000

const daysInMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month + 1, 0)).getUTCDate()

/** `null` when the end precedes the start. */
export function contractSpan(
  start: Date,
  endInclusive: Date
): ContractSpan | null {
  const from = Date.UTC(
    start.getUTCFullYear(),
    start.getUTCMonth(),
    start.getUTCDate()
  )
  const to =
    Date.UTC(
      endInclusive.getUTCFullYear(),
      endInclusive.getUTCMonth(),
      endInclusive.getUTCDate()
    ) + DAY
  if (to <= from) return null

  const y = start.getUTCFullYear()
  const m = start.getUTCMonth()
  const d = start.getUTCDate()
  const anchor = (offset: number) => {
    const year = y + Math.floor((m + offset) / 12)
    const month = (m + offset) % 12
    return Date.UTC(year, month, Math.min(d, daysInMonth(year, month)))
  }

  const end = new Date(to)
  let months = (end.getUTCFullYear() - y) * 12 + (end.getUTCMonth() - m)
  while (months > 0 && anchor(months) > to) months -= 1

  return {
    years: Math.floor(months / 12),
    months: months % 12,
    days: Math.round((to - anchor(months)) / DAY),
  }
}

/** « 1 an », « 1 an et 6 mois », « 2 mois et 15 jours ». */
export function durationProse(span: ContractSpan): string {
  const parts = [
    span.years ? `${span.years} an${span.years > 1 ? "s" : ""}` : null,
    span.months ? `${span.months} mois` : null,
    span.days ? `${span.days} jour${span.days > 1 ? "s" : ""}` : null,
  ].filter((part): part is string => part !== null)

  if (parts.length === 0) return "0 jour"
  if (parts.length === 1) return parts[0]
  return `${parts.slice(0, -1).join(", ")} et ${parts.at(-1)}`
}

const UNITS = [
  "zéro",
  "un",
  "deux",
  "trois",
  "quatre",
  "cinq",
  "six",
  "sept",
  "huit",
  "neuf",
]

/** « quatre (4) » — how a contract counts its originals. */
export function copiesInWords(count: number): string {
  const word = UNITS[count] ?? String(count)
  return `${word} (${count})`
}

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
]

/** « 1er juin 2026 » — the prose date of an article. UTC, like the rest. */
export function longDate(value: Date): string {
  const day = value.getUTCDate()
  return `${day === 1 ? "1er" : day} ${MONTHS[value.getUTCMonth()]} ${value.getUTCFullYear()}`
}

/** « 01/06/2026 », in UTC. */
export function numericDate(value: Date): string {
  const day = String(value.getUTCDate()).padStart(2, "0")
  const month = String(value.getUTCMonth() + 1).padStart(2, "0")
  return `${day}/${month}/${value.getUTCFullYear()}`
}
