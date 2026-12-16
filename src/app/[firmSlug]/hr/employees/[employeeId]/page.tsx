import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"

import { ContractsTab } from "@/app/[firmSlug]/hr/employees/[employeeId]/contracts-tab"
import { DocumentsTab } from "@/app/[firmSlug]/hr/employees/[employeeId]/documents-tab"
import { OverviewDetails } from "@/app/[firmSlug]/hr/employees/[employeeId]/overview-details"
import { LeaveDecision } from "@/app/[firmSlug]/hr/leaves/leave-dialogs"
import {
  RecordHeaderActions,
  UploadDocumentButton,
} from "@/app/[firmSlug]/hr/employees/[employeeId]/record-actions"
import { InterimMeterPanel } from "@/components/interim-meter"
import { Panel } from "@/components/panel"
import { Avatar, StatusPill, TagCode } from "@/components/primitives"
import { RecordPager } from "@/components/record-pager"
import { RecordTabs } from "@/components/record-tabs"
import { Timeline, TimelineNode } from "@/components/timeline"
import { TopBar } from "@/components/shell/top-bar"
import {
  formatDate,
  formatDateProse,
  formatDays,
  formatNumber,
  initials,
} from "@/lib/format"
import {
  loadEmployeeSearchParams,
  serializeEmployeeSearchParams,
  toEmployeeQuery,
} from "@/lib/queries/employee-params"
import { db } from "@/lib/db"
import { canonicalMaritalStatus } from "@/lib/forms/hr-schemas"
import { requireFirmPage } from "@/server/auth/firm-page"
import { defaultAlertThresholdFor } from "@/server/domain/hr-settings"
import { roleAtLeast } from "@/types/auth"
import { INTERIM_CEILING_DAYS } from "@/server/domain/interim-ceiling"
import {
  expireOverdueLeaveRequests,
  leaveDecisionDeadline,
} from "@/server/leaves/expiry"
import { getEmployeeRecord } from "@/server/queries/employee-record"
import { employeeIdSequence } from "@/server/queries/employees"
import { firmHomeHref } from "@/lib/firm-home"

export const metadata: Metadata = { title: "Fiche employé" }

/** `module` gates a tab on a firm module being enabled (§3.4). */
const TABS: { id: string; label: string; module?: string }[] = [
  { id: "apercu", label: "Aperçu" },
  { id: "contrats", label: "Contrats" },
  { id: "conges", label: "Congés" },
  { id: "documents", label: "Documents", module: "documents" },
  { id: "parcours", label: "Parcours" },
]

const STATUS_TONE: Record<string, "ok" | "signal" | "muted" | "alert"> = {
  ACTIVE: "ok",
  ON_LEAVE: "signal",
  INACTIVE: "muted",
  SUSPENDED: "signal",
  TERMINATED: "alert",
}

const STATUS_LABELS: Record<string, string> = {
  ACTIVE: "Actif",
  ON_LEAVE: "En congé",
  INACTIVE: "Inactif",
  SUSPENDED: "Suspendu",
  TERMINATED: "Sorti",
}

const LEAVE_LABELS: Record<string, string> = {
  ANNUAL: "Congé annuel",
  SICK: "Congé maladie",
  MATERNITY: "Congé maternité",
  PATERNITY: "Congé paternité",
  UNPAID: "Congé sans solde",
  SPECIAL: "Congé spécial",
  COMPENSATORY: "Récupération",
}

const LEAVE_STATUS: Record<string, { label: string; tone: "ok" | "signal" | "alert" | "muted" }> = {
  APPROVED: { label: "Approuvé", tone: "ok" },
  PENDING: { label: "En attente", tone: "signal" },
  REJECTED: { label: "Refusé", tone: "alert" },
  CANCELLED: { label: "Annulé", tone: "muted" },
}

/**
 * §5.5 — the employee record.
 *
 * Five tabs over one person. The tab is a URL parameter so a specific tab is
 * linkable, and prev/next walks the result set the user arrived from rather
 * than the table by id.
 */
