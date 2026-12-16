"use server"

import type { Prisma } from "@prisma/client"

import {
  createEmployeeSchema,
  deleteEmployeeSchema,
  importEmployeesSchema,
  toDate,
  toOptionalDate,
  updateEmployeeDetailsSchema,
  updateEmployeeSchema,
} from "@/lib/forms/hr-schemas"
import { ActionError, firmAction } from "@/server/actions/define-action"
import {
  findDuplicate,
  normaliseAmount,
  normaliseGender,
  parseEmployeeCsv,
  type DuplicateCandidate,
} from "@/server/domain/csv-import"
import { nextMatriculeWithRetry } from "@/server/domain/matricule"
import { resolveClassification } from "@/server/queries/conventions"

/**
 * Employee writes.
 *
 * The rule this file exists to keep: **creating an employee creates their
 * first contract, in the same transaction.** That is how the legacy
 * application behaved, and it is what makes the ceiling computable — an
 * employee with no contract has no history to count. The marker note is kept
 * verbatim so rows created by either application read the same.
 */

const ONBOARDING_NOTE = "Initial contract created during employee onboarding"

/** Empty strings from a form mean "not provided", not "set to empty". */
const orNull = (value: string | null | undefined) =>
  value && value.trim() ? value.trim() : null

/** A client id from a form is only honoured if it belongs to this firm. */
async function assertClientInFirm(
  tx: Prisma.TransactionClient,
  firmId: string,
  clientId: string | null
): Promise<string | null> {
  if (!clientId) return null
  const client = await tx.client.findFirst({
    where: { id: clientId, firmId },
    select: { id: true },
  })
  if (!client) {
    throw new ActionError("Client introuvable dans cette entreprise.", {
      assignedClientId: ["Client introuvable dans cette entreprise."],
    })
  }
  return client.id
}

async function assertDepartmentInFirm(
  tx: Prisma.TransactionClient,
  firmId: string,
  departmentId: string | null
): Promise<string | null> {
  if (!departmentId) return null
  const department = await tx.department.findFirst({
    where: { id: departmentId, firmId },
    select: { id: true },
  })
  if (!department) {
    throw new ActionError("Service introuvable dans cette entreprise.", {
      departmentId: ["Service introuvable dans cette entreprise."],
    })
  }
  return department.id
}

/* ==========================================================================
 * Create
 * ========================================================================== */

export const createEmployee = firmAction({
  input: createEmployeeSchema,
  minimumRole: "MANAGER",
  module: "hr",
  revalidate: (input) => [
    `/${input.firmSlug}/hr/employees`,
    `/${input.firmSlug}/hr/contracts`,
    `/${input.firmSlug}/dashboard`,
  ],
  handler: async ({ input, ctx, tx, audit }) => {
    const clientId = await assertClientInFirm(
      tx,
      ctx.firmId,
      orNull(input.assignedClientId)
    )
    const departmentId = await assertDepartmentInFirm(
      tx,
      ctx.firmId,
      orNull(input.departmentId)
    )

    const hireDate = toDate(input.hireDate)
    const contractEndDate = toOptionalDate(input.contractEndDate)

    // The first contract's convention and category. The record keeps the
    // category as its `category` label, which every existing screen shows.
    const classification = await resolveClassification(tx, input)

    // Generated inside this transaction and retried on the unique violation:
    // two people onboarding at the same moment both get a valid number.
    const employee = await nextMatriculeWithRetry(
      tx,
      ctx.firmId,
      async (matricule) =>
        tx.employee.create({
          data: {
            firmId: ctx.firmId,
            matricule: orNull(input.matricule) ?? matricule,
            firstName: input.firstName,
            lastName: input.lastName,
            dateOfBirth: toOptionalDate(input.dateOfBirth),
            placeOfBirth: orNull(input.placeOfBirth),
            gender: (orNull(input.gender) as "MALE" | "FEMALE" | "OTHER") ?? null,
            maritalStatus: orNull(input.maritalStatus),
            nationality: orNull(input.nationality),
            cni: orNull(input.cni),
            fatherName: orNull(input.fatherName),
            motherName: orNull(input.motherName),
            phone: orNull(input.phone),
            email: orNull(input.email),
            address: orNull(input.address),
            photoUrl: orNull(input.photoUrl),
            hireDate,
            jobTitle: orNull(input.jobTitle),
            category: classification.categoryName ?? orNull(input.category),
            departmentId,
            assignedClientId: clientId,
            status: input.status,
            netSalary: input.netSalary ?? null,
            contractEndDate,
          },
          select: { id: true, matricule: true },
        })
    )

    // The contract, from the same values — the legacy derivation, kept.
    const contract = await tx.contract.create({
      data: {
        firmId: ctx.firmId,
        employeeId: employee.id,
        clientId,
        ...classification,
        type: input.contractType,
        status: "ACTIVE",
        startDate: hireDate,
        endDate: contractEndDate,
        position: orNull(input.jobTitle),
        salary: input.netSalary ?? null,
        isVise: false,
        isActive: true,
        notes: ONBOARDING_NOTE,
      },
      select: { id: true },
    })

    await audit({
      action: "CREATE",
      entity: "EMPLOYEE",
      entityId: employee.id,
      metadata: {
        matricule: employee.matricule,
        contractId: contract.id,
        contractType: input.contractType,
      },
    })

    return { id: employee.id, matricule: employee.matricule }
  },
})

