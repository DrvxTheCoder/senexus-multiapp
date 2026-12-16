"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { Controller, useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowDown01Icon } from "@hugeicons/core-free-icons"

import { ContractCeilingCard } from "@/app/[firmSlug]/hr/contracts/contract-ceiling-card"
import { SuffixInput, digitsOf, formatAmount } from "@/components/forms/amount-input"
import { CONTRACT_TYPE_OPTIONS } from "@/app/[firmSlug]/hr/employees/employee-dialogs"
import {
  ClassificationFields,
  catalogCategory,
} from "@/components/forms/classification-fields"
import {
  DateControl,
  FieldGrid,
  SelectField,
  TextControl,
  TextareaControl,
} from "@/components/forms/controls"
import { DatePicker } from "@/components/forms/date-picker"
import { EmployeeField } from "@/components/forms/employee-combobox"
import { EntityCombobox, type EntityOption } from "@/components/forms/entity-combobox"
import {
  Field,
  FormMessage,
  SubmitButton,
  fieldProps,
  inputClass,
} from "@/components/forms/form-field"
import { FormSection as Section } from "@/components/forms/form-section"
import { PeriodFields, proseDate } from "@/components/forms/period-fields"
import { SegmentedField } from "@/components/forms/segmented-field"
import { useActionForm } from "@/components/forms/use-action-form"
import {
  invalidateContractCatalog,
  useContractCatalog,
  useInterimPreview,
} from "@/components/forms/use-contract-catalog"
import { InfoTip } from "@/components/info-tip"
import { Avatar } from "@/components/primitives"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Switch } from "@/components/ui/switch"
import {
  DEFAULT_TRIAL_MONTHS,
  TRIAL_PRESETS,
  addedDaysIso,
  allowsOpenEnd,
  ceilingProjection,
  endAfterMonths,
  inferDuration,
  inferTrial,
  requiresClient,
  resolveEnd,
  resolveTrialEnd,
  spanDays,
  type ContractTypeValue,
  type DurationChoice,
  type TrialChoice,
} from "@/lib/contract-period"
import { classificationSummary, type ClassificationValue } from "@/lib/conventions"
import { initialsOf, type EmployeePickerOption } from "@/lib/employee-picker"
import { formatNumber } from "@/lib/format"
import {
  CONTRACT_TYPES,
  createContractSchema,
  renewContractSchema,
  terminateContractSchema,
  updateContractSchema,
} from "@/lib/forms/hr-schemas"
import { INTERIM_CEILING_DAYS } from "@/lib/interim-ceiling-rule"
import { cn } from "@/lib/utils"
import {
  createContract,
  renewContract,
  terminateContract,
  updateContract,
} from "@/server/actions/contract-crud"

/**
 * Contract dialogs.
 *
 * Every one of them can be refused by the server for the same reason — the
 * 730-day ceiling — and that refusal is a sentence the user needs to read, not
 * a field error. `useActionForm` puts it above the buttons, and the message
 * names the remedy (requalification or transfer) rather than only the problem.
 */

const today = () => new Date().toISOString().slice(0, 10)

/** What an existing contract brings into the edit form. Dates are ISO strings. */
export type ContractDefaults = {
  id: string
  employeeId: string
  type: string
  startDate: string
  endDate: string
  clientId: string
  conventionName: string
  categoryName: string
  conventionCategoryId: string
  position: string
  salary: string
  workingHours: string
  trialPeriodEnd: string
  alertThreshold: number
  isAutoRenewal: boolean
  isVise: boolean
  notes: string
}

type ContractFormValues = Omit<ContractDefaults, "id" | "type"> & {
  firmSlug: string
  type: ContractTypeValue
}

type PeriodState = { choice: DurationChoice; customEnd: string }
type TrialState = { choice: TrialChoice; custom: string; touched: boolean }

const TYPE_LABELS: Record<string, string> = Object.fromEntries(
  CONTRACT_TYPE_OPTIONS.map((option) => [option.value, option.label])
)

const isContractType = (value: string | undefined): value is ContractTypeValue =>
  Boolean(value && (CONTRACT_TYPES as readonly string[]).includes(value))

