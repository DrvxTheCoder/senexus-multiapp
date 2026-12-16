"use client"

import * as React from "react"

import {
  EntityCombobox,
  type EntityOption,
} from "@/components/forms/entity-combobox"
import { Field } from "@/components/forms/form-field"
import {
  categoryLabel,
  conventionLabel,
  findConvention,
  type ClassificationValue,
  type ContractFormCatalog,
  type ConventionCategoryOption,
} from "@/lib/conventions"
import { formatNumber } from "@/lib/format"

/**
 * Convention collective, then catégorie: two linked pickers.
 *
 * The catalogue is a help, not a gate. Both fields accept a value typed by
 * hand (« Utiliser … »), and both may stay empty: grids change, and a firm may
 * work under one the catalogue does not hold yet. What a firm typed before is
 * offered again, beside the catalogue.
 *
 * The category list follows the convention: picking a convention clears the
 * category and moves focus to it, as the two are one decision.
 */

const customOption = (label: string): EntityOption => ({
  value: `custom:${label}`,
  label,
  hint: "Saisie libre",
  custom: true,
})

function CategoryCount({ count }: { count: number }) {
  return (
    <span className="mono num rounded-full border border-line bg-sub px-1.5 py-px text-[11px] whitespace-nowrap text-ink-3">
      {count} cat.
    </span>
  )
}

function MinimumBadge({ amount }: { amount: number }) {
  return (
    <span
      title="Salaire mensuel brut minimum"
      className="mono num rounded-full border border-line bg-sub px-1.5 py-px text-[11px] whitespace-nowrap text-ink-2"
    >
      {formatNumber(amount)} F
    </span>
  )
}

/** The catalogue row a classification points at, when it points at one. */
export function catalogCategory(
  catalog: ContractFormCatalog | null,
  value: ClassificationValue
): ConventionCategoryOption | null {
  if (!catalog || !value.categoryId) return null
  for (const convention of catalog.conventions) {
    const found = convention.categories.find(
      (category) => category.id === value.categoryId
    )
    if (found) return found
  }
  return null
}