/* ==========================================================================
 * Update
 * ========================================================================== */

export const updateEmployee = firmAction({
  input: updateEmployeeSchema,
  minimumRole: "MANAGER",
  module: "hr",
  revalidate: (input) => [
    `/${input.firmSlug}/hr/employees`,
    `/${input.firmSlug}/hr/employees/${input.id}`,
    `/${input.firmSlug}/hr/contracts`,
  ],
  handler: async ({ input, ctx, tx, audit }) => {
    const existing = await tx.employee.findFirst({
      where: { id: input.id, firmId: ctx.firmId },
      select: { id: true, matricule: true },
    })
    if (!existing) throw new ActionError("Employé introuvable.")

    const clientId = await assertClientInFirm(
      tx,
      ctx.firmId,
      orNull(input.assignedClientId)
    )
    const departmentId = await assertDepartmentInFirm(
      tx,
      ctx.firmId,
      orNull(input.departmentId)
    )

    const hireDate = toDate(input.hireDate)
    const contractEndDate = toOptionalDate(input.contractEndDate)

    // Empty means "not touched": a legacy free-text category stays as it was.
    const classified = Boolean(
      input.conventionCategoryId?.trim() ||
        input.conventionName?.trim() ||
        input.categoryName?.trim()
    )
    const classification = classified ? await resolveClassification(tx, input) : null

    await tx.employee.update({
      where: { id: existing.id },
      data: {
        firstName: input.firstName,
        lastName: input.lastName,
        dateOfBirth: toOptionalDate(input.dateOfBirth),
        placeOfBirth: orNull(input.placeOfBirth),
        gender: (orNull(input.gender) as "MALE" | "FEMALE" | "OTHER") ?? null,
        maritalStatus: orNull(input.maritalStatus),
        nationality: orNull(input.nationality),
        cni: orNull(input.cni),
        fatherName: orNull(input.fatherName),
        motherName: orNull(input.motherName),
        phone: orNull(input.phone),
        email: orNull(input.email),
        address: orNull(input.address),
        photoUrl: orNull(input.photoUrl),
        hireDate,
        jobTitle: orNull(input.jobTitle),
        category: classification?.categoryName ?? orNull(input.category),
        departmentId,
        assignedClientId: clientId,
        status: input.status,
        netSalary: input.netSalary ?? null,
        contractEndDate,
      },
    })

    /**
     * The legacy app let the employee record and its active contract drift
     * apart silently: change the salary on the fiche and the contract still
     * said the old figure. Here the caller chooses, and the result says what
     * happened either way.
     */
    let syncedContractId: string | null = null
    if (input.syncActiveContract) {
      const active = await tx.contract.findFirst({
        where: { employeeId: existing.id, firmId: ctx.firmId, status: "ACTIVE" },
        orderBy: { startDate: "desc" },
        select: { id: true },
      })
      if (active) {
        await tx.contract.update({
          where: { id: active.id },
          data: {
            position: orNull(input.jobTitle),
            salary: input.netSalary ?? null,
            clientId,
            endDate: contractEndDate,
            ...(classification ?? {}),
          },
        })
        syncedContractId = active.id
      }
    }

    await audit({
      action: "UPDATE",
      entity: "EMPLOYEE",
      entityId: existing.id,
      metadata: {
        matricule: existing.matricule,
        syncedContractId,
      },
    })

    return { syncedContractId }
  },
})