const ALERT_PRESETS = [15, 30, 45, 60, 90, 120]

const TRIAL_OPTIONS = [
  { value: "0", label: "Aucune" },
  ...TRIAL_PRESETS.map((months) => ({ value: String(months), label: `${months} mois` })),
  { value: "custom", label: "Personnalisée…" },
]

/**
 * The form's starting point. Computed once, together, so the derived dates in
 * the form agree with the duration and trial choices from the first render.
 */
function setupForm({
  firmSlug,
  contract,
  initial,
  employees,
  lockEmployee,
  defaultAlertThreshold,
}: {
  firmSlug: string
  contract: ContractDefaults | null
  initial?: { employeeId?: string; type?: string }
  employees: readonly EmployeePickerOption[]
  lockEmployee: boolean
  defaultAlertThreshold: number
}): { values: ContractFormValues; period: PeriodState; trial: TrialState } {
  if (contract) {
    const type: ContractTypeValue = isContractType(contract.type) ? contract.type : "INTERIM"
    return {
      values: {
        ...contract,
        firmSlug,
        type,
        salary: formatAmount(contract.salary),
      },
      period: {
        choice: type === "CDI" ? "indef" : inferDuration(contract.startDate, contract.endDate),
        customEnd: contract.endDate,
      },
      trial: {
        choice: inferTrial(contract.startDate, contract.trialPeriodEnd),
        custom: contract.trialPeriodEnd,
        touched: true,
      },
    }
  }

  const type: ContractTypeValue = isContractType(initial?.type) ? initial.type : "INTERIM"
  const start = today()
  const trialChoice = String(DEFAULT_TRIAL_MONTHS[type]) as TrialChoice
  const employeeId = lockEmployee
    ? (employees[0]?.id ?? "")
    : (employees.find((employee) => employee.id === initial?.employeeId)?.id ?? "")

  return {
    values: {
      firmSlug,
      // No first-in-the-list default: a preselected stranger is how a contract
      // ends up on the wrong person.
      employeeId,
      type,
      startDate: start,
      endDate: "",
      clientId: "",
      conventionName: "",
      categoryName: "",
      conventionCategoryId: "",
      position: "",
      salary: "",
      // The legal working week in Senegal.
      workingHours: "40",
      trialPeriodEnd: resolveTrialEnd(start, trialChoice, ""),
      alertThreshold: defaultAlertThreshold,
      isAutoRenewal: false,
      isVise: false,
      notes: "",
    },
    period: { choice: type === "CDI" ? "indef" : "", customEnd: "" },
    trial: { choice: trialChoice, custom: "", touched: false },
  }
}

/**
 * Create or edit one contract.
 *
 * Laid out as the decision is made: who and what kind (Contrat), for how long
 * (Période — a duration, with the end date computed and shown), under which
 * grid and for what pay (Poste et rémunération). The settings that rarely
 * change sit folded under "Options supplémentaires", with a one-line summary
 * so nothing is hidden by being folded.
 *
 * For an interim contract the ceiling is checked live: the employee's position
 * and this contract are drawn on one bar, durations that would cross it say so
 * in the list, and submit is held back while it is crossed.
 */
