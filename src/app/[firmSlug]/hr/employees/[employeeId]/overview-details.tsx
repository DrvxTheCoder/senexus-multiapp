"use client"

import * as React from "react"
import { flushSync } from "react-dom"
import { useRouter } from "next/navigation"
import {
  Controller,
  useForm,
  useFormState,
  useWatch,
  type UseFormReturn,
} from "react-hook-form"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon, Edit02Icon } from "@hugeicons/core-free-icons"

import { CheckboxControl, InlineSelect } from "@/components/forms/controls"
import { DatePicker } from "@/components/forms/date-picker"
import { FormMessage, inputClass } from "@/components/forms/form-field"
import { SaveBar } from "@/components/forms/save-bar"
import { useActionForm } from "@/components/forms/use-action-form"
import { Panel } from "@/components/panel"
import { TagCode } from "@/components/primitives"
import type { ActionResult, FieldErrors } from "@/lib/forms/action-result"
import {
  CONTRACT_SYNCED_FIELDS,
  EMPLOYEE_DETAIL_FIELDS,
  maritalStatusOptions,
  toDate,
  updateEmployeeDetailsSchema,
  type EmployeeDetailField,
} from "@/lib/forms/hr-schemas"
import { formatCurrency, formatDate, formatDays } from "@/lib/format"
import { cn } from "@/lib/utils"
import { updateEmployeeDetails } from "@/server/actions/employees"

/**
 * The "Aperçu" tab's two cards, editable in place.
 *
 * Each row reads as plain text. Pointing at it shows a round edit button;
 * pressing it swaps the value for its input. Edits are staged, not sent: the
 * shared save bar counts them and "Enregistrer" commits them all in one write,
 * exactly as on the settings page. A row left unchanged folds back to text as
 * soon as focus leaves it; × or Escape puts a changed one back.
 *
 * Only the fields that changed are sent (`updateEmployeeDetails`), so a value
 * nobody touched can neither block the save nor be overwritten by it.
 *
 * The page keys this component on the record's `updatedAt`, so a save, here or
 * from the "Modifier" dialog, starts it again from the new values.
 */

export type EmployeeDetails = Record<EmployeeDetailField, string>

type Values = EmployeeDetails & { syncActiveContract: boolean }

type Option = { id: string; name: string }

type Control =
  | {
      kind: "text"
      field: EmployeeDetailField
      type?: "text" | "email" | "tel"
      mono?: boolean
      numeric?: boolean
      placeholder?: string
    }
  | { kind: "date"; field: EmployeeDetailField; placeholder?: string }
  | {
      kind: "select"
      field: EmployeeDetailField
      options: { value: string; label: string }[]
      /** The label of the empty choice; absent, the field cannot be cleared. */
      none?: string
    }

type Shown = { value: React.ReactNode; mono?: boolean; missing?: boolean }

type Row = {
  id: string
  label: string
  /** No controls: the row is read-only. */
  controls: Control[]
  show: (values: EmployeeDetails) => Shown
}

const FORM_ID = "employee-details-form"

/** Focus that stays "inside" a row even though it sits in a portal. */
const POPUP = '[data-slot="select-content"], [data-slot="popover-content"]'

/** Stands for "" in a select, which Base UI reads as "nothing chosen". */
const NONE = "__none__"

const GENDER_LABELS: Record<string, string> = {
  MALE: "Masculin",
  FEMALE: "Féminin",
  OTHER: "Autre",
}

const controlId = (field: EmployeeDetailField) => `employee-${field}`