/* ==========================================================================
 * Update in place — the record's "Aperçu" tab
 * ========================================================================== */

const DETAIL_TEXT_FIELDS = [
  "placeOfBirth",
  "maritalStatus",
  "nationality",
  "cni",
  "phone",
  "email",
  "address",
  "fatherName",
  "motherName",
  "jobTitle",
  "category",
] as const

/**
 * Writes only the fields the caller sent: the inline editor sends what changed
 * and nothing else (see `updateEmployeeDetailsSchema`).
 *
 * A manager limited to some clients edits only employees placed with those
 * clients, and cannot place one outside them: the record would vanish from
 * their own view the moment it saved.
 */
export const updateEmployeeDetails = firmAction({
  input: updateEmployeeDetailsSchema,
  minimumRole: "MANAGER",
  module: "hr",
  revalidate: (input) => [
    `/${input.firmSlug}/hr/employees`,
    `/${input.firmSlug}/hr/employees/${input.id}`,
    `/${input.firmSlug}/hr/contracts`,
  ],
  handler: async ({ input, ctx, tx, audit }) => {
    const existing = await tx.employee.findFirst({
      where: {
        id: input.id,
        firmId: ctx.firmId,
        ...(ctx.assignedClientIds
          ? { assignedClientId: { in: ctx.assignedClientIds } }
          : {}),
      },
      select: { id: true, matricule: true },
    })
    if (!existing) throw new ActionError("Employé introuvable.")

    const data: Prisma.EmployeeUncheckedUpdateInput = {}

    for (const key of DETAIL_TEXT_FIELDS) {
      if (input[key] !== undefined) data[key] = orNull(input[key])
    }
    if (input.dateOfBirth !== undefined) {
      data.dateOfBirth = toOptionalDate(input.dateOfBirth)
    }
    if (input.gender !== undefined) {
      data.gender = (orNull(input.gender) as "MALE" | "FEMALE" | "OTHER" | null) ?? null
    }
    if (input.hireDate !== undefined) data.hireDate = toDate(input.hireDate)
    if (input.netSalary !== undefined) data.netSalary = input.netSalary
    if (input.departmentId !== undefined) {
      data.departmentId = await assertDepartmentInFirm(
        tx,
        ctx.firmId,
        orNull(input.departmentId)
      )
    }
    if (input.assignedClientId !== undefined) {
      const clientId = orNull(input.assignedClientId)
      if (
        ctx.assignedClientIds &&
        (!clientId || !ctx.assignedClientIds.includes(clientId))
      ) {
        throw new ActionError("Choisissez un client de votre périmètre.", {
          assignedClientId: ["Choisissez un client de votre périmètre."],
        })
      }
      data.assignedClientId = await assertClientInFirm(tx, ctx.firmId, clientId)
    }

    const fields = Object.keys(data)
    if (fields.length === 0) return { fields, syncedContractId: null }

    await tx.employee.update({ where: { id: existing.id }, data })

    // Only what changed follows, so the contract's end date is never touched
    // from here: the record's own `contractEndDate` is not edited inline.
    let syncedContractId: string | null = null
    if (input.syncActiveContract) {
      const contract: Prisma.ContractUncheckedUpdateInput = {}
      if ("jobTitle" in data) contract.position = data.jobTitle as string | null
      if ("netSalary" in data) contract.salary = data.netSalary as number | null
      if ("assignedClientId" in data) {
        contract.clientId = data.assignedClientId as string | null
      }

      if (Object.keys(contract).length > 0) {
        const active = await tx.contract.findFirst({
          where: { employeeId: existing.id, firmId: ctx.firmId, status: "ACTIVE" },
          orderBy: { startDate: "desc" },
          select: { id: true },
        })
        if (active) {
          await tx.contract.update({ where: { id: active.id }, data: contract })
          syncedContractId = active.id
        }
      }
    }

    await audit({
      action: "UPDATE",
      entity: "EMPLOYEE",
      entityId: existing.id,
      metadata: { matricule: existing.matricule, fields, syncedContractId },
    })

    return { fields, syncedContractId }
  },
})

