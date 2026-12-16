"use client"

import { InfoTip } from "@/components/info-tip"
import * as React from "react"
import { useRouter } from "next/navigation"
import { Controller, useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"

import { SuffixInput, formatAmount } from "@/components/forms/amount-input"
import {
  ClassificationFields,
  catalogCategory,
} from "@/components/forms/classification-fields"
import {
  CheckboxControl,
  DateControl,
  FieldGrid,
  SelectControl,
  TextControl,
  TextareaControl,
} from "@/components/forms/controls"
import { EntityCombobox, type EntityOption } from "@/components/forms/entity-combobox"
import {
  Field,
  FormMessage,
  SubmitButton,
  fieldProps,
  inputClass,
} from "@/components/forms/form-field"
import { FormSection } from "@/components/forms/form-section"
import { PeriodFields } from "@/components/forms/period-fields"
import { SegmentedField } from "@/components/forms/segmented-field"
import { useActionForm } from "@/components/forms/use-action-form"
import { useContractCatalog } from "@/components/forms/use-contract-catalog"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  allowsOpenEnd,
  requiresClient,
  resolveEnd,
  type DurationChoice,
} from "@/lib/contract-period"
import type { ClassificationValue } from "@/lib/conventions"
import { formatNumber } from "@/lib/format"
import {
  CONTRACT_TYPES,
  EMPLOYEE_STATUSES,
  GENDERS,
  createEmployeeSchema,
  deleteEmployeeSchema,
  maritalStatusOptions,
  updateEmployeeSchema,
} from "@/lib/forms/hr-schemas"
import {
  createEmployee,
  deleteEmployee,
  updateEmployee,
} from "@/server/actions/employees"

/**
 * The employee wizard.
 *
 * Two steps, because the form is twenty fields and they divide cleanly:
 * *informations personnelles* is who the person is, *informations
 * professionnelles* is what they do here. Step one is validated before step two
 * appears, so a missing name is caught where it was typed rather than after
 * scrolling past a page of employment detail.
 *
 * On creation this writes an employee **and their first contract**, in one
 * transaction — see `createEmployee`. Step two is laid out as that contract:
 * its type, its start (the hire date) and duration, its client, then the job
 * and its classification. The dialog says so, because a form that silently
 * creates a second record is a surprise the first time somebody looks at the
 * contracts list.
 */

export type EmployeeOption = { id: string; name: string }

export type EmployeeDefaults = {
  id: string
  firstName: string
  lastName: string
  matricule: string
  dateOfBirth: string
  placeOfBirth: string
  gender: string
  maritalStatus: string
  nationality: string
  cni: string
  fatherName: string
  motherName: string
  phone: string
  email: string
  address: string
  hireDate: string
  jobTitle: string
  /** The record's own category label — legacy free text, kept as it is. */
  category: string
  departmentId: string
  assignedClientId: string
  status: string
  netSalary: string
  contractEndDate: string
  /** The current contract's classification, offered for editing. */
  conventionName: string
  categoryName: string
  conventionCategoryId: string
}

const STATUS_OPTIONS = [
  { value: "ACTIVE", label: "Actif" },
  { value: "ON_LEAVE", label: "En congé" },
  { value: "INACTIVE", label: "Inactif" },
  { value: "SUSPENDED", label: "Suspendu" },
  { value: "TERMINATED", label: "Sorti" },
] satisfies { value: (typeof EMPLOYEE_STATUSES)[number]; label: string }[]

const GENDER_OPTIONS = [
  { value: "MALE", label: "Masculin" },
  { value: "FEMALE", label: "Féminin" },
  { value: "OTHER", label: "Autre" },
] satisfies { value: (typeof GENDERS)[number]; label: string }[]

export const CONTRACT_TYPE_OPTIONS = [
  { value: "INTERIM", label: "Intérim" },
  { value: "CDD", label: "CDD" },
  { value: "CDI", label: "CDI" },
  { value: "STAGE", label: "Stage" },
  { value: "PRESTATION", label: "Prestation" },
] satisfies { value: (typeof CONTRACT_TYPES)[number]; label: string }[]

