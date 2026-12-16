/**
 * Conventions collectives, as the browser sees them.
 *
 * The catalogue (`conventions` / `convention_categories`, loaded from
 * `prisma/data/conventions-collectives-senegal.json`) is an **input aid, not a
 * constraint**: grids change, and a firm may work under a convention or a
 * category the catalogue does not hold yet. A contract therefore stores its
 * convention and category as text — copied from the catalogue or typed — and
 * only optionally links to the catalogue row, which is what supplies the
 * minimum salary.
 */

export type ConventionCategoryOption = {
  id: string
  /** Collège: « Ouvriers », « Cadres »… */
  group: string
  /** Catégorie or échelon within the collège. */
  name: string
  /** Minimum gross monthly salary, FCFA. */
  monthlyMin: number
  /** Minimum hourly rate, FCFA. */
  hourlyMin: number
}

export type ConventionOption = {
  id: string
  name: string
  year: number | null
  sector: string
  categories: ConventionCategoryOption[]
}

/** What the contract and employee forms load once, when first opened. */
export type ContractFormCatalog = {
  conventions: ConventionOption[]
  /** Convention names used by this firm's contracts, most used first — catalogue or typed. */
  usedConventions: string[]
  /** Categories this firm typed by hand, with the convention they were typed under. */
  customCategories: { convention: string; category: string }[]
  /** Positions already used in this firm, most frequent first. */
  positions: string[]
}

/**
 * A contract's classification as the form holds it. `categoryId` is set only
 * when the category comes from the catalogue; the two names are what is stored.
 */
export type ClassificationValue = {
  conventionName: string
  categoryName: string
  categoryId: string
}

export const EMPTY_CLASSIFICATION: ClassificationValue = {
  conventionName: "",
  categoryName: "",
  categoryId: "",
}

/** How a catalogue convention is named on a contract: its name and grid year. */
export const conventionLabel = (convention: {
  name: string
  year: number | null
}) =>
  convention.year ? `${convention.name} ${convention.year}` : convention.name

/** How a catalogue category is named on a contract. */
export const categoryLabel = (category: { name: string; group: string }) =>
  `${category.name} · ${category.group}`

/** The one-line summary of a classification, for cards and recaps. */
export function classificationSummary(value: {
  conventionName?: string | null
  categoryName?: string | null
}): string {
  return [value.categoryName, value.conventionName].filter(Boolean).join(" — ")
}

const fold = (value: string) =>
  value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim()

/** Finds the catalogue convention a stored name refers to, if any. */
export function findConvention(
  conventions: readonly ConventionOption[],
  name: string
): ConventionOption | undefined {
  const key = fold(name)
  if (!key) return undefined
  return conventions.find(
    (convention) => fold(conventionLabel(convention)) === key
  )
}