/* ==========================================================================
 * Delete
 * ========================================================================== */

/**
 * Deleting an employee cascades through their contracts, documents, leave
 * requests and balances. Retyping the matricule is the confirmation, for the
 * same reason a firm deletion asks for its name.
 */
export const deleteEmployee = firmAction({
  input: deleteEmployeeSchema,
  minimumRole: "ADMIN",
  module: "hr",
  revalidate: (input) => [
    `/${input.firmSlug}/hr/employees`,
    `/${input.firmSlug}/hr/contracts`,
  ],
  handler: async ({ input, ctx, tx, audit }) => {
    const employee = await tx.employee.findFirst({
      where: { id: input.id, firmId: ctx.firmId },
      select: {
        id: true,
        matricule: true,
        firstName: true,
        lastName: true,
        _count: { select: { contracts: true, documents: true } },
      },
    })
    if (!employee) throw new ActionError("Employé introuvable.")

    if (
      input.confirmMatricule.trim().toUpperCase() !==
      employee.matricule.toUpperCase()
    ) {
      throw new ActionError("Le matricule saisi ne correspond pas.", {
        confirmMatricule: ["Le matricule saisi ne correspond pas."],
      })
    }

    const pendingTransfer = await tx.employeeTransfer.findFirst({
      where: { employeeId: employee.id, status: { in: ["PENDING", "APPROVED"] } },
      select: { id: true },
    })
    if (pendingTransfer) {
      throw new ActionError(
        "Un transfert est en cours pour cet employé. Annulez-le d'abord."
      )
    }

    await audit({
      action: "DELETE",
      entity: "EMPLOYEE",
      entityId: employee.id,
      metadata: {
        matricule: employee.matricule,
        name: `${employee.firstName} ${employee.lastName}`,
        contracts: employee._count.contracts,
        documents: employee._count.documents,
      },
    })

    await tx.employee.delete({ where: { id: employee.id } })
  },
})

/* ==========================================================================
 * CSV import
 * ========================================================================== */

export type ImportRowOutcome = {
  line: number
  name: string
  status: "imported" | "skipped" | "failed"
  matricule?: string
  message?: string
}

export type ImportReport = {
  /** Data rows in the file, whether or not they were retained. */
  fileRows: number
  /** Rows actually processed — the selection, or every row without an error. */
  total: number
  /**
   * Rows the file contained and this import did not take: blocked by an error,
   * or simply not selected. Named by line so the report accounts for the whole
   * file rather than only the part that was easy.
   */
  excludedLines: number[]
  imported: number
  skipped: number
  failed: number
  unknownHeaders: string[]
  rows: ImportRowOutcome[]
}

/**
 * Bulk import.
 *
 * Processed **per row**: one unreadable line does not abort the batch, and the
 * report names every row and what became of it. The legacy endpoint had no
 * role check at all and reported failures as a bare count.
 */