export default async function EmployeePage({
  params,
  searchParams,
}: PageProps<"/[firmSlug]/hr/employees/[employeeId]">) {
  const { firmSlug, employeeId } = await params
  const ctx = await requireFirmPage(firmSlug, { module: "hr" })
  const raw = await searchParams

  // Requests nobody decided in time are refused before the record is read,
  // so the Congés tab never offers to approve one that can no longer be.
  await expireOverdueLeaveRequests(db, { firmId: ctx.firmId })

  const record = await getEmployeeRecord(employeeId, ctx)
  if (!record) notFound()

  const { employee, ceiling, chains, leaves, balances, documents, parcours } = record

  const documentsEnabled = ctx.firm.modules.includes("documents")
  const tabs = TABS.filter((tab) => !tab.module || ctx.firm.modules.includes(tab.module))
  const requested = typeof raw.tab === "string" ? raw.tab : "apercu"
  const tab = tabs.some((entry) => entry.id === requested) ? requested : "apercu"

  const listParams = loadEmployeeSearchParams(raw)
  const listQuery = toEmployeeQuery(listParams)
  const sequence = await employeeIdSequence(listQuery, ctx)
  const index = sequence.indexOf(employeeId)
  const listSuffix = serializeEmployeeSearchParams(listParams)
  const neighbour = (offset: number) => {
    const id = index === -1 ? undefined : sequence[index + offset]
    if (!id) return null
    return `/${firmSlug}/hr/employees/${id}${serializeEmployeeSearchParams({
      ...listParams,
    })}${listSuffix ? "&" : "?"}tab=${tab}`.replace("?&", "?")
  }

  const year = new Date().getFullYear()
  const currentBalances = balances.filter((balance) => balance.year === year)

  const canWrite = roleAtLeast(ctx.role, "MANAGER")

  const [clients, departments, siblings] = await Promise.all([
    canWrite
      ? db.client.findMany({
          where: {
            firmId: ctx.firmId,
            status: { in: ["ACTIVE", "PROSPECT"] },
            ...(ctx.assignedClientIds ? { id: { in: ctx.assignedClientIds } } : {}),
          },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        })
      : Promise.resolve([]),
    canWrite
      ? db.department.findMany({
          where: { firmId: ctx.firmId },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        })
      : Promise.resolve([]),
    canWrite
      ? db.firm.findMany({
          where: { holdingId: ctx.firm.holdingId, NOT: { id: ctx.firmId } },
          orderBy: { name: "asc" },
          select: {
            id: true,
            name: true,
            clients: {
              where: { status: { in: ["ACTIVE", "PROSPECT"] } },
              orderBy: { name: "asc" },
              select: { id: true, name: true, firmId: true },
            },
          },
        })
      : Promise.resolve([]),
  ])

  const toInput = (value: Date | null | undefined) =>
    value ? new Date(value).toISOString().slice(0, 10) : ""

  /**
   * The cards, and the pieces that may be linked to one.
   *
   * `linkedToContractId` lets the picker grey out a document another contract
   * already claims — the server would accept it and silently move the link, and
   * a picker that hides that is a picker that loses a link.
   */
  const linkedByDocumentId = new Map(
    record.contracts
      .filter((contract) => contract.contractDocument)
      .map((contract) => [contract.contractDocument!.id, contract.id])
  )

  const contractCards = record.contracts.map((contract) => ({
    id: contract.id,
    type: contract.type,
    status: contract.status,
    startDate: contract.startDate,
    endDate: contract.endDate,
    days: Math.max(
      0,
      Math.round(
        ((contract.endDate ?? new Date()).getTime() -
          contract.startDate.getTime()) /
          86_400_000
      ) + 1
    ),
    position: contract.position,
    conventionName: contract.conventionName,
    categoryName: contract.categoryName,
    conventionCategoryId: contract.conventionCategory?.id ?? null,
    salary: contract.salary === null ? null : Number(contract.salary),
    workingHours: contract.workingHours,
    trialPeriodEnd: contract.trialPeriodEnd,
    alertThreshold: contract.alertThreshold,
    isAutoRenewal: contract.isAutoRenewal,
    isVise: contract.isVise,
    notes: contract.notes,
    terminationReason: contract.terminationReason,
    terminationDate: contract.terminationDate,
    client: contract.client,
    document: contract.contractDocument,
  }))

  const linkableDocuments = documents.map((document) => ({
    id: document.id,
    fileName: document.fileName,
    documentType: document.documentType,
    mimeType: document.mimeType,
    fileSize: document.fileSize,
    expiryDate: document.expiryDate,
    isVerified: document.isVerified,
    linkedToContractId: linkedByDocumentId.get(document.id) ?? null,
  }))

  const editDefaults = {
    id: employee.id,
    name: `${employee.firstName} ${employee.lastName}`,
    firstName: employee.firstName,
    lastName: employee.lastName,
    matricule: employee.matricule,
    dateOfBirth: toInput(employee.dateOfBirth),
    placeOfBirth: employee.placeOfBirth ?? "",
    gender: employee.gender ?? "",
    // An older spelling ("MARIE") shows, and is offered, as its choice.
    maritalStatus: canonicalMaritalStatus(employee.maritalStatus),
    nationality: employee.nationality ?? "",
    cni: employee.cni ?? "",
    fatherName: employee.fatherName ?? "",
    motherName: employee.motherName ?? "",
    phone: employee.phone ?? "",
    email: employee.email ?? "",
    address: employee.address ?? "",
    hireDate: toInput(employee.hireDate),
    jobTitle: employee.jobTitle ?? "",
    category: employee.category ?? "",
    departmentId: employee.department?.id ?? "",
    assignedClientId: employee.assignedClient?.id ?? "",
    status: employee.status,
    netSalary:
      employee.netSalary === null ? "" : String(Math.round(Number(employee.netSalary))),
    contractEndDate: toInput(employee.contractEndDate),
    // The dialog's "Répercuter sur le contrat actif" writes the classification
    // to the current contract, so that is where it is read from.
    conventionName: record.current?.conventionName ?? "",
    categoryName: record.current?.categoryName ?? "",
    conventionCategoryId: record.current?.conventionCategory?.id ?? "",
  }

  return (
    <>
      <TopBar
        homeHref={firmHomeHref(ctx.firm)}
        crumbs={[
          { label: ctx.firm.name, href: firmHomeHref(ctx.firm) },
          { label: "RH" },
          { label: "Employés", href: `/${firmSlug}/hr/employees${listSuffix}` },
          { label: `${employee.firstName} ${employee.lastName}` },
        ]}
      />

      <div className="flex-1 overflow-y-auto">
        <div className=" p-4.5">
          <RecordPager
            backHref={`/${firmSlug}/hr/employees${listSuffix}`}
            backLabel="Employés"
            position={index === -1 ? null : index + 1}
            total={sequence.length}
            prevHref={neighbour(-1)}
            nextHref={neighbour(1)}
          />

          <Panel padded={false}>
            <div className="flex flex-wrap items-center gap-3.5 p-[15px]">
              <Avatar
                initials={initials(employee.firstName, employee.lastName)}
                size={44}
                className="rounded-[10px]"
              />
              <div className="min-w-0">
                <h1 className="text-[19px] leading-tight font-semibold tracking-[-0.022em]">
                  {employee.firstName} {employee.lastName}
                </h1>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[12.5px] text-ink-3">
                  <span className="mono">{employee.matricule}</span>
                  {employee.jobTitle ? <span>· {employee.jobTitle}</span> : null}
                  {employee.assignedClient ? (
                    <span>· {employee.assignedClient.name}</span>
                  ) : null}
                  <StatusPill dot tone={STATUS_TONE[employee.status] ?? "muted"}>
                    {STATUS_LABELS[employee.status] ?? employee.status}
                  </StatusPill>
                </div>
              </div>

              <RecordHeaderActions
                firmSlug={firmSlug}
                employee={editDefaults}
                clients={clients}
                departments={departments}
                transferTargets={siblings.map((firm) => ({
                  id: firm.id,
                  name: firm.name,
                }))}
                transferClients={siblings.flatMap((firm) => firm.clients)}
                canWrite={canWrite}
              />
            </div>

            <RecordTabs
              tabs={tabs.map((entry) => ({
                id: entry.id,
                label:
                  entry.id === "documents"
                    ? `Documents (${formatNumber(documents.length)})`
                    : entry.label,
              }))}
              active={tab}
            />
          </Panel>

          <div className="mt-3.5">
            {tab === "apercu" ? (
              <div className="grid items-start gap-3.5 lg:grid-cols-[minmax(0,1fr)_340px]">
                <OverviewDetails
                  // A save, here or from the dialog, moves `updatedAt`: start
                  // again from the record as stored.
                  key={employee.updatedAt.toISOString()}
                  firmSlug={firmSlug}
                  employeeId={employee.id}
                  firmName={ctx.firm.name}
                  saved={{
                    dateOfBirth: editDefaults.dateOfBirth,
                    placeOfBirth: editDefaults.placeOfBirth,
                    gender: editDefaults.gender,
                    maritalStatus: editDefaults.maritalStatus,
                    nationality: editDefaults.nationality,
                    cni: editDefaults.cni,
                    phone: editDefaults.phone,
                    email: editDefaults.email,
                    address: editDefaults.address,
                    fatherName: editDefaults.fatherName,
                    motherName: editDefaults.motherName,
                    hireDate: editDefaults.hireDate,
                    jobTitle: editDefaults.jobTitle,
                    category: editDefaults.category,
                    departmentId: editDefaults.departmentId,
                    assignedClientId: editDefaults.assignedClientId,
                    netSalary: editDefaults.netSalary,
                  }}
                  departments={withCurrent(departments, employee.department)}
                  clients={withCurrent(clients, employee.assignedClient)}
                  clientRequired={Boolean(ctx.assignedClientIds)}
                  currentContract={
                    record.current
                      ? {
                          type: record.current.type,
                          active: record.current.status === "ACTIVE",
                        }
                      : null
                  }
                  updatedLabel={formatDateProse(employee.updatedAt)}
                  today={toInput(new Date())}
                  canWrite={canWrite}
                />

                <div className="flex flex-col gap-3.5">
                  <Panel
                    title="Plafond légal intérim"
                    description={`Durée cumulée maximale : ${INTERIM_CEILING_DAYS} jours par employeur.`}
                    footer={{
                      summary: ceiling.applicable
                        ? ceiling.remainingDays === 0
                          ? "Plafond atteint. Le contrat est requalifiable en CDI."
                          : ceiling.remainingDays <= 90
                            ? "Au-delà, le contrat est requalifiable en CDI."
                            : "Marge confortable, aucune action requise."
                        : "Les jours effectués dans une autre filiale ne comptent pas ici.",
                    }}
                  >
                    <InterimMeterPanel
                      usedDays={ceiling.usedDays}
                      projectedDays={ceiling.projectedDays}
                      applicable={ceiling.applicable}
                    />
                  </Panel>

                  <Panel
                    title="Solde de congés"
                    description={`Exercice ${year}.`}
                    footer={
                      currentBalances.length === 0
                        ? { summary: "Aucun solde enregistré pour cet exercice." }
                        : undefined
                    }
                  >
                    {currentBalances.map((balance) => {
                      const total = Number(balance.totalDays)
                      const remaining = Number(balance.remainingDays)
                      const ratio = total === 0 ? 0 : (remaining / total) * 100
                      return (
                        <div key={balance.id} className="mb-2.5 last:mb-0">
                          <div className="mb-1.5 flex justify-between text-[12.5px]">
                            <span className="text-ink-2">
                              {LEAVE_LABELS[balance.leaveType] ?? balance.leaveType}
                            </span>
                            <span className="num">
                              <b>{formatNumber(remaining)}</b>
                              <span className="text-ink-3"> sur {formatNumber(total)} j</span>
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-sm bg-sunken">
                            <div
                              className="h-full rounded-sm bg-brand"
                              style={{ width: `${Math.max(0, Math.min(100, ratio))}%` }}
                            />
                          </div>
                        </div>
                      )
                    })}
                  </Panel>
                </div>
              </div>
            ) : null}

            {tab === "contrats" ? (
              /*
                Two columns: the cards are the working surface and take the
                width; the chain is a compact summary beside them, carrying the
                one cumulative figure that is computed correctly.
              */
              <div className="grid items-start gap-3.5 lg:grid-cols-[minmax(0,1fr)_320px]">
                <ContractsTab
                  firmSlug={firmSlug}
                  employee={{
                    id: employee.id,
                    name: `${employee.firstName} ${employee.lastName}`,
                    matricule: employee.matricule,
                  }}
                  contracts={contractCards}
                  clients={clients}
                  documents={linkableDocuments}
                  usedDays={ceiling.usedDays}
                  canWrite={canWrite}
                  defaultAlertThreshold={await defaultAlertThresholdFor(ctx.firmId)}
                />

                <Panel
                  title="Chaîne de renouvellement"
                  /*
                    The count only: `InterimMeterPanel` below states the
                    cumulative figure itself, and repeating it here was the
                    same duplication this change set out to remove.
                  */
                  description={`${formatNumber(record.contracts.length)} contrat${record.contracts.length > 1 ? "s" : ""} dans cette filiale.`}
                  stats={[
                    {
                      label: "Renouvellements",
                      value: formatNumber(Math.max(0, record.contracts.length - 1)),
                    },
                  ]}
                  footer={{
                    summary:
                      record.contracts.length === 0
                        ? "Aucun contrat enregistré."
                        : "Le cumul ne compte que les contrats d'intérim, jours écoulés, chevauchements déduits.",
                  }}
                >
                  {ceiling.applicable ? (
                    <div className="mb-3">
                      <InterimMeterPanel
                        usedDays={ceiling.usedDays}
                        projectedDays={ceiling.projectedDays}
                        applicable={ceiling.applicable}
                      />
                    </div>
                  ) : null}

                  {chains.map((chain) => (
                    <Timeline key={chain.id}>
                      {[...chain.steps].reverse().map((step) => (
                        <TimelineNode
                          key={step.contract.id}
                          live={step.contract.status === "ACTIVE"}
                          title={
                            <>
                              <TagCode>{step.contract.type}</TagCode>{" "}
                              <span className="text-ink-2">
                                {step.contract.status === "ACTIVE"
                                  ? "en cours"
                                  : step.contract.status === "RENEWED"
                                    ? "renouvelé"
                                    : step.contract.status === "TERMINATED"
                                      ? "résilié"
                                      : "expiré"}
                              </span>
                            </>
                          }
                          meta={`${formatDate(step.contract.startDate)} → ${
                            step.contract.endDate
                              ? formatDate(step.contract.endDate)
                              : "indéterminée"
                          }`}
                          note={
                            <>
                              {/*
                                The contract's own length, and nothing
                                cumulative: the running total that used to sit
                                here counted whole spans and double-counted the
                                day shared by two adjacent contracts, so it
                                disagreed with the legal figure above.
                              */}
                              {formatDays(step.days)}
                              {step.contract.client
                                ? ` · ${step.contract.client.name}`
                                : null}
                              {step.contract.isVise ? " · visé" : " · visa en attente"}
                            </>
                          }
                        />
                      ))}
                    </Timeline>
                  ))}
                </Panel>
              </div>
            ) : null}

            {tab === "conges" ? (
              <Panel
                title="Demandes de congé"
                description={`Exercice ${year} et historique.`}
                stats={[
                  {
                    label: "Demandes",
                    value: formatNumber(leaves.length),
                  },
                  {
                    label: "En attente",
                    value: formatNumber(
                      leaves.filter((leave) => leave.status === "PENDING").length
                    ),
                    tone: leaves.some((leave) => leave.status === "PENDING")
                      ? "signal"
                      : "default",
                  },
                ]}
                padded={false}
                footer={{
                  summary:
                    leaves.length === 0
                      ? "Aucune demande enregistrée."
                      : `${formatNumber(leaves.length)} demandes affichées.`,
                }}
              >
                {leaves.length > 0 ? (
                  <table className="w-full border-separate border-spacing-0">
                    <thead>
                      <tr>
                        {[
                          "Type",
                          "Période",
                          "Durée",
                          "Demandé le",
                          "Statut",
                          ...(canWrite ? [""] : []),
                        ].map((header, index) => (
                          <th
                            key={index}
                            scope="col"
                            className="h-[33px] border-y border-line bg-sub px-2.5 text-left text-[11.5px] font-medium text-ink-3 first:pl-[15px] last:pr-[15px]"
                          >
                            {header}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {leaves.map((leave) => (
                        <tr key={leave.id}>
                          <td className="h-row border-b border-line px-2.5 pl-[15px] text-[13px] font-medium">
                            {LEAVE_LABELS[leave.leaveType] ?? leave.leaveType}
                          </td>
                          <td className="mono h-row border-b border-line px-2.5 text-xs text-ink-2">
                            {formatDate(leave.startDate)} → {formatDate(leave.endDate)}
                          </td>
                          <td className="num h-row border-b border-line px-2.5 text-[13px]">
                            {formatDays(Number(leave.totalDays))}
                          </td>
                          <td className="h-row border-b border-line px-2.5 text-[13px] text-ink-2">
                            {formatDateProse(leave.requestedAt)}
                          </td>
                          <td className="h-row border-b border-line px-2.5 py-1.5 last:pr-[15px]">
                            <div className="flex flex-col items-start gap-0.5">
                              <StatusPill
                                dot
                                tone={LEAVE_STATUS[leave.status]?.tone ?? "muted"}
                              >
                                {LEAVE_STATUS[leave.status]?.label ?? leave.status}
                              </StatusPill>
                              {leave.status === "PENDING" ? (
                                <span className="text-[11.5px] text-ink-3">
                                  À valider au plus tard le{" "}
                                  {formatDate(leaveDecisionDeadline(leave))}
                                </span>
                              ) : leave.status === "REJECTED" && leave.rejectionReason ? (
                                <span
                                  title={leave.rejectionReason}
                                  className="line-clamp-1 max-w-[280px] text-[11.5px] text-ink-3"
                                >
                                  {leave.rejectionReason}
                                </span>
                              ) : null}
                            </div>
                          </td>
                          {canWrite ? (
                            <td className="h-row border-b border-line px-2.5 py-1.5 text-right last:pr-[15px]">
                              {leave.status === "PENDING" ? (
                                <LeaveDecision
                                  firmSlug={firmSlug}
                                  request={{
                                    id: leave.id,
                                    employeeName: `${employee.firstName} ${employee.lastName}`,
                                  }}
                                />
                              ) : null}
                            </td>
                          ) : null}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : null}
              </Panel>
            ) : null}

            {tab === "documents" && documentsEnabled ? (
              <Panel
                title="Documents"
                description="Pièces rattachées à la personne et à l'emploi."
                stats={[
                  {
                    label: "Vérifiés",
                    value: `${formatNumber(documents.filter((d) => d.isVerified).length)} sur ${formatNumber(documents.length)}`,
                  },
                ]}
                tools={
                  canWrite ? (
                    <UploadDocumentButton
                      firmSlug={firmSlug}
                      employeeId={employee.id}
                    />
                  ) : null
                }
                footer={{
                  summary: (() => {
                    const pending = documents.filter((d) => !d.isVerified).length
                    const expired = documents.filter(
                      (d) => d.expiryDate && d.expiryDate < new Date()
                    ).length
                    if (documents.length === 0) return "Aucune pièce déposée."
                    return [
                      pending > 0
                        ? `${formatNumber(pending)} en attente de vérification`
                        : "Toutes les pièces sont vérifiées",
                      expired > 0 ? `${formatNumber(expired)} expirée${expired > 1 ? "s" : ""}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  })(),
                  action: (
                    <Link
                      href={`/${firmSlug}/documents?employee=${employee.id}`}
                      className="font-medium hover:text-brand"
                    >
                      Ouvrir dans Documents
                    </Link>
                  ),
                }}
              >
                <DocumentsTab
                  documents={documents}
                  firmSlug={firmSlug}
                  canWrite={canWrite}
                />
              </Panel>
            ) : null}

            {tab === "parcours" ? (
              <Panel
                title="Parcours dans le groupe"
                description="Une personne, un emploi par filiale, avec son propre matricule."
                stats={[{ label: "Filiales", value: formatNumber(parcours.length) }]}
                footer={{
                  summary: `Les ${INTERIM_CEILING_DAYS} jours se comptent par employeur : les jours effectués dans une autre filiale n'entrent pas dans le plafond ${ctx.firm.name}.`,
                }}
              >
                <Timeline>
                  {parcours.map((entry) => (
                    <TimelineNode
                      key={entry.firmId}
                      live={entry.current}
                      title={entry.firmName}
                      meta={entry.current ? employee.matricule : (entry.matricule ?? undefined)}
                      trailing={
                        entry.current ? (
                          <StatusPill tone="ok">En cours</StatusPill>
                        ) : (
                          <StatusPill tone="muted">
                            {entry.to ? `jusqu'au ${formatDate(entry.to)}` : "historique"}
                          </StatusPill>
                        )
                      }
                      note={
                        <>
                          {entry.current
                            ? `${formatNumber(entry.contractCount)} contrat${entry.contractCount > 1 ? "s" : ""}`
                            : null}
                          {entry.current ? " · " : null}
                          {entry.note}
                        </>
                      }
                    />
                  ))}
                </Timeline>

                {parcours.length === 1 ? (
                  <p className="mt-2 text-[12.5px] text-ink-3">
                    Aucun transfert enregistré. Un employé recruté séparément par
                    une autre filiale apparaît là-bas comme un dossier distinct :
                    les dossiers ne sont pas rapprochés automatiquement.
                  </p>
                ) : null}
              </Panel>
            ) : null}
          </div>
        </div>
      </div>
    </>
  )
}

/** The record's own option, kept even when the list no longer offers it. */
function withCurrent(
  options: { id: string; name: string }[],
  current: { id: string; name: string } | null | undefined
) {
  if (!current || options.some((option) => option.id === current.id)) return options
  return [current, ...options]
}