export function OverviewDetails({
  firmSlug,
  employeeId,
  firmName,
  saved: savedProps,
  departments,
  clients,
  clientRequired,
  currentContract,
  updatedLabel,
  today,
  canWrite,
}: {
  firmSlug: string
  employeeId: string
  firmName: string
  saved: EmployeeDetails
  /** Including the record's own, so its name shows even if no longer offered. */
  departments: Option[]
  clients: Option[]
  /** A manager limited to some clients cannot leave an employee unplaced. */
  clientRequired: boolean
  currentContract: { type: string; active: boolean } | null
  /** "15 déc. 2026", from the server. */
  updatedLabel: string
  /** ISO day, from the server, so seniority reads the same on both sides. */
  today: string
  canWrite: boolean
}) {
  const router = useRouter()
  const [saved, setSaved] = React.useState(savedProps)
  const [editing, setEditing] = React.useState<ReadonlySet<string>>(() => new Set())

  const form = useForm<Values>({
    defaultValues: { ...savedProps, syncActiveContract: true },
  })
  const values = useWatch({ control: form.control }) as Values
  // Subscribed, not read off `form`: the compiler would cache that read.
  const { errors } = useFormState({ control: form.control })

  const changedFields = EMPLOYEE_DETAIL_FIELDS.filter(
    (field) => values[field] !== saved[field]
  )
  const changes = changedFields.length
  const syncOffered =
    Boolean(currentContract?.active) &&
    changedFields.some((field) =>
      (CONTRACT_SYNCED_FIELDS as readonly string[]).includes(field)
    )

  /* ---- Save ------------------------------------------------------------- */

  const submitted = React.useRef<Values | null>(null)

  const action = useActionForm(
    form,
    async (
      input: Values
    ): Promise<ActionResult<{ fields: string[]; syncedContractId: string | null }>> => {
      const payload: Record<string, unknown> = { firmSlug, id: employeeId }
      for (const field of EMPLOYEE_DETAIL_FIELDS) {
        if (input[field] !== saved[field]) payload[field] = input[field]
      }
      if (syncOffered) payload.syncActiveContract = input.syncActiveContract

      // The server parses the same schema; checking here first puts the
      // message under the input without a round trip.
      const parsed = updateEmployeeDetailsSchema.safeParse(payload)
      if (!parsed.success) {
        const fieldErrors: FieldErrors = {}
        for (const issue of parsed.error.issues) {
          const key = String(issue.path[0] ?? "")
          if (key) (fieldErrors[key] ??= []).push(issue.message)
        }
        const count = Object.keys(fieldErrors).length
        return {
          ok: false,
          message:
            count > 1
              ? `${count} champs sont invalides. Corrigez-les avant d'enregistrer.`
              : "Un champ est invalide. Corrigez-le avant d'enregistrer.",
          fieldErrors,
        }
      }

      submitted.current = input
      return updateEmployeeDetails(payload as never)
    },
    {
      success: "Fiche mise à jour.",
      onSuccess: () => {
        const input = submitted.current
        if (input) {
          const next = { ...saved }
          for (const field of EMPLOYEE_DETAIL_FIELDS) next[field] = input[field]
          setSaved(next)
          form.reset({ ...next, syncActiveContract: true })
        }
        setEditing(new Set())
        router.refresh()
      },
    }
  )

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    // Enter in an input submits the form; with nothing staged there is
    // nothing to write.
    if (changes === 0) {
      event.preventDefault()
      return
    }
    return action.submit(event)
  }

  function cancel() {
    form.reset({ ...saved, syncActiveContract: true })
    setEditing(new Set())
    action.reset()
  }

  /* ---- Rows ------------------------------------------------------------- */

  function open(row: Row) {
    // Rendered synchronously so the input exists to be focused.
    flushSync(() => setEditing((prev) => new Set(prev).add(row.id)))
    const first = row.controls[0]
    if (first && first.kind !== "select") {
      document.getElementById(controlId(first.field))?.focus()
    }
  }

  function close(row: Row) {
    setEditing((prev) => {
      const next = new Set(prev)
      next.delete(row.id)
      return next
    })
  }

  function revert(row: Row) {
    for (const control of row.controls) {
      form.resetField(control.field, { defaultValue: saved[control.field] })
    }
    close(row)
  }

  /** Read fresh, not from this render: a select reports its close before its value. */
  function isChanged(row: Row) {
    const current = form.getValues()
    return row.controls.some((control) => current[control.field] !== saved[control.field])
  }

  const departmentName = (id: string) =>
    departments.find((department) => department.id === id)?.name
  const clientName = (id: string) => clients.find((client) => client.id === id)?.name

  const civil: Row[] = [
    {
      id: "birth",
      label: "Né(e) le",
      controls: [
        { kind: "date", field: "dateOfBirth", placeholder: "Date de naissance" },
        { kind: "text", field: "placeOfBirth", placeholder: "Lieu de naissance" },
      ],
      show: (v) =>
        v.dateOfBirth
          ? {
              value: `${formatDate(toDate(v.dateOfBirth))}${
                v.placeOfBirth ? ` à ${v.placeOfBirth}` : ""
              }`,
            }
          : {
              value: `Non renseignée${v.placeOfBirth ? ` · ${v.placeOfBirth}` : ""}`,
              missing: true,
            },
    },
    {
      id: "gender",
      label: "Genre",
      controls: [
        {
          kind: "select",
          field: "gender",
          none: "Non précisé",
          options: Object.entries(GENDER_LABELS).map(([value, label]) => ({
            value,
            label,
          })),
        },
      ],
      show: (v) => ({ value: GENDER_LABELS[v.gender] ?? "—" }),
    },
    {
      id: "cni",
      label: "CNI",
      controls: [{ kind: "text", field: "cni", mono: true }],
      show: (v) =>
        v.cni ? { value: v.cni, mono: true } : { value: "Non renseignée", missing: true },
    },
    text("nationality", "Nationalité"),
    {
      id: "maritalStatus",
      label: "Situation",
      controls: [
        {
          kind: "select",
          field: "maritalStatus",
          none: "Non précisée",
          options: maritalStatusOptions(saved.maritalStatus),
        },
      ],
      show: (v) => ({ value: v.maritalStatus || "—" }),
    },
    {
      id: "phone",
      label: "Téléphone",
      controls: [{ kind: "text", field: "phone", type: "tel", mono: true }],
      show: (v) =>
        v.phone
          ? { value: v.phone, mono: true }
          : { value: "Non renseigné", missing: !v.email },
    },
    text("email", "Email", { type: "email" }),
    text("address", "Adresse"),
    text("fatherName", "Père"),
    text("motherName", "Mère"),
  ]

  const employment: Row[] = [
    {
      id: "hireDate",
      label: "Embauché le",
      controls: [{ kind: "date", field: "hireDate" }],
      show: (v) => ({
        value: `${formatDate(toDate(v.hireDate))} · ${seniority(v.hireDate, today)}`,
      }),
    },
    text("jobTitle", "Poste"),
    text("category", "Catégorie"),
    {
      id: "departmentId",
      label: "Département",
      controls: [
        {
          kind: "select",
          field: "departmentId",
          none: "Aucun",
          options: departments.map((d) => ({ value: d.id, label: d.name })),
        },
      ],
      show: (v) => ({ value: departmentName(v.departmentId) ?? "—" }),
    },
    {
      id: "assignedClientId",
      label: "Client affecté",
      controls: [
        {
          kind: "select",
          field: "assignedClientId",
          none: clientRequired ? undefined : "Non affecté",
          options: clients.map((c) => ({ value: c.id, label: c.name })),
        },
      ],
      show: (v) => {
        const name = clientName(v.assignedClientId)
        return name ? { value: name } : { value: "Non affecté", missing: true }
      },
    },
    {
      id: "netSalary",
      label: "Salaire net",
      controls: [
        {
          kind: "text",
          field: "netSalary",
          mono: true,
          numeric: true,
          placeholder: "Montant en FCFA, sans décimales",
        },
      ],
      show: (v) => {
        const digits = v.netSalary.replace(/\s/g, "")
        if (!digits) return { value: "—" }
        return /^\d+$/.test(digits)
          ? { value: formatCurrency(Number(digits)), mono: true }
          : { value: v.netSalary, mono: true }
      },
    },
    {
      id: "contract",
      label: "Contrat actuel",
      controls: [],
      show: () =>
        currentContract
          ? { value: <TagCode>{currentContract.type}</TagCode> }
          : { value: "Aucun contrat en cours", missing: true },
    },
  ]

  const renderRows = (rows: Row[]) => (
    <dl className="mt-1">
      {rows.map((row) => (
        <DetailRow
          key={row.id}
          row={row}
          form={form}
          shown={row.show(values)}
          editable={canWrite && row.controls.length > 0}
          editing={editing.has(row.id)}
          changed={row.controls.some((c) => values[c.field] !== saved[c.field])}
          errors={row.controls
            .map((c) => errors[c.field]?.message)
            .filter((message): message is string => Boolean(message))}
          onOpen={() => open(row)}
          onRevert={() => revert(row)}
          onLeave={() => {
            if (!isChanged(row)) close(row)
          }}
        />
      ))}
    </dl>
  )

  return (
    <div className="flex flex-col gap-3.5">
      <form id={FORM_ID} onSubmit={onSubmit} noValidate className="flex flex-col gap-3.5">
        <Panel
          title="État civil"
          description="Données rattachées à la personne, partagées dans le groupe."
        >
          {renderRows(civil)}
        </Panel>

        <Panel
          title="Emploi"
          description={`Données rattachées à ${firmName}.`}
          footer={{ summary: `Dernière modification le ${updatedLabel}.` }}
        >
          {renderRows(employment)}

          {syncOffered && currentContract ? (
            <CheckboxControl
              form={form}
              name="syncActiveContract"
              label={`Reporter sur le contrat en cours (${currentContract.type})`}
              hint="Seuls le poste, le salaire et le client modifiés ici sont reportés."
              className="mt-2.5 rounded-md border border-line bg-sub px-2.5 py-2"
            />
          ) : null}
        </Panel>

        {action.tone === "error" && action.message ? (
          <FormMessage tone="error">{action.message}</FormMessage>
        ) : null}
      </form>

      {canWrite ? (
        <SaveBar
          changes={changes}
          visible={changes > 0 || action.pending}
          pending={action.pending}
          onCancel={cancel}
          formId={FORM_ID}
        />
      ) : null}
    </div>
  )
}

