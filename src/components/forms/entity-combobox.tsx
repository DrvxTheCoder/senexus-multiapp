"use client"

import * as React from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  MultiplicationSignIcon,
  PlusSignIcon,
} from "@hugeicons/core-free-icons"

import { selectTriggerClass } from "@/components/forms/form-field"
import { Avatar } from "@/components/primitives"
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
} from "@/components/ui/combobox"
import { initialsOf } from "@/lib/employee-picker"
import { cn } from "@/lib/utils"

/**
 * A searchable picker for **registers**: employees, clients, conventions,
 * categories — lists that grow without limit and are found by typing, not by
 * scrolling.
 *
 * It is the existing `ComboboxSelect` grammar (a trigger that opens a popup
 * with its own search box, on ReUI's Base UI combobox) with what a register of
 * a few hundred rows needs on top:
 *
 * - **A short list.** Without a query, the recent or most-used rows; with one,
 *   the best few matches and a line saying how many more there are, so the
 *   list stays readable and the user knows to keep typing.
 * - **Ranked matches.** Every typed word must appear (accents and case folded
 *   away), and rows whose name *starts* with the query come first: "ba" finds
 *   Babacar before Alioune Ba.
 * - **Free entry**, when `creatable`: the query itself becomes an option, for a
 *   value the register does not hold yet (a convention the catalogue lacks).
 *
 * Controlled by option objects rather than ids, so a free entry — which has no
 * id — round-trips like any other. The caller maps options to form values.
 */

export type EntityOption = {
  value: string
  /** The main line, and what the closed field shows. */
  label: string
  /** A second line: a matricule, a sector. Searchable. */
  hint?: string
  hintMono?: boolean
  /** Searched but not shown: a year, a synonym. */
  keywords?: string
  /** Right-hand detail: a badge, a figure. */
  meta?: React.ReactNode
  /** Initials badge: round for people, square for organisations. */
  avatar?: "round" | "square"
  /** A value typed by the user rather than taken from the list. */
  custom?: boolean
}

/* -------------------------------------------------------------------------- */
/* Matching                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Folds one character at a time, so the folded string has the same length as
 * the original and a match position maps straight back for highlighting.
 */
function foldChars(value: string): string[] {
  return Array.from(
    value,
    (char) => char.normalize("NFD")[0]?.toLowerCase()[0] ?? char
  )
}

const fold = (value: string) => foldChars(value).join("")

export function queryTokens(query: string): string[] {
  return fold(query).trim().split(/\s+/).filter(Boolean)
}

const haystack = (option: EntityOption) =>
  fold([option.label, option.hint, option.keywords].filter(Boolean).join(" "))

/**
 * The options matching a query, best first. Ties keep the caller's order —
 * alphabetical for people, the grid's own order for categories.
 */
