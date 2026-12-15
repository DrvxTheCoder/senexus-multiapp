"use client"

import * as React from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowDataTransferHorizontalIcon,
  Edit02Icon,
  Upload04Icon,
} from "@hugeicons/core-free-icons"

import {
  EmployeeDialog,
  type EmployeeDefaults,
  type EmployeeOption,
} from "@/app/[firmSlug]/hr/employees/employee-dialogs"
import {
  TransferDialog,
  type TransferClient,
  type TransferFirm,
} from "@/app/[firmSlug]/hr/transfers/transfer-dialogs"
import {
  DateControl,
  FileControl,
  SelectControl,
  TextControl,
} from "@/components/forms/controls"
import { FormMessage, SubmitButton } from "@/components/forms/form-field"
import { useActionForm } from "@/components/forms/use-action-form"
import { DOCUMENT_TYPE_LABELS } from "@/components/document-preview"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { DOCUMENT_TYPES, uploadDocumentSchema } from "@/lib/forms/hr-schemas"
import {
  uploadEmployeeDocument,
} from "@/server/actions/documents"

/**
 * The record's own controls.
 *
 * The page stays a server component; only these are client-side. The edit
 * dialog opens from the header **or** from `?edit=1`, which is what the row
 * action on the list navigates to — the list carries too few fields to open the
 * wizard safely, so it sends you here where the whole record is loaded.
 */

const DOCUMENT_TYPE_OPTIONS = DOCUMENT_TYPES.map((type) => ({
  value: type,
  label: DOCUMENT_TYPE_LABELS[type] ?? type,
}))

export function RecordHeaderActions({
  firmSlug,
  employee,
  clients,
  departments,
  transferTargets,
  transferClients,
  canWrite,
}: {
  firmSlug: string
  employee: EmployeeDefaults & { name: string }
  clients: EmployeeOption[]
  departments: EmployeeOption[]
  transferTargets: TransferFirm[]
  transferClients: TransferClient[]
  canWrite: boolean
}) {
  const searchParams = useSearchParams()
  const router = useRouter()
  const wantsEdit = searchParams.get("edit") === "1"

  const [dialog, setDialog] = React.useState<"edit" | "transfer" | null>(null)

  // `?edit=1` is a request from the list, not a piece of local state: it is
  // read during render and cleared from the URL when the dialog closes.
  const open = dialog ?? (wantsEdit ? "edit" : null)

  function close() {
    setDialog(null)
    if (wantsEdit) {
      const next = new URLSearchParams(searchParams.toString())
      next.delete("edit")
      router.replace(
        `/${firmSlug}/hr/employees/${employee.id}${next.size ? `?${next}` : ""}`
      )
    }
  }

  if (!canWrite) return null

  return (
    <div className="ml-auto flex shrink-0 items-center gap-1.5">
      {transferTargets.length > 0 ? (
        <button
          type="button"
          onClick={() => setDialog("transfer")}
          className="inline-flex h-[30px] items-center gap-1.5 rounded-[7px] border border-line bg-surface px-2.5 text-[12.5px] hover:bg-sub"
        >
          <HugeiconsIcon icon={ArrowDataTransferHorizontalIcon} size={13} />
          Transférer
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => setDialog("edit")}
        className="inline-flex h-[30px] items-center gap-1.5 rounded-[7px] bg-ink px-2.5 text-[12.5px] font-medium text-paper hover:opacity-90"
      >
        <HugeiconsIcon icon={Edit02Icon} size={13} />
        Modifier
      </button>

      {open === "edit" ? (
        <EmployeeDialog
          firmSlug={firmSlug}
          employee={employee}
          clients={clients}
          departments={departments}
          onClose={close}
        />
      ) : null}

      {open === "transfer" ? (
        <TransferDialog
          firmSlug={firmSlug}
          employee={{
            id: employee.id,
            name: employee.name,
            matricule: employee.matricule,
          }}
          firms={transferTargets}
          clients={transferClients}
          onClose={close}
        />
      ) : null}
    </div>
  )
}

/* ==========================================================================
 * Documents
 * ========================================================================== */

export function UploadDocumentButton({
  firmSlug,
  employeeId,
}: {
  firmSlug: string
  employeeId: string
}) {
  const [open, setOpen] = React.useState(false)
  const router = useRouter()

  const form = useForm({
    resolver: zodResolver(uploadDocumentSchema) as never,
    defaultValues: {
      firmSlug,
      employeeId,
      documentType: "CONTRACT",
      description: "",
      expiryDate: "",
    } as never,
  })

  const { submit, pending, message, tone } = useActionForm(
    form,
    uploadEmployeeDocument as never,
    {
      // The one place in the record where the user genuinely waits on bytes.
      loading: "Envoi de la pièce…",
      success: "Pièce déposée.",
      onSuccess: () => {
        setOpen(false)
        form.reset()
        router.refresh()
      },
    }
  )

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-[30px] items-center gap-1.5 rounded-[7px] bg-ink px-2.5 text-[12.5px] font-medium text-paper hover:opacity-90"
      >
        <HugeiconsIcon icon={Upload04Icon} size={13} />
        Déposer une pièce
      </button>

      {open ? (
        <Dialog open onOpenChange={(next) => !next && setOpen(false)}>
          <DialogContent className="w-[min(560px,calc(100%-2rem))] max-w-none sm:max-w-none">
            <DialogHeader>
              <DialogTitle>Déposer une pièce</DialogTitle>
              <DialogDescription>
                PDF, JPEG ou PNG · 2 Mo max.
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={submit} className="space-y-3">
              <FileControl
                form={form}
                name={"file" as never}
                label="Fichier"
                required
                accept="application/pdf,image/jpeg,image/png"
              />
              <SelectControl
                form={form}
                name={"documentType" as never}
                label="Type"
                required
                options={DOCUMENT_TYPE_OPTIONS}
              />
              <TextControl
                form={form}
                name={"description" as never}
                label="Description"
              />
              <DateControl
                form={form}
                name={"expiryDate" as never}
                label="Date d'expiration"
                hint="Une pièce expirée remonte dans les Décisions."
              />

              <FormMessage tone={tone}>{message}</FormMessage>

              <DialogFooter>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="h-9 rounded-[7px] border border-line bg-surface px-3 text-[13px] hover:bg-sub"
                >
                  Annuler
                </button>
                <SubmitButton pending={pending} pendingLabel="Envoi…">
                  Déposer
                </SubmitButton>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  )
}