/** A plain text row: the value, or "—". */
function text(
  field: EmployeeDetailField,
  label: string,
  options: { type?: "email" | "tel" } = {}
): Row {
  return {
    id: field,
    label,
    controls: [{ kind: "text", field, type: options.type }],
    show: (values) => ({ value: values[field] || "—" }),
  }
}

function seniority(hireDate: string, today: string): string {
  const days = Math.max(
    0,
    Math.round((toDate(today).getTime() - toDate(hireDate).getTime()) / 86_400_000)
  )
  if (days >= 365) {
    const years = Math.floor(days / 365)
    return `${years} an${years > 1 ? "s" : ""} d'ancienneté`
  }
  if (days >= 60) return `${Math.floor(days / 30)} mois d'ancienneté`
  return `${formatDays(days)} d'ancienneté`
}

/* -------------------------------------------------------------------------- */

const roundButton =
  "-my-1 grid size-6 shrink-0 place-items-center rounded-full border border-line-2 bg-surface text-ink-3 transition-[opacity,color,border-color] hover:border-ink-3 hover:text-ink"

function DetailRow({
  row,
  form,
  shown,
  editable,
  editing,
  changed,
  errors,
  onOpen,
  onRevert,
  onLeave,
}: {
  row: Row
  form: UseFormReturn<Values>
  shown: Shown
  editable: boolean
  editing: boolean
  changed: boolean
  errors: string[]
  onOpen: () => void
  onRevert: () => void
  /** Focus left the row: it folds back if nothing in it changed. */
  onLeave: () => void
}) {
  const errorId = `${row.id}-error`

  return (
    <div
      className={cn(
        "group/row grid grid-cols-[112px_1fr] gap-3 border-b border-line py-1.5 text-[13px] last:border-b-0",
        editing ? "items-start" : "items-center"
      )}
      onBlur={
        editing
          ? (event) => {
              const next = event.relatedTarget
              if (
                next instanceof Element &&
                (event.currentTarget.contains(next) || next.closest(POPUP))
              ) {
                return
              }
              onLeave()
            }
          : undefined
      }
      onKeyDown={
        editing
          ? (event) => {
              // Not from a calendar or a list: Escape there closes the popup.
              if (
                event.key === "Escape" &&
                event.currentTarget.contains(event.target as Node)
              ) {
                event.preventDefault()
                onRevert()
              }
            }
          : undefined
      }
    >
      <dt
        className={cn(
          "flex items-center gap-1.5 text-[12.5px] text-ink-3",
          editing && "min-h-8"
        )}
      >
        {row.label}
        {changed ? (
          <span
            className="size-1.5 shrink-0 rounded-full bg-signal"
            title="Modifié, non enregistré"
          >
            <span className="sr-only">Modifié, non enregistré</span>
          </span>
        ) : null}
      </dt>

      {/* The button follows the value rather than sitting at the row's far
          end, so it reads as belonging to it. */}
      <dd className={cn("flex min-w-0 gap-1.5", editing ? "items-start" : "items-center")}>
        {editing ? (
          <div className="w-full max-w-130 min-w-0">
            <div className="flex gap-2">
              {row.controls.map((control) => (
                <RowControl
                  key={control.field}
                  control={control}
                  label={row.label}
                  form={form}
                  invalid={errors.length > 0}
                  describedBy={errors.length > 0 ? errorId : undefined}
                  onClosedUnchanged={onLeave}
                />
              ))}
            </div>
            {errors.length > 0 ? (
              <p id={errorId} role="alert" className="mt-1 text-[11.5px] text-alert">
                {errors.join(" ")}
              </p>
            ) : null}
          </div>
        ) : (
          <span
            className={cn(
              "min-w-0 wrap-break-word",
              shown.mono && "mono",
              shown.missing && "text-signal"
            )}
          >
            {shown.value}
          </span>
        )}

        {editable && editing ? (
          <button
            type="button"
            onClick={onRevert}
            aria-label={`Annuler la modification : ${row.label}`}
            title="Annuler la modification (Échap)"
            className={cn(roundButton, "my-1")}
          >
            <HugeiconsIcon icon={Cancel01Icon} size={12} strokeWidth={2} />
          </button>
        ) : null}

        {editable && !editing ? (
          <button
            type="button"
            onClick={onOpen}
            aria-label={`Modifier : ${row.label}`}
            title="Modifier"
            className={cn(
              roundButton,
              // Hidden until the row is pointed at; always there for the
              // keyboard and on screens with no pointer to hover with.
              "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
            )}
          >
            <HugeiconsIcon icon={Edit02Icon} size={12} strokeWidth={1.8} />
          </button>
        ) : null}
      </dd>
    </div>
  )
}

