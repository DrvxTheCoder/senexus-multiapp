"use client"

import * as React from "react"

import {
  EntityCombobox,
  type EntityOption,
} from "@/components/forms/entity-combobox"
import { Field } from "@/components/forms/form-field"
import {
  readRecentEmployees,
  rememberEmployee,
  type EmployeePickerOption,
} from "@/lib/employee-picker"
import {
  INTERIM_CEILING_DAYS,
  INTERIM_WARNING_DAYS,
} from "@/lib/interim-ceiling-rule"
import { cn } from "@/lib/utils"

/**
 * The employee picker, for every form that names an employee: contracts,
 * leave requests, and whatever comes next.
 *
 * Name and matricule are both searchable; the matricule reads in mono as it
 * does in every table. When the page passes interim days, each row carries
 * them — ochre from the warning band, red at the ceiling — so someone who
 * cannot take another interim contract is visible *before* being chosen.
 *
 * Stores the employee **id**, as the select it replaces did.
 */

function InterimBadge({ days }: { days: number }) {
  const tone =
    days >= INTERIM_CEILING_DAYS
      ? "alert"
      : days >= INTERIM_WARNING_DAYS
        ? "signal"
        : "muted"
  return (
    <span
      title="Jours cumulés en intérim dans cette entreprise"
      className={cn(
        "mono num rounded-full border px-1.5 py-px text-[11px] whitespace-nowrap",
        tone === "alert" && "border-alert/30 bg-alert-tint text-alert",
        tone === "signal" && "border-signal/30 bg-signal-tint text-signal",
        tone === "muted" && "border-line bg-sub text-ink-3"
      )}
    >
      {days} j
    </span>
  )
}

function toOption(employee: EmployeePickerOption): EntityOption {
  return {
    value: employee.id,
    label: employee.name,
    hint: employee.matricule,
    hintMono: true,
    keywords: employee.jobTitle ?? undefined,
    avatar: "round",
    meta:
      typeof employee.interimDays === "number" && employee.interimDays > 0 ? (
        <InterimBadge days={employee.interimDays} />
      ) : undefined,
  }
}

export function EmployeeCombobox({
  firmSlug,
  id,
  value,
  onChange,
  employees,
  invalid,
  describedBy,
  onBlur,
  triggerRef,
  disabled,
  "aria-label": ariaLabel,
}: {
  firmSlug: string
  id: string
  /** The selected employee id, or "". */
  value: string
  onChange: (employeeId: string) => void
  employees: readonly EmployeePickerOption[]
  invalid?: boolean
  describedBy?: string
  onBlur?: () => void
  triggerRef?: React.Ref<HTMLButtonElement>
  disabled?: boolean
  "aria-label"?: string
}) {
  const options = React.useMemo(() => employees.map(toOption), [employees])
  const byId = React.useMemo(
    () => new Map(options.map((option) => [option.value, option])),
    [options]
  )

  // Read once per mount: the list a user sees should not reshuffle while the
  // picker is open. Lazy state rather than an effect, and only in the browser.
  const [recentIds] = React.useState(() => readRecentEmployees(firmSlug))
  const recent = React.useMemo(
    () =>
      recentIds
        .map((recentId) => byId.get(recentId))
        .filter((o): o is EntityOption => Boolean(o)),
    [recentIds, byId]
  )

  return (
    <EntityCombobox
      id={id}
      value={byId.get(value) ?? null}
      onChange={(option) => {
        const next = option?.value ?? ""
        if (next) rememberEmployee(firmSlug, next)
        onChange(next)
      }}
      options={options}
      recent={recent}
      noun="employés"
      limit={6}
      placeholder="Rechercher par nom ou matricule…"
      searchPlaceholder="Nom ou matricule…"
      invalid={invalid}
      describedBy={describedBy}
      onBlur={onBlur}
      triggerRef={triggerRef}
      disabled={disabled}
      aria-label={ariaLabel}
    />
  )
}

/** The picker inside a labelled `Field`, wired like every other control. */
export function EmployeeField({
  firmSlug,
  id,
  label = "Employé",
  required,
  hint,
  error,
  className,
  ...picker
}: Omit<
  React.ComponentProps<typeof EmployeeCombobox>,
  "invalid" | "describedBy"
> & {
  label?: string
  required?: boolean
  hint?: string
  error?: string
  className?: string
}) {
  return (
    <Field
      label={label}
      htmlFor={id}
      required={required}
      hint={hint}
      error={error}
      className={className}
    >
      <EmployeeCombobox
        firmSlug={firmSlug}
        id={id}
        invalid={Boolean(error)}
        describedBy={error ? `${id}-error` : undefined}
        {...picker}
      />
    </Field>
  )
}