export const importEmployees = firmAction({
  input: importEmployeesSchema,
  minimumRole: "MANAGER",
  module: "hr",
  revalidate: (input) => [
    `/${input.firmSlug}/hr/employees`,
    `/${input.firmSlug}/hr/contracts`,
  ],
  handler: async ({ input, ctx, tx, audit }): Promise<ImportReport> => {
    // Re-parsed here rather than trusting rows assembled in the browser: the
    // preview ran this same function over these same bytes, so what the person
    // approved and what gets written cannot drift apart.
    const parsed = parseEmployeeCsv(input.csv, input.dayFirst, {
      defaultContractType: input.defaultContractType || undefined,
    })

    if (parsed.rows.length === 0) {
      throw new ActionError("Le fichier ne contient aucune ligne exploitable.", {
        csv: ["Le fichier ne contient aucune ligne exploitable."],
      })
    }
    if (!parsed.mappedHeaders.firstName || !parsed.mappedHeaders.lastName) {
      throw new ActionError(
        "Colonnes Prénom et Nom introuvables dans l'en-tête.",
        { csv: ["Colonnes Prénom et Nom introuvables dans l'en-tête."] }
      )
    }

    // An empty selection means every row that has no error — decided here, not
    // taken from the client.
    const chosen =
      input.lines.length > 0 ? new Set(input.lines) : null
    const selected = parsed.rows.filter((row) =>
      chosen ? chosen.has(row.line) : row.status !== "error"
    )

    if (selected.length === 0) {
      throw new ActionError(
        "Aucune ligne à importer : toutes celles qui restent comportent une erreur."
      )
    }

    const defaultClientId = input.defaultClientId?.trim() || null
    if (defaultClientId) {
      const client = await tx.client.findFirst({
        where: { id: defaultClientId, firmId: ctx.firmId },
        select: { id: true },
      })
      if (!client) {
        throw new ActionError("Client introuvable dans cette entreprise.", {
          defaultClientId: ["Client introuvable dans cette entreprise."],
        })
      }
    }

    const [existing, clients, departments] = await Promise.all([
      tx.employee.findMany({
        where: { firmId: ctx.firmId },
        select: {
          id: true,
          matricule: true,
          firstName: true,
          lastName: true,
          cni: true,
          phone: true,
          email: true,
          dateOfBirth: true,
          hireDate: true,
        },
      }),
      tx.client.findMany({
        where: { firmId: ctx.firmId },
        select: { id: true, name: true },
      }),
      tx.department.findMany({
        where: { firmId: ctx.firmId },
        select: { id: true, name: true },
      }),
    ])

    const candidates: DuplicateCandidate[] = existing
    const clientByName = new Map(
      clients.map((client) => [client.name.trim().toLowerCase(), client.id])
    )
    const departmentByName = new Map(
      departments.map((department) => [
        department.name.trim().toLowerCase(),
        department.id,
      ])
    )

    const outcomes: ImportRowOutcome[] = []

    for (const row of selected) {
      const name = [row.values.firstName, row.values.lastName]
        .filter(Boolean)
        .join(" ")
        .trim()

      // A row selected in the preview can still be refused here: the person may
      // have ticked one with an error, and the preview is an aid, not the gate.
      if (row.status === "error") {
        outcomes.push({
          line: row.line,
          name: name || "—",
          status: "failed",
          message: row.issues
            .filter((issue) => issue.severity === "error")
            .map((issue) => `${issue.field} — ${issue.message}`)
            .join(" "),
        })
        continue
      }

      const duplicate = findDuplicate(row, candidates)
      if (duplicate && input.skipDuplicates) {
        outcomes.push({
          line: row.line,
          name,
          status: "skipped",
          matricule: duplicate.matricule,
          message: `Doublon probable de ${duplicate.matricule} (${duplicate.matched.join(", ")}).`,
        })
        continue
      }

      const salary = normaliseAmount(row.values.netSalary)
      const clientId =
        clientByName.get(row.values.clientName?.trim().toLowerCase() ?? "") ??
        defaultClientId
      const departmentId =
        departmentByName.get(
          row.values.departmentName?.trim().toLowerCase() ?? ""
        ) ?? null

      try {
        const created = await nextMatriculeWithRetry(
          tx,
          ctx.firmId,
          async (generated) =>
            tx.employee.create({
              data: {
                firmId: ctx.firmId,
                // An existing matricule in the file is preserved: the point of
                // an import is usually to bring history across.
                matricule: row.values.matricule?.toUpperCase() || generated,
                firstName: row.values.firstName!,
                lastName: row.values.lastName!,
                dateOfBirth: row.dates.dateOfBirth ?? null,
                placeOfBirth: row.values.placeOfBirth ?? null,
                gender:
                  (normaliseGender(row.values.gender) as
                    | "MALE"
                    | "FEMALE"
                    | "OTHER") || null,
                maritalStatus: row.values.maritalStatus ?? null,
                nationality: row.values.nationality ?? null,
                cni: row.values.cni ?? null,
                fatherName: row.values.fatherName ?? null,
                motherName: row.values.motherName ?? null,
                phone: row.values.phone ?? null,
                email: row.values.email?.toLowerCase() ?? null,
                address: row.values.address ?? null,
                hireDate: row.dates.hireDate!,
                jobTitle: row.values.jobTitle ?? null,
                category: row.values.category ?? null,
                departmentId,
                assignedClientId: clientId,
                status: "ACTIVE",
                netSalary: salary ? Number(salary) : null,
                contractEndDate: row.dates.contractEndDate ?? null,
              },
              select: {
                id: true,
                matricule: true,
                firstName: true,
                lastName: true,
                cni: true,
                phone: true,
                email: true,
                dateOfBirth: true,
                hireDate: true,
              },
            })
        )

        await tx.contract.create({
          data: {
            firmId: ctx.firmId,
            employeeId: created.id,
            clientId,
            type: row.contractType as "CDI" | "CDD" | "INTERIM" | "STAGE" | "PRESTATION",
            status: "ACTIVE",
            startDate: row.dates.hireDate!,
            endDate: row.dates.contractEndDate ?? null,
            position: row.values.jobTitle ?? null,
            salary: salary ? Number(salary) : null,
            isVise: false,
            isActive: true,
            notes: ONBOARDING_NOTE,
          },
        })

        // Later rows are compared against this one too, so a file that
        // contains the same person twice reports the second as a duplicate.
        candidates.push(created)

        outcomes.push({
          line: row.line,
          name,
          status: "imported",
          matricule: created.matricule,
          message: duplicate
            ? `Importé malgré un doublon probable de ${duplicate.matricule}.`
            : undefined,
        })
      } catch (error) {
        outcomes.push({
          line: row.line,
          name,
          status: "failed",
          message:
            error instanceof Error && "code" in error && error.code === "P2002"
              ? "Matricule déjà utilisé dans cette entreprise."
              : "Écriture refusée par la base.",
        })
      }
    }

    const selectedLines = new Set(selected.map((row) => row.line))

    const report: ImportReport = {
      fileRows: parsed.rows.length,
      total: selected.length,
      excludedLines: parsed.rows
        .filter((row) => !selectedLines.has(row.line))
        .map((row) => row.line),
      imported: outcomes.filter((row) => row.status === "imported").length,
      skipped: outcomes.filter((row) => row.status === "skipped").length,
      failed: outcomes.filter((row) => row.status === "failed").length,
      unknownHeaders: parsed.unknownHeaders,
      rows: outcomes,
    }

    await audit({
      action: "IMPORT",
      entity: "EMPLOYEE",
      entityId: ctx.firmId,
      metadata: {
        total: report.total,
        imported: report.imported,
        skipped: report.skipped,
        failed: report.failed,
      },
    })

    return report
  },
})