export function ContractDialog({
  firmSlug,
  contract,
  employees,
  clients,
  lockEmployee = false,
  defaultAlertThreshold = 30,
  initial,
  onClose,
}: {
  firmSlug: string
  contract: ContractDefaults | null
  /** Prefill for a new contract: from a dashboard link such as "Proposer un CDI". */
  initial?: { employeeId?: string; type?: string }
  employees: readonly EmployeePickerOption[]
  clients: { id: string; name: string }[]
  /**
   * On an employee record the subject is not in question, so the picker
   * renders as fixed text. The id still travels in the form, and the server
   * re-resolves it against the caller's firm either way.
   */
  lockEmployee?: boolean
  /** The firm's default for a new contract, set in Paramètres › Échéances. */
  defaultAlertThreshold?: number
  onClose: () => void
}) {
  const router = useRouter()
  const isEdit = contract !== null
  const { catalog, failed } = useContractCatalog(firmSlug)

  const [setup] = React.useState(() =>
    setupForm({ firmSlug, contract, initial, employees, lockEmployee, defaultAlertThreshold })
  )
  const [period, setPeriod] = React.useState<PeriodState>(setup.period)
  const [trial, setTrial] = React.useState<TrialState>(setup.trial)
  const [optionsOpen, setOptionsOpen] = React.useState(false)
  const [capTried, setCapTried] = React.useState(false)
  // The salary the form filled in from a category minimum, so changing the
  // category can update it — and a salary the user typed is never overwritten.
  const [salaryAuto, setSalaryAuto] = React.useState(0)

  const form = useForm<ContractFormValues>({
    resolver: zodResolver(isEdit ? updateContractSchema : createContractSchema) as never,
    defaultValues: setup.values,
  })
  const values = useWatch({ control: form.control }) as ContractFormValues
  const errors = form.formState.errors

  const formRef = React.useRef<HTMLFormElement>(null)
  const bodyRef = React.useRef<HTMLDivElement>(null)
  const employeeTrigger = React.useRef<HTMLButtonElement | null>(null)
  const again = React.useRef(false)

  /* ---- derived ---------------------------------------------------------- */
  const type = values.type
  const employee = employees.find((candidate) => candidate.id === values.employeeId) ?? null
  const isInterim = type === "INTERIM"
  const { preview, loading: previewLoading } = useInterimPreview(
    firmSlug,
    isInterim ? values.employeeId : "",
    isEdit ? contract.id : undefined
  )
  const contractDays =
    values.startDate && values.endDate ? spanDays(values.startDate, values.endDate) : 0
  // What the contract adds to the ones already signed — days it shares with
  // them count once, as the server counts them.
  const added =
    isInterim && preview && contractDays > 0
      ? addedDaysIso(preview.periods, values.startDate, values.endDate)
      : 0
  const projection =
    isInterim && preview ? ceilingProjection(preview, added, INTERIM_CEILING_DAYS) : null
  const capBlocked = Boolean(projection && projection.over > 0)
  const openEnded = type === "CDI" || (period.choice === "indef" && !values.endDate)

  const classification: ClassificationValue = {
    conventionName: values.conventionName ?? "",
    categoryName: values.categoryName ?? "",
    categoryId: values.conventionCategoryId ?? "",
  }
  const minimum = catalogCategory(catalog, classification)
  const salaryDigits = digitsOf(values.salary ?? "")
  const salaryBelowMinimum = Boolean(
    minimum && salaryDigits && Number(salaryDigits) < minimum.monthlyMin
  )

  /* ---- writes into the form -------------------------------------------- */
  const revalidate = () => form.formState.submitCount > 0

  /** Re-derives the end and trial dates from the choices, and stores them. */
  function applyDates(next: {
    start?: string
    period?: PeriodState
    trial?: TrialState
    type?: ContractTypeValue
  }) {
    const start = next.start ?? values.startDate
    const p = next.period ?? period
    const t = next.trial ?? trial
    const kind = next.type ?? type
    const options = { shouldDirty: true, shouldValidate: revalidate() }
    form.setValue("endDate", resolveEnd(start, kind === "CDI" ? "indef" : p.choice, p.customEnd), options)
    form.setValue("trialPeriodEnd", resolveTrialEnd(start, t.choice, t.custom), options)
    if (next.period) setPeriod(next.period)
    if (next.trial) setTrial(next.trial)
  }

  function changeStart(next: string) {
    form.setValue("startDate", next, { shouldDirty: true, shouldValidate: revalidate() })
    setCapTried(false)
    applyDates({ start: next })
  }

  function changeType(next: ContractTypeValue) {
    form.setValue("type", next, { shouldDirty: true, shouldValidate: revalidate() })
    let nextPeriod = period
    if (next === "CDI") nextPeriod = { ...period, choice: "indef" }
    else if (period.choice === "indef" && !allowsOpenEnd(next) && !(isEdit && !contract.endDate)) {
      nextPeriod = { ...period, choice: "" }
    }
    // The trial follows the type until the user sets it themselves.
    const nextTrial = trial.touched
      ? trial
      : { ...trial, choice: String(DEFAULT_TRIAL_MONTHS[next]) as TrialChoice }
    applyDates({ type: next, period: nextPeriod, trial: nextTrial })
    if (!requiresClient(next) && errors.clientId) form.clearErrors("clientId")
  }

  function changeClassification(next: ClassificationValue) {
    const options = { shouldDirty: true }
    form.setValue("conventionName", next.conventionName, options)
    form.setValue("categoryName", next.categoryName, options)
    form.setValue("conventionCategoryId", next.categoryId, options)

    const min = catalogCategory(catalog, next)?.monthlyMin ?? 0
    const typed = digitsOf(form.getValues("salary"))
    const untouched = !typed || (salaryAuto > 0 && Number(typed) === salaryAuto)
    if (min && untouched) {
      form.setValue("salary", formatNumber(min), options)
      setSalaryAuto(min)
    } else if (!min && untouched && salaryAuto) {
      form.setValue("salary", "", options)
      setSalaryAuto(0)
    }
  }

  /* ---- submit ----------------------------------------------------------- */
  const { submit, pending, message, tone, reset: resetMessage } = useActionForm(
    form,
    (async (input: ContractFormValues) =>
      isEdit
        ? updateContract({ ...input, id: contract.id })
        : createContract(input)) as never,
    {
      success: isEdit ? "Contrat modifié." : "Contrat créé.",
      onSuccess: () => {
        invalidateContractCatalog(firmSlug)
        if (again.current && !isEdit) {
          again.current = false
          // Batch entry: keep everything that describes the job, clear the person.
          const kept = form.getValues()
          form.reset({ ...kept, employeeId: lockEmployee ? kept.employeeId : "", notes: "" })
          setCapTried(false)
          router.refresh()
          window.setTimeout(() => employeeTrigger.current?.focus(), 0)
          return
        }
        onClose()
        router.refresh()
      },
    }
  )

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (capBlocked) {
      // The server would refuse it; say so here, where it can be fixed.
      again.current = false
      setCapTried(true)
      await form.trigger()
      bodyRef.current
        ?.querySelector("[data-ceiling-card]")
        ?.scrollIntoView({ block: "center", behavior: "smooth" })
      return
    }
    await submit(event)
    if (Object.keys(form.formState.errors).length > 0) {
      // Fields focus themselves when they can; the derived dates cannot, so
      // make sure the first problem is at least in view.
      window.setTimeout(() => {
        bodyRef.current
          ?.querySelector('[aria-invalid="true"], [role="alert"]')
          ?.scrollIntoView({ block: "center", behavior: "smooth" })
      }, 0)
    }
  }

  /* ---- footer ----------------------------------------------------------- */
  const errorCount = Object.keys(errors).length + (capBlocked && capTried ? 1 : 0)
  const showErrorCount =
    errorCount > 0 &&
    ((form.formState.submitCount > 0 && !form.formState.isSubmitSuccessful) || capTried)
  const client = clients.find((candidate) => candidate.id === values.clientId)
  const recap = [
    employee ? <b key="who" className="font-medium text-ink">{employee.name}</b> : null,
    TYPE_LABELS[type],
    openEnded
      ? "durée indéterminée"
      : values.endDate && values.startDate
        ? period.choice !== "custom" && period.choice !== "" && period.choice !== "indef"
          ? `${period.choice} mois`
          : `${formatNumber(contractDays)} j`
        : null,
    values.startDate
      ? values.endDate
        ? `${proseDate(values.startDate)} → ${proseDate(values.endDate)}`
        : `dès le ${proseDate(values.startDate)}`
      : null,
    client?.name,
    classificationSummary(classification) || null,
  ].filter(Boolean)

  /* ---- options summary -------------------------------------------------- */
  const optionsSummary = [
    openEnded ? null : `Alerte ${values.alertThreshold} j`,
    values.isVise ? "Visé" : "Non visé",
    !openEnded && values.isAutoRenewal ? "Renouvellement auto" : null,
    values.notes?.trim() ? "Notes" : null,
  ]
    .filter(Boolean)
    .join(" · ")

  const alertOptions = [...new Set([...ALERT_PRESETS, defaultAlertThreshold, values.alertThreshold])]
    .filter((days) => Number.isFinite(days))
    .sort((a, b) => a - b)
    .map((days) => ({ value: String(days), label: `${days} jours avant` }))

  const clientOptions: EntityOption[] = clients.map((candidate) => ({
    value: candidate.id,
    label: candidate.name,
    avatar: "square",
  }))

  const trialEnd = values.trialPeriodEnd
  const trialHint =
    trial.choice === "0"
      ? "Pas de période d'essai."
      : trialEnd
        ? values.endDate && trialEnd > values.endDate
          ? `Dépasse la fin du contrat (${proseDate(values.endDate)}).`
          : `Jusqu'au ${proseDate(trialEnd)}.`
        : undefined

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[92svh] w-[min(720px,calc(100%-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
        <DialogHeader className="px-5 pt-5 pb-2">
          <DialogTitle>{isEdit ? "Modifier le contrat" : "Nouveau contrat"}</DialogTitle>
          <DialogDescription>
            Les champs marqués <span className="text-alert">*</span> sont obligatoires.{" "}
            <InfoTip>
              Intérim : {INTERIM_CEILING_DAYS} jours cumulés au plus par employeur, vérifiés
              pendant la saisie.
            </InfoTip>
          </DialogDescription>
        </DialogHeader>

        <form
          ref={formRef}
          onSubmit={onSubmit}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
              event.preventDefault()
              again.current = false
              formRef.current?.requestSubmit()
            }
          }}
          noValidate
          className="flex min-h-0 flex-1 flex-col"
        >
          <div
            ref={bodyRef}
            className="min-h-0 flex-1 divide-y divide-dashed divide-line overflow-y-auto px-5"
          >
            {/* ---- Contrat ---- */}
            <Section title="Contrat">
              {lockEmployee ? (
                isInterim ? null : (
                  <div className="flex items-center gap-2.5 rounded-[7px] border border-line bg-sub px-2.5 py-2 text-[13px]">
                    <Avatar initials={initialsOf(employees[0]?.name ?? "")} size={26} />
                    <span>{employees[0]?.name}</span>
                    <span className="mono text-ink-3">{employees[0]?.matricule}</span>
                  </div>
                )
              ) : (
                <Controller
                  control={form.control}
                  name="employeeId"
                  render={({ field }) => (
                    <EmployeeField
                      firmSlug={firmSlug}
                      id="employeeId"
                      required
                      value={field.value}
                      onChange={(next) => {
                        field.onChange(next)
                        setCapTried(false)
                        resetMessage()
                      }}
                      onBlur={field.onBlur}
                      triggerRef={(node) => {
                        field.ref(node)
                        employeeTrigger.current = node
                      }}
                      employees={employees}
                      error={errors.employeeId?.message}
                    />
                  )}
                />
              )}

              {isInterim && employee ? (
                <div data-ceiling-card>
                  <ContractCeilingCard
                    employee={employee}
                    preview={preview}
                    loading={previewLoading}
                    start={values.startDate}
                    added={added}
                    contractDays={contractDays}
                    onFix={(end) => applyDates({ period: { choice: "custom", customEnd: end } })}
                    onStartAt={changeStart}
                  />
                </div>
              ) : null}

              <Controller
                control={form.control}
                name="type"
                render={({ field }) => (
                  <SegmentedField
                    name="type"
                    label="Type"
                    required
                    value={field.value}
                    onChange={(next) => changeType(next)}
                    options={CONTRACT_TYPE_OPTIONS}
                    error={errors.type?.message}
                    inputRef={field.ref}
                  />
                )}
              />

              <Controller
                control={form.control}
                name="clientId"
                render={({ field }) => (
                  <Field
                    label="Client"
                    htmlFor="clientId"
                    required={requiresClient(type)}
                    hint={
                      requiresClient(type)
                        ? "L'entreprise utilisatrice chez qui l'intérimaire est placé."
                        : undefined
                    }
                    error={errors.clientId?.message}
                  >
                    <EntityCombobox
                      id="clientId"
                      triggerRef={field.ref}
                      value={clientOptions.find((option) => option.value === field.value) ?? null}
                      onChange={(option) => field.onChange(option?.value ?? "")}
                      onBlur={field.onBlur}
                      options={clientOptions}
                      noun="clients"
                      limit={6}
                      browseLimit={8}
                      placeholder="Aucun — rechercher un client…"
                      searchPlaceholder="Nom du client…"
                      invalid={Boolean(errors.clientId)}
                      describedBy={errors.clientId ? "clientId-error" : undefined}
                    />
                  </Field>
                )}
              />
            </Section>

            {/* ---- Période ---- */}
            <Section title="Période">
              <PeriodFields
                idPrefix="contract"
                type={type}
                start={values.startDate}
                onStartChange={changeStart}
                startError={errors.startDate?.message}
                choice={period.choice}
                onChoiceChange={(choice) => {
                  setCapTried(false)
                  applyDates({ period: { ...period, choice } })
                }}
                customEnd={period.customEnd}
                onCustomEndChange={(customEnd) => {
                  setCapTried(false)
                  applyDates({ period: { ...period, customEnd } })
                }}
                endError={
                  errors.endDate?.message ??
                  // Only when this contract is what crosses the line: a ceiling
                  // already reached by the existing contracts is the card's to say.
                  (capBlocked && projection && !projection.alreadyReached && added > 0
                    ? `Dépasse le plafond légal de ${INTERIM_CEILING_DAYS} j (de ${formatNumber(projection.over)} j).`
                    : undefined)
                }
                annotate={(months) => {
                  if (!isInterim || !preview || !values.startDate) return null
                  const days = addedDaysIso(
                    preview.periods,
                    values.startDate,
                    endAfterMonths(values.startDate, months)
                  )
                  const over = preview.projectedDays + days - INTERIM_CEILING_DAYS
                  return over > 0 ? `dépasse le plafond de ${over} j` : null
                }}
                allowOpenEnd={isEdit && !contract.endDate}
                durationRequired={!isEdit && !allowsOpenEnd(type)}
              />
            </Section>

            {/* ---- Poste et rémunération ---- */}
            <Section title="Poste et rémunération">
              <FieldGrid>
                <ClassificationFields
                  idPrefix="contract"
                  catalog={catalog}
                  failed={failed}
                  value={classification}
                  onChange={changeClassification}
                  conventionError={errors.conventionName?.message}
                  categoryError={errors.categoryName?.message ?? errors.conventionCategoryId?.message}
                />
              </FieldGrid>

              <FieldGrid>
                <Field label="Poste" htmlFor="position" error={errors.position?.message}>
                  <input
                    {...fieldProps("position", errors.position?.message)}
                    {...form.register("position")}
                    list="contract-positions"
                    autoComplete="off"
                    placeholder="Ex. Opérateur de quai"
                    className={inputClass}
                  />
                  <datalist id="contract-positions">
                    {(catalog?.positions ?? []).map((position) => (
                      <option key={position} value={position} />
                    ))}
                  </datalist>
                </Field>

                <Controller
                  control={form.control}
                  name="salary"
                  render={({ field }) => (
                    <Field label="Salaire mensuel" htmlFor="salary" error={errors.salary?.message}>
                      <SuffixInput
                        id="salary"
                        amount
                        suffix="FCFA"
                        placeholder="0"
                        value={field.value}
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                        inputRef={field.ref}
                        error={errors.salary?.message}
                      />
                      {minimum && !errors.salary ? (
                        <p
                          className={cn(
                            "text-[11.5px]",
                            salaryBelowMinimum ? "text-signal" : "text-ink-3"
                          )}
                        >
                          {salaryBelowMinimum ? "Inférieur au minimum conventionnel" : "Minimum conventionnel"}{" "}
                          : {formatNumber(minimum.monthlyMin)} F brut ·{" "}
                          {formatNumber(minimum.hourlyMin)} F/h.
                        </p>
                      ) : null}
                    </Field>
                  )}
                />
              </FieldGrid>

              <FieldGrid>
                <Controller
                  control={form.control}
                  name="workingHours"
                  render={({ field }) => (
                    <Field
                      label="Heures hebdomadaires"
                      htmlFor="workingHours"
                      error={errors.workingHours?.message}
                    >
                      <SuffixInput
                        id="workingHours"
                        type="number"
                        min={1}
                        max={80}
                        suffix="h / sem"
                        value={field.value}
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                        inputRef={field.ref}
                        error={errors.workingHours?.message}
                      />
                    </Field>
                  )}
                />

                <div className="space-y-1.5">
                  <SelectField
                    id="trialChoice"
                    label="Période d'essai"
                    value={trial.choice}
                    onChange={(choice) =>
                      applyDates({
                        trial: {
                          choice: choice as TrialChoice,
                          custom: trial.custom || values.trialPeriodEnd,
                          touched: true,
                        },
                      })
                    }
                    options={TRIAL_OPTIONS}
                    error={trial.choice === "custom" ? undefined : errors.trialPeriodEnd?.message}
                    hint={trial.choice === "custom" ? undefined : trialHint}
                  />
                  {trial.choice === "custom" ? (
                    <Field
                      label="Fin de période d'essai"
                      htmlFor="trialPeriodEnd"
                      error={errors.trialPeriodEnd?.message}
                      hint={trialHint}
                    >
                      <DatePicker
                        id="trialPeriodEnd"
                        value={trial.custom}
                        onChange={(custom) =>
                          applyDates({ trial: { choice: "custom", custom, touched: true } })
                        }
                        invalid={Boolean(errors.trialPeriodEnd)}
                      />
                    </Field>
                  ) : null}
                </div>
              </FieldGrid>
            </Section>

            {/* ---- Options ---- */}
            <Section>
              <button
                type="button"
                aria-expanded={optionsOpen}
                aria-controls="contract-options"
                onClick={() => setOptionsOpen((open) => !open)}
                className="flex w-full items-center gap-2.5 rounded-[7px] border border-line bg-sub px-3 py-2 text-left text-[13px] hover:border-line-2"
              >
                <span className="font-medium text-ink">Options supplémentaires</span>
                <span className="ml-auto truncate text-[12px] text-ink-3">{optionsSummary}</span>
                <HugeiconsIcon
                  icon={ArrowDown01Icon}
                  size={15}
                  className={cn("shrink-0 text-ink-3 transition-transform", optionsOpen && "rotate-180")}
                />
              </button>

              <div id="contract-options" hidden={!optionsOpen} className="space-y-3 pt-1">
                {openEnded ? null : (
                  <SelectField
                    id="alertThreshold"
                    label="Alerte avant échéance"
                    value={String(values.alertThreshold)}
                    onChange={(next) =>
                      form.setValue("alertThreshold", Number(next), { shouldDirty: true })
                    }
                    options={alertOptions}
                    error={errors.alertThreshold?.message}
                    className="sm:w-1/2 sm:pr-1.5"
                  />
                )}

                <Controller
                  control={form.control}
                  name="isVise"
                  render={({ field }) => (
                    <label className="flex cursor-pointer items-center gap-3 text-[13px]">
                      <Switch
                        size="sm"
                        checked={field.value}
                        onCheckedChange={(checked) => field.onChange(checked)}
                      />
                      Visé par l&apos;inspection du travail
                    </label>
                  )}
                />

                {openEnded ? null : (
                  <Controller
                    control={form.control}
                    name="isAutoRenewal"
                    render={({ field }) => (
                      <label className="flex cursor-pointer items-center gap-3 text-[13px]">
                        <Switch
                          size="sm"
                          checked={field.value}
                          onCheckedChange={(checked) => field.onChange(checked)}
                        />
                        Renouvellement automatique
                      </label>
                    )}
                  />
                )}

                <TextareaControl form={form} name="notes" label="Notes" rows={2} />
              </div>
            </Section>

            {message && (tone === "success" || form.formState.isSubmitSuccessful) ? (
              <div className="pb-4">
                <FormMessage tone={tone}>{message}</FormMessage>
              </div>
            ) : null}
          </div>

          <DialogFooter className="mx-0 mb-0 items-center gap-2 border-line bg-sub px-5 py-3 sm:flex-row sm:justify-end">
            <p
              aria-live="polite"
              className={cn(
                "min-w-0 flex-1 text-[12.5px] leading-snug",
                showErrorCount ? "font-medium text-alert" : "text-ink-3"
              )}
            >
              {showErrorCount
                ? `${errorCount} champ${errorCount > 1 ? "s" : ""} à compléter`
                : recap.length > 0
                  ? recap.map((part, index) => (
                      <React.Fragment key={index}>
                        {index > 0 ? " · " : null}
                        {part}
                      </React.Fragment>
                    ))
                  : "Renseignez les champs obligatoires pour créer le contrat."}
            </p>
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-[7px] border border-line bg-surface px-3 text-[13px] hover:bg-sub"
            >
              Annuler
            </button>
            {!isEdit && !lockEmployee ? (
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  again.current = true
                  formRef.current?.requestSubmit()
                }}
                title="Garde le type, le client, la période, le poste et le salaire ; vide l'employé."
                className="h-9 rounded-[7px] border border-line bg-surface px-3 text-[13px] hover:bg-sub disabled:opacity-50"
              >
                Créer et ajouter un autre
              </button>
            ) : null}
            <span onClickCapture={() => (again.current = false)}>
              <SubmitButton pending={pending}>
                {isEdit ? "Enregistrer" : "Créer le contrat"}
              </SubmitButton>
            </span>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/* -------------------------------------------------------------------------- */

