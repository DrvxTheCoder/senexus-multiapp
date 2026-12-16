/**
 * The employee picker's data, client-safe.
 *
 * "Récemment utilisés" is this browser's own memory of who was picked, per
 * firm: the people a user just worked on are the ones they are most likely to
 * pick again (a batch of contracts, a leave entered after a call). It is a
 * convenience only — nothing depends on it, and a private window simply starts
 * with an empty list.
 */

export type EmployeePickerOption = {
  id: string
  name: string
  matricule: string
  jobTitle?: string | null
  /**
   * Cumulative interim days in this firm. `null`: no interim history;
   * `undefined`: not loaded for this picker.
   */
  interimDays?: number | null
}

const RECENT_LIMIT = 5
const key = (firmSlug: string) => `sx:recent-employees:${firmSlug}`

export function readRecentEmployees(firmSlug: string): string[] {
  if (typeof window === "undefined") return []
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(key(firmSlug)) ?? "[]"
    )
    return Array.isArray(parsed)
      ? parsed
          .filter((id): id is string => typeof id === "string")
          .slice(0, RECENT_LIMIT)
      : []
  } catch {
    return []
  }
}

export function rememberEmployee(firmSlug: string, employeeId: string): void {
  if (typeof window === "undefined" || !employeeId) return
  try {
    const next = [
      employeeId,
      ...readRecentEmployees(firmSlug).filter((id) => id !== employeeId),
    ]
    window.localStorage.setItem(
      key(firmSlug),
      JSON.stringify(next.slice(0, RECENT_LIMIT))
    )
  } catch {
    // Storage full or disabled: the list is a convenience, not a feature.
  }
}

/** Two initials, from the first and last words of a name. */
export function initialsOf(name: string): string {
  // A year or a number is not an initial: "Commerce 2023" reads "C", not "C2".
  const words = name
    .trim()
    .split(/\s+/)
    .filter((word) => word && !/^\d/.test(word))
  if (words.length === 0) return "?"
  const first = words[0][0] ?? ""
  const last = words.length > 1 ? (words[words.length - 1][0] ?? "") : ""
  return (first + last).toUpperCase()
}