export function rankOptions(
  options: readonly EntityOption[],
  query: string
): EntityOption[] {
  const tokens = queryTokens(query)
  if (tokens.length === 0) return [...options]

  const scored: { option: EntityOption; score: number; index: number }[] = []
  options.forEach((option, index) => {
    const text = haystack(option)
    if (!tokens.every((token) => text.includes(token))) return
    const label = fold(option.label)
    const score = label.startsWith(tokens[0])
      ? 0
      : label.split(/[\s'’·.-]+/).some((word) => word.startsWith(tokens[0]))
        ? 1
        : 2
    scored.push({ option, score, index })
  })

  return scored
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .map((entry) => entry.option)
}

/** `text` with every token occurrence wrapped in `<mark>`. */
export function Highlight({
  text,
  tokens,
}: {
  text: string
  tokens: string[]
}) {
  if (tokens.length === 0) return <>{text}</>

  const chars = Array.from(text)
  const folded = foldChars(text).join("")
  // Folded positions are code-unit offsets into a string of one-unit chars,
  // which line up with `chars` because foldChars keeps one char per char.
  const hit = new Array<boolean>(chars.length).fill(false)
  for (const token of tokens) {
    let from = folded.indexOf(token)
    while (from !== -1) {
      for (let i = from; i < from + token.length && i < hit.length; i += 1)
        hit[i] = true
      from = folded.indexOf(token, from + token.length)
    }
  }

  const parts: React.ReactNode[] = []
  let start = 0
  for (let i = 1; i <= chars.length; i += 1) {
    if (i === chars.length || hit[i] !== hit[start]) {
      const piece = chars.slice(start, i).join("")
      parts.push(
        hit[start] ? (
          <mark
            key={start}
            className="rounded-[3px] bg-brand-tint px-px text-inherit"
          >
            {piece}
          </mark>
        ) : (
          piece
        )
      )
      start = i
    }
  }
  return <>{parts}</>
}

/* -------------------------------------------------------------------------- */
/* The widget                                                                  */
/* -------------------------------------------------------------------------- */

const CUSTOM_VALUE = "__custom__"

function OptionRow({
  option,
  tokens,
}: {
  option: EntityOption
  tokens: string[]
}) {
  if (option.value === CUSTOM_VALUE) {
    return (
      <span className="flex min-w-0 items-center gap-2.5">
        <span className="grid size-7 shrink-0 place-items-center rounded-full border border-dashed border-line-2 text-ink-3">
          <HugeiconsIcon icon={PlusSignIcon} size={13} strokeWidth={2} />
        </span>
        <span className="min-w-0 truncate">
          Utiliser « <span className="font-medium">{option.label}</span> »
          <span className="block text-[11.5px] text-ink-3">
            Saisie libre, hors liste
          </span>
        </span>
      </span>
    )
  }

  return (
    <span className="flex w-full min-w-0 items-center gap-2.5">
      {option.avatar ? (
        <Avatar
          initials={initialsOf(option.label)}
          size={28}
          className={option.avatar === "square" ? "rounded-[7px]" : undefined}
        />
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium text-ink">
          <Highlight text={option.label} tokens={tokens} />
        </span>
        {option.hint ? (
          <span
            className={cn(
              "truncate text-[11.5px] text-ink-3",
              option.hintMono && "mono"
            )}
          >
            <Highlight text={option.hint} tokens={tokens} />
          </span>
        ) : null}
      </span>
      {option.meta ? (
        <span className="ml-2 shrink-0">{option.meta}</span>
      ) : null}
    </span>
  )
}

export function EntityCombobox({
  id,
  value,
  onChange,
  options,
  recent,
  recentTitle = "Récemment utilisés",
  title,
  noun,
  limit = 6,
  browseLimit,
  creatable = false,
  clearable = true,
  placeholder = "Rechercher…",
  searchPlaceholder,
  disabled,
  invalid,
  describedBy,
  onBlur,
  triggerRef,
  popupMinWidth,
  className,
  "aria-label": ariaLabel,
}: {
  id: string
  value: EntityOption | null
  onChange: (option: EntityOption | null) => void
  options: readonly EntityOption[]
  /** Shown first, under `recentTitle`, when nothing is typed. */
  recent?: readonly EntityOption[]
  recentTitle?: string
  /** Heading of the unfiltered list when there is no `recent`. */
  title?: string
  /** Plural noun for the footer: "Tapez pour rechercher parmi les 200 employés". */
  noun: string
  /** Matches shown for a query. */
  limit?: number
  /** Rows shown with no query and no `recent`. Defaults to `limit`. */
  browseLimit?: number
  /** Offer the typed text itself as a value. */
  creatable?: boolean
  clearable?: boolean
  placeholder?: string
  searchPlaceholder?: string
  disabled?: boolean
  invalid?: boolean
  describedBy?: string
  onBlur?: () => void
  /** For react-hook-form's focus-on-error. */
  triggerRef?: React.Ref<HTMLButtonElement>
  /** A wider list than the field, for long labels: a CSS length. */
  popupMinWidth?: string
  className?: string
  "aria-label"?: string
}) {
  const [query, setQuery] = React.useState("")
  const tokens = queryTokens(query)
  const typed = query.trim()

  const view = React.useMemo(() => {
    if (!typed) {
      const head = recent && recent.length > 0 ? recent : null
      const rows = head ? [...head] : options.slice(0, browseLimit ?? limit)
      const footer =
        options.length > rows.length
          ? `Tapez pour rechercher parmi les ${options.length} ${noun}`
          : null
      return {
        rows,
        heading: head ? recentTitle : (title ?? null),
        footer,
        empty: false,
      }
    }

    const matches = rankOptions(options, typed)
    const rows = matches.slice(0, limit)
    const rest = matches.length - rows.length
    const exact = matches.some((option) => fold(option.label) === fold(typed))
    if (creatable && !exact) {
      rows.push({ value: CUSTOM_VALUE, label: typed, custom: true })
    }
    return {
      rows,
      heading: matches.length > 0 ? "Résultats" : null,
      footer:
        rest > 0
          ? `+ ${rest} autre${rest > 1 ? "s" : ""} résultat${rest > 1 ? "s" : ""} — continuez à taper pour affiner`
          : null,
      empty: rows.length === 0,
    }
  }, [
    typed,
    options,
    recent,
    recentTitle,
    title,
    noun,
    limit,
    browseLimit,
    creatable,
  ])

  const showClear = clearable && value !== null && !disabled

  return (
    <Combobox
      items={view.rows}
      // Filtering is done above, with ranking and a limit Base UI does not have.
      filter={null}
      value={value}
      onValueChange={(next: EntityOption | null) => {
        if (next?.value === CUSTOM_VALUE) {
          onChange({
            value: `custom:${next.label}`,
            label: next.label,
            custom: true,
          })
        } else {
          onChange(next)
        }
      }}
      itemToStringLabel={(option: EntityOption) => option.label}
      itemToStringValue={(option: EntityOption) => option.value}
      isItemEqualToValue={(a: EntityOption, b: EntityOption) =>
        a.value === b.value
      }
      inputValue={query}
      onInputValueChange={(next, details) => {
        if (
          details.reason === "input-change" ||
          details.reason === "input-clear"
        ) {
          setQuery(next)
        }
      }}
      onOpenChange={(open) => {
        if (open) setQuery("")
      }}
      disabled={disabled}
      autoHighlight
    >
      <ComboboxTrigger
        ref={triggerRef}
        id={id}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onBlur={onBlur}
        className={cn(
          selectTriggerClass,
          "w-full",
          invalid && "border-alert",
          showClear && "[&>svg:last-child]:hidden!",
          className
        )}
      >
        <ComboboxValue placeholder={placeholder}>
          {(option: EntityOption | null) =>
            option ? (
              <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
                {/* The name keeps its width; the hint gives way first. */}
                <span className="max-w-full shrink-0 truncate">
                  {option.label}
                </span>
                {option.hint ? (
                  <span
                    className={cn(
                      "min-w-0 truncate text-[12px] text-ink-3",
                      option.hintMono && "mono"
                    )}
                  >
                    · {option.hint}
                  </span>
                ) : null}
              </span>
            ) : (
              <span className="truncate text-ink-3">{placeholder}</span>
            )
          }
        </ComboboxValue>
        {showClear ? (
          <span
            role="button"
            tabIndex={-1}
            aria-label="Effacer"
            // The trigger opens on pointer down; both are stopped so clearing
            // does not also open the list (same as `SelectField`).
            onPointerDown={(event) => {
              event.preventDefault()
              event.stopPropagation()
            }}
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              onChange(null)
            }}
            className="grid size-4 shrink-0 place-items-center rounded-sm text-ink-3 transition-colors hover:text-ink"
          >
            <HugeiconsIcon
              icon={MultiplicationSignIcon}
              size={13}
              strokeWidth={2}
            />
          </span>
        ) : null}
      </ComboboxTrigger>

      <ComboboxContent
        style={
          popupMinWidth
            ? { minWidth: `min(${popupMinWidth}, var(--available-width))` }
            : undefined
        }
      >
        <ComboboxInput
          showTrigger={false}
          placeholder={searchPlaceholder ?? placeholder}
          aria-label={searchPlaceholder ?? placeholder}
        />
        {view.heading ? (
          <div
            aria-hidden
            className="px-2.5 pt-2 pb-0.5 text-[10.5px] font-medium tracking-[0.06em] text-ink-3 uppercase"
          >
            {view.heading}
          </div>
        ) : null}
        {view.empty ? (
          <p className="px-2.5 py-3 text-center text-[12.5px] text-ink-3">
            Aucun résultat pour « {typed} ».
          </p>
        ) : null}
        <ComboboxList>
          {(option: EntityOption) => (
            <ComboboxItem
              key={option.value}
              value={option}
              className="py-1.5 text-[13px]"
            >
              <OptionRow option={option} tokens={tokens} />
            </ComboboxItem>
          )}
        </ComboboxList>
        {view.footer ? (
          <p className="border-t border-line px-2.5 py-1.5 text-[11.5px] text-ink-3">
            {view.footer}
          </p>
        ) : null}
      </ComboboxContent>
    </Combobox>
  )
}