export function ClassificationFields({
  idPrefix,
  catalog,
  failed,
  value,
  onChange,
  conventionError,
  categoryError,
  disabled,
}: {
  idPrefix: string
  catalog: ContractFormCatalog | null
  /** The catalogue could not load: both fields fall back to free entry. */
  failed?: boolean
  value: ClassificationValue
  onChange: (next: ClassificationValue) => void
  conventionError?: string
  categoryError?: string
  disabled?: boolean
}) {
  const conventionId = `${idPrefix}-convention`
  const categoryId = `${idPrefix}-category`
  const categoryTrigger = React.useRef<HTMLButtonElement>(null)
  const loading = !catalog && !failed

  const conventions = React.useMemo(() => catalog?.conventions ?? [], [catalog])
  const catalogConvention = findConvention(conventions, value.conventionName)

  /* ---- convention options ---------------------------------------------- */
  const conventionOptions = React.useMemo(() => {
    const fromCatalog: EntityOption[] = conventions.map((convention) => ({
      value: convention.id,
      label: conventionLabel(convention),
      hint: convention.sector,
      keywords: String(convention.year ?? ""),
      avatar: "square",
      meta: <CategoryCount count={convention.categories.length} />,
    }))
    // Conventions this firm typed by hand, offered like the others.
    const typed = (catalog?.usedConventions ?? [])
      .filter((name) => !findConvention(conventions, name))
      .map(customOption)
    return [...fromCatalog, ...typed]
  }, [catalog, conventions])

  const mostUsed = React.useMemo(() => {
    const byLabel = new Map(
      conventionOptions.map((option) => [option.label.toLowerCase(), option])
    )
    return (catalog?.usedConventions ?? [])
      .map((name) => byLabel.get(name.toLowerCase()))
      .filter((option): option is EntityOption => Boolean(option))
      .slice(0, 5)
  }, [catalog, conventionOptions])

  const selectedConvention: EntityOption | null = !value.conventionName
    ? null
    : catalogConvention
      ? (conventionOptions.find(
          (option) => option.value === catalogConvention.id
        ) ?? null)
      : customOption(value.conventionName)

  /* ---- category options ------------------------------------------------ */
  const categoryOptions = React.useMemo(() => {
    const fromCatalog: EntityOption[] = (
      catalogConvention?.categories ?? []
    ).map((category) => ({
      value: category.id,
      label: category.name,
      hint: category.group,
      meta: <MinimumBadge amount={category.monthlyMin} />,
    }))
    const key = value.conventionName.trim().toLowerCase()
    const typed = (catalog?.customCategories ?? [])
      .filter((entry) => entry.convention.trim().toLowerCase() === key)
      .map((entry) => customOption(entry.category))
    return [...fromCatalog, ...typed]
  }, [catalog, catalogConvention, value.conventionName])

  const selectedCategory: EntityOption | null = value.categoryId
    ? (categoryOptions.find((option) => option.value === value.categoryId) ??
      (value.categoryName ? customOption(value.categoryName) : null))
    : value.categoryName
      ? customOption(value.categoryName)
      : null

  const categoryDisabled = disabled || !value.conventionName

  return (
    <>
      <Field
        label="Convention collective"
        htmlFor={conventionId}
        hint={
          failed
            ? "Catalogue indisponible : saisissez la convention."
            : loading
              ? "Chargement du catalogue…"
              : undefined
        }
        error={conventionError}
      >
        <EntityCombobox
          id={conventionId}
          value={selectedConvention}
          onChange={(option) => {
            const name = option
              ? option.custom
                ? option.label
                : conventionLabel(
                    conventions.find((c) => c.id === option.value) ?? {
                      name: option.label,
                      year: null,
                    }
                  )
              : ""
            if (name === value.conventionName) return
            onChange({ conventionName: name, categoryName: "", categoryId: "" })
            // The category is the next decision; take the user there. After
            // the popup has closed and handed focus back, not before.
            if (name)
              window.setTimeout(() => categoryTrigger.current?.focus(), 0)
          }}
          options={conventionOptions}
          recent={mostUsed}
          recentTitle="Les plus utilisées"
          noun="conventions"
          limit={6}
          browseLimit={8}
          creatable
          placeholder="Aucune — rechercher…"
          searchPlaceholder="Nom, secteur ou année…"
          popupMinWidth="27rem"
          invalid={Boolean(conventionError)}
          describedBy={conventionError ? `${conventionId}-error` : undefined}
          disabled={disabled}
        />
      </Field>

      <Field label="Catégorie" htmlFor={categoryId} error={categoryError}>
        <EntityCombobox
          id={categoryId}
          triggerRef={categoryTrigger}
          value={selectedCategory}
          onChange={(option) => {
            if (!option) {
              onChange({ ...value, categoryName: "", categoryId: "" })
              return
            }
            if (option.custom) {
              onChange({ ...value, categoryName: option.label, categoryId: "" })
              return
            }
            const category = catalogConvention?.categories.find(
              (c) => c.id === option.value
            )
            onChange({
              ...value,
              categoryName: category ? categoryLabel(category) : option.label,
              categoryId: category?.id ?? "",
            })
          }}
          options={categoryOptions}
          title={
            catalogConvention
              ? `${catalogConvention.categories.length} catégories`
              : undefined
          }
          noun="catégories"
          limit={8}
          browseLimit={60}
          creatable
          placeholder={
            value.conventionName
              ? "Rechercher une catégorie…"
              : "Choisissez d'abord une convention"
          }
          searchPlaceholder="Catégorie ou collège (ex. cadres, P3)…"
          popupMinWidth="27rem"
          invalid={Boolean(categoryError)}
          describedBy={categoryError ? `${categoryId}-error` : undefined}
          disabled={categoryDisabled}
        />
      </Field>
    </>
  )
}