type ContractType = (typeof CONTRACT_TYPES)[number]
type CreateValues = ReturnType<typeof createEmployeeDefaults>
type PeriodState = { choice: DurationChoice; customEnd: string }

function createEmployeeDefaults(firmSlug: string) {
  return {
    firmSlug,
    firstName: "",
    lastName: "",
    dateOfBirth: "",
    placeOfBirth: "",
    gender: "" as "" | "MALE" | "FEMALE" | "OTHER",
    maritalStatus: "",
    nationality: "Sénégalaise",
    cni: "",
    fatherName: "",
    motherName: "",
    phone: "",
    email: "",
    address: "",
    photoUrl: "",
    hireDate: new Date().toISOString().slice(0, 10),
    jobTitle: "",
    category: "",
    departmentId: "",
    assignedClientId: "",
    status: "ACTIVE" as (typeof EMPLOYEE_STATUSES)[number],
    netSalary: "",
    contractEndDate: "",
    matricule: "",
    contractType: "INTERIM" as ContractType,
    conventionName: "",
    categoryName: "",
    conventionCategoryId: "",
  }
}

const STEP_ONE_FIELDS = [
  "firstName",
  "lastName",
  "dateOfBirth",
  "placeOfBirth",
  "gender",
  "maritalStatus",
  "nationality",
  "cni",
  "fatherName",
  "motherName",
  "phone",
  "email",
  "address",
] as const