export function TerminateContractDialog({
  firmSlug,
  contract,
  onClose,
}: {
  firmSlug: string
  contract: { id: string; employeeName: string }
  onClose: () => void
}) {
  const form = useForm({
    resolver: zodResolver(terminateContractSchema) as never,
    defaultValues: {
      firmSlug,
      id: contract.id,
      terminationDate: today(),
      terminationReason: "",
    } as never,
  })

  const { submit, pending, message, tone } = useActionForm(
    form,
    terminateContract as never,
    {
      success: "Contrat rompu.",
      undo: { keys: [`contract:${contract.id}`], undone: "Résiliation annulée." },
      onSuccess: onClose,
    }
  )

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Résilier le contrat</DialogTitle>
          <DialogDescription>
            Le cumul des {INTERIM_CEILING_DAYS} jours s&apos;arrête à cette date.{" "}
            <InfoTip>
              Sans autre contrat actif, la fiche de {contract.employeeName} passe en
              inactif.
            </InfoTip>
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-3">
          <DateControl
            form={form}
            name={"terminationDate" as never}
            label="Date de résiliation"
            required
          />
          <TextareaControl
            form={form}
            name={"terminationReason" as never}
            label="Motif"
            required
            rows={3}
          />
          <FormMessage tone={tone}>{message}</FormMessage>
          <DialogFooter>
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-[7px] border border-line bg-surface px-3 text-[13px] hover:bg-sub"
            >
              Annuler
            </button>
            <SubmitButton pending={pending} className="bg-alert">
              Résilier
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/* -------------------------------------------------------------------------- */

export function RenewContractDialog({
  firmSlug,
  contract,
  onClose,
}: {
  firmSlug: string
  contract: { id: string; employeeName: string; usedDays: number }
  onClose: () => void
}) {
  const router = useRouter()
  const form = useForm({
    resolver: zodResolver(renewContractSchema) as never,
    defaultValues: { firmSlug, id: contract.id, durationDays: 90 } as never,
  })

  const { submit, pending, message, tone } = useActionForm(
    form,
    renewContract as never,
    {
      success: "Contrat renouvelé.",
      onSuccess: () => {
        onClose()
        router.refresh()
      },
    }
  )

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Renouveler le contrat</DialogTitle>
          <DialogDescription>
            {contract.employeeName} cumule {contract.usedDays} / {INTERIM_CEILING_DAYS} jours.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-3">
          <TextControl
            form={form}
            name={"durationDays" as never}
            label="Durée (jours)"
            type="number"
            required
            hint="Le nouveau contrat démarre le lendemain de l'échéance actuelle."
          />
          <FormMessage tone={tone}>{message}</FormMessage>
          <DialogFooter>
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-[7px] border border-line bg-surface px-3 text-[13px] hover:bg-sub"
            >
              Annuler
            </button>
            <SubmitButton pending={pending}>Renouveler</SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