function RowControl({
  control,
  label,
  form,
  invalid,
  describedBy,
  onClosedUnchanged,
}: {
  control: Control
  label: string
  form: UseFormReturn<Values>
  invalid: boolean
  describedBy?: string
  onClosedUnchanged: () => void
}) {
  const id = controlId(control.field)

  if (control.kind === "text") {
    return (
      <input
        id={id}
        {...form.register(control.field)}
        type={control.type ?? "text"}
        inputMode={control.numeric ? "numeric" : undefined}
        placeholder={control.placeholder}
        aria-label={control.placeholder ?? label}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        autoComplete="off"
        className={cn(inputClass, "h-8 min-w-0 flex-1", control.mono && "mono")}
      />
    )
  }

  if (control.kind === "date") {
    return (
      <Controller
        control={form.control}
        name={control.field}
        render={({ field }) => (
          <div className="min-w-0 flex-1">
            <DatePicker
              id={id}
              value={typeof field.value === "string" ? field.value : ""}
              onChange={field.onChange}
              onBlur={field.onBlur}
              invalid={invalid}
              describedBy={describedBy}
              placeholder={control.placeholder}
              className="h-8 data-[size=default]:h-8"
            />
          </div>
        )}
      />
    )
  }

  const options = control.none
    ? [{ value: NONE, label: control.none }, ...control.options]
    : control.options

  return (
    <Controller
      control={form.control}
      name={control.field}
      render={({ field }) => {
        const value = typeof field.value === "string" ? field.value : ""
        return (
          <InlineSelect
            aria-label={label}
            value={value === "" && control.none ? NONE : value}
            onChange={(next) => field.onChange(next === NONE ? "" : next)}
            options={options}
            placeholder="Choisir…"
            defaultOpen
            onOpenChange={(open) => {
              // The value lands after the close is reported: decide once both have.
              if (!open) setTimeout(onClosedUnchanged)
            }}
            className="h-8 w-full flex-1 data-[size=default]:h-8"
          />
        )
      }}
    />
  )
}