export function EmployeeDialog({
  firmSlug,
  employee,
  clients,
  departments,
  onClose,
}: {
  firmSlug: string
  /** `null` creates; a record edits. */
  employee: EmployeeDefaults | null
  clients: EmployeeOption[]
  departments: EmployeeOption[]
  onClose: () => void
}) {
  const router = useRouter()
  const isEdit = employee !== null
  const [step, setStep] = React.useState<1 | 2>(1)
  const { catalog, failed } = useContractCatalog(firmSlug)
  // The first contract's duration (creation only): the end date is derived
  // from the hire date and this choice, as in the contract dialog.
  const [period, setPeriod] = React.useState<PeriodState>({ choice: "", customEnd: "" })

  const form = useForm<CreateValues>({
    resolver: zodResolver(
      isEdit ? updateEmployeeSchema : createEmployeeSchema
    ) as never,
    defaultValues: employee
      ? ({
          ...createEmployeeDefaults(firmSlug),
          ...employee,
          gender: employee.gender as "" | "MALE" | "FEMALE" | "OTHER",
          status: employee.status as (typeof EMPLOYEE_STATUSES)[number],
          netSalary: formatAmount(employee.netSalary),
          syncActiveContract: true,
        } as never)
      : (createEmployeeDefaults(firmSlug) as never),
  })
  const values = useWatch({ control: form.control }) as CreateValues
  const errors = form.formState.errors

  const { submit, pending, message, tone } = useActionForm<CreateValues, unknown>(
    form,
    async (values) => {
      if (isEdit) {
        const result = await updateEmployee({ ...values, id: employee.id })
        return result.ok ? { ok: true, data: result.data } : result
      }
      const result = await createEmployee(values)
      return result.ok ? { ok: true, data: result.data } : result
    },
    {
      onSuccess: () => {
        onClose()
        router.refresh()
      },
    }
  )

  async function next() {
    const valid = await form.trigger(STEP_ONE_FIELDS as unknown as never)
    if (valid) setStep(2)
  }

  /* ---- first contract (creation) ----------------------------------------- */
  const revalidate = () => form.formState.submitCount > 0

  function applyEnd(next: { start?: string; type?: ContractType; period?: PeriodState }) {
    const start = next.start ?? values.hireDate
    const type = next.type ?? values.contractType
    const p = next.period ?? period
    form.setValue(
      "contractEndDate",
      resolveEnd(start, type === "CDI" ? "indef" : p.choice, p.customEnd),
      { shouldDirty: true, shouldValidate: revalidate() }
    )
    if (next.period) setPeriod(next.period)
  }

  function changeType(type: ContractType) {
    form.setValue("contractType", type, { shouldDirty: true, shouldValidate: revalidate() })
    let nextPeriod = period
    if (type === "CDI") nextPeriod = { ...period, choice: "indef" }
    else if (period.choice === "indef" && !allowsOpenEnd(type)) {
      nextPeriod = { ...period, choice: "" }
    }
    applyEnd({ type, period: nextPeriod })
    if (!requiresClient(type)) form.clearErrors("assignedClientId")
  }

  /* ---- classification ---------------------------------------------------- */
  const classification: ClassificationValue = {
    conventionName: values.conventionName ?? "",
    categoryName: values.categoryName ?? "",
    categoryId: values.conventionCategoryId ?? "",
  }
  const minimum = catalogCategory(catalog, classification)

  function changeClassification(next: ClassificationValue) {
    const options = { shouldDirty: true }
    form.setValue("conventionName", next.conventionName, options)
    form.setValue("categoryName", next.categoryName, options)
    form.setValue("conventionCategoryId", next.categoryId, options)
  }

  const clientOptions: EntityOption[] = clients.map((client) => ({
    value: client.id,
    label: client.name,
    avatar: "square",
  }))
  const departmentOptions = departments.map((department) => ({
    value: department.id,
    label: department.name,
  }))
  const clientRequired = !isEdit && requiresClient(values.contractType)

  const clientField = (
    <Controller
      control={form.control}
      name="assignedClientId"
      render={({ field }) => (
        <Field
          label="Client affecté"
          htmlFor="assignedClientId"
          required={clientRequired}
          hint="Détermine qui, parmi les responsables, voit cette fiche."
          error={errors.assignedClientId?.message}
        >
          <EntityCombobox
            id="assignedClientId"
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
            invalid={Boolean(errors.assignedClientId)}
            describedBy={errors.assignedClientId ? "assignedClientId-error" : undefined}
          />
        </Field>
      )}
    />
  )

  const positionField = (
    <Field label="Poste" htmlFor="jobTitle" error={errors.jobTitle?.message}>
      <input
        {...fieldProps("jobTitle", errors.jobTitle?.message)}
        {...form.register("jobTitle")}
        list="employee-positions"
        autoComplete="off"
        placeholder="Ex. Opérateur de quai"
        className={inputClass}
      />
      <datalist id="employee-positions">
        {(catalog?.positions ?? []).map((position) => (
          <option key={position} value={position} />
        ))}
      </datalist>
    </Field>
  )

  const salaryField = (
    <Controller
      control={form.control}
      name="netSalary"
      render={({ field }) => (
        <Field
          label="Salaire net mensuel"
          htmlFor="netSalary"
          error={errors.netSalary?.message}
          hint={
            minimum
              ? // The grid's minimums are gross amounts: shown for reference,
                // never compared with the net typed here.
                `Minimum conventionnel : ${formatNumber(minimum.monthlyMin)} F brut.`
              : undefined
          }
        >
          <SuffixInput
            id="netSalary"
            amount
            suffix="FCFA"
            placeholder="0"
            value={field.value}
            onChange={field.onChange}
            onBlur={field.onBlur}
            inputRef={field.ref}
            error={errors.netSalary?.message}
          />
        </Field>
      )}
    />
  )

  const legacyCategory =
    isEdit && employee.category && !values.categoryName ? employee.category : null

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[92svh] w-[min(760px,calc(100%-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
        <DialogHeader className="px-5 pt-5 pb-3">
          <DialogTitle>
            {isEdit ? "Modifier l'employé" : "Nouvel employé"}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Le matricule n'est pas modifiable."
              : "Matricule automatique, premier contrat créé avec la fiche."}
          </DialogDescription>
        </DialogHeader>

        <ol className="flex items-center gap-2 px-5 pb-3 text-[12px]">
          {[
            { n: 1 as const, label: "Informations personnelles" },
            { n: 2 as const, label: "Informations professionnelles" },
          ].map((item) => (
            <li
              key={item.n}
              aria-current={step === item.n ? "step" : undefined}
              className={
                step === item.n
                  ? "rounded-full bg-brand-tint px-2.5 py-1 font-medium text-brand"
                  : "rounded-full bg-sub px-2.5 py-1 text-ink-3"
              }
            >
              {item.n}. {item.label}
            </li>
          ))}
        </ol>

        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
          {/* The fields scroll; the step's buttons stay in view. */}
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 pb-4">
            <div className={step === 1 ? "space-y-3 pt-1" : "hidden"}>
              <FieldGrid>
                <TextControl
                  form={form}
                  name="firstName"
                  label="Prénom"
                  required
                  autoFocus
                />
                <TextControl form={form} name="lastName" label="Nom" required />
                <DateControl form={form} name="dateOfBirth" label="Date de naissance" />
                <TextControl form={form} name="placeOfBirth" label="Lieu de naissance" />
                <SelectControl
                  form={form}
                  name="gender"
                  label="Sexe"
                  options={GENDER_OPTIONS}
                  placeholder="Non précisé"
                />
                <SelectControl
                  form={form}
                  name="maritalStatus"
                  label="Situation matrimoniale"
                  options={maritalStatusOptions(employee?.maritalStatus)}
                  placeholder="Non précisée"
                />
                <TextControl form={form} name="nationality" label="Nationalité" />
                <TextControl form={form} name="cni" label="N° CNI" mono />
                <TextControl form={form} name="fatherName" label="Nom du père" />
                <TextControl form={form} name="motherName" label="Nom de la mère" />
                <TextControl form={form} name="phone" label="Téléphone" type="tel" />
                <TextControl form={form} name="email" label="Email" type="email" />
              </FieldGrid>
              <TextareaControl form={form} name="address" label="Adresse" rows={2} />
            </div>

            <div
              className={
                step === 2 ? "divide-y divide-dashed divide-line" : "hidden"
              }
            >
              {isEdit ? (
                <FormSection title="Emploi">
                  <FieldGrid>
                    <DateControl
                      form={form}
                      name="hireDate"
                      label="Date d'embauche"
                      required
                    />
                    <SelectControl
                      form={form}
                      name="status"
                      label="Statut"
                      options={STATUS_OPTIONS}
                      required
                    />
                    {clientField}
                    <SelectControl
                      form={form}
                      name="departmentId"
                      label="Service"
                      options={departmentOptions}
                      placeholder="Aucun"
                    />
                    <DateControl
                      form={form}
                      name="contractEndDate"
                      label="Fin de contrat"
                    />
                  </FieldGrid>
                </FormSection>
              ) : (
                <FormSection
                  title="Premier contrat"
                  aside="Créé avec la fiche, dans la même transaction."
                >
                  <SegmentedField
                    name="contractType"
                    label="Type"
                    required
                    value={values.contractType}
                    onChange={changeType}
                    options={CONTRACT_TYPE_OPTIONS}
                    error={errors.contractType?.message}
                  />
                  <PeriodFields
                    idPrefix="employee"
                    type={values.contractType}
                    startLabel="Date d'embauche"
                    start={values.hireDate}
                    onStartChange={(start) => {
                      form.setValue("hireDate", start, {
                        shouldDirty: true,
                        shouldValidate: revalidate(),
                      })
                      applyEnd({ start })
                    }}
                    startError={errors.hireDate?.message}
                    choice={period.choice}
                    onChoiceChange={(choice) => applyEnd({ period: { ...period, choice } })}
                    customEnd={period.customEnd}
                    onCustomEndChange={(customEnd) =>
                      applyEnd({ period: { ...period, customEnd } })
                    }
                    endError={errors.contractEndDate?.message}
                    durationRequired={!allowsOpenEnd(values.contractType)}
                  />
                  {clientField}
                </FormSection>
              )}

              <FormSection title="Poste et rémunération">
                <FieldGrid>
                  <ClassificationFields
                    idPrefix="employee"
                    catalog={catalog}
                    failed={failed}
                    value={classification}
                    onChange={changeClassification}
                    conventionError={errors.conventionName?.message}
                    categoryError={
                      errors.categoryName?.message ?? errors.conventionCategoryId?.message
                    }
                  />
                </FieldGrid>
                {legacyCategory ? (
                  <p className="text-[11.5px] text-ink-3">
                    Catégorie enregistrée sur la fiche : « {legacyCategory} ». Choisir une
                    convention et une catégorie la remplace.
                  </p>
                ) : null}
                <FieldGrid>
                  {positionField}
                  {salaryField}
                </FieldGrid>
              </FormSection>

              {isEdit ? (
                <FormSection>
                  <CheckboxControl
                    form={form}
                    name={"syncActiveContract" as never}
                    label="Répercuter poste, catégorie, salaire, client et échéance sur le contrat actif"
                    hint="Sans cela, la fiche et le contrat divergent — ce que faisait l'ancienne application, en silence."
                  />
                </FormSection>
              ) : (
                <FormSection title="Affectation">
                  <FieldGrid>
                    <SelectControl
                      form={form}
                      name="departmentId"
                      label="Service"
                      options={departmentOptions}
                      placeholder="Aucun"
                    />
                    <SelectControl
                      form={form}
                      name="status"
                      label="Statut"
                      options={STATUS_OPTIONS}
                      required
                    />
                  </FieldGrid>
                </FormSection>
              )}
            </div>

            <FormMessage tone={tone}>{message}</FormMessage>
          </div>

          <DialogFooter className="mx-0 mb-0 items-center gap-2 border-line bg-sub px-5 py-3 sm:flex-row sm:justify-end">
            {step === 2 ? (
              <button
                type="button"
                onClick={() => setStep(1)}
                className="mr-auto h-9 rounded-[7px] border border-line bg-surface px-3 text-[13px] hover:bg-sub"
              >
                Retour
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-[7px] border border-line bg-surface px-3 text-[13px] hover:bg-sub"
            >
              Annuler
            </button>
            {step === 1 ? (
              <button
                type="button"
                onClick={next}
                className="h-9 rounded-[7px] bg-ink px-3 text-[13px] font-medium text-paper hover:opacity-90"
              >
                Continuer
              </button>
            ) : (
              <SubmitButton pending={pending}>
                {isEdit ? "Enregistrer" : "Créer l'employé"}
              </SubmitButton>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/* -------------------------------------------------------------------------- */

export function DeleteEmployeeDialog({
  firmSlug,
  employee,
  onClose,
}: {
  firmSlug: string
  employee: { id: string; matricule: string; name: string }
  onClose: () => void
}) {
  const form = useForm<{ firmSlug: string; id: string; confirmMatricule: string }>({
    // The server checks the matricule too, but by then the dialog has closed
    // behind the "Annuler" toast: a typo must be caught while it is still open.
    resolver: zodResolver(
      deleteEmployeeSchema.refine(
        (values) =>
          values.confirmMatricule.toUpperCase() === employee.matricule.toUpperCase(),
        { path: ["confirmMatricule"], message: "Le matricule saisi ne correspond pas." }
      )
    ),
    defaultValues: { firmSlug, id: employee.id, confirmMatricule: "" },
  })

  const { submit, pending, message, tone } = useActionForm(form, deleteEmployee, {
    success: `${employee.name} a été supprimé.`,
    undo: { keys: [`employee:${employee.id}`], hide: true, undone: "Suppression annulée." },
    onSuccess: onClose,
  })

  const error = form.formState.errors.confirmMatricule?.message

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Supprimer {employee.name}</DialogTitle>
          <DialogDescription>
            Contrats, pièces, congés et soldes seront supprimés.{" "}
            <InfoTip>
              L&apos;historique de transfert vers d&apos;autres filiales est conservé.
            </InfoTip>
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-3">
          <Field
            label={`Saisissez ${employee.matricule} pour confirmer`}
            htmlFor="confirmMatricule"
            required
            error={error}
          >
            <input
              {...fieldProps("confirmMatricule", error)}
              {...form.register("confirmMatricule")}
              className={`${inputClass} mono`}
              autoComplete="off"
              autoFocus
            />
          </Field>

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
              Supprimer définitivement
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
