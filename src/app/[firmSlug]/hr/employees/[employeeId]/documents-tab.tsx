"use client"

import * as React from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Cancel01Icon,
  Delete02Icon,
  Doc01Icon,
  Download04Icon,
  Edit02Icon,
  File01Icon,
  Jpg01Icon,
  LinkSquare02Icon,
  MoreHorizontalIcon,
  Pdf01Icon,
  Png01Icon,
  Search01Icon,
  ShieldCheckIcon,
  ViewIcon,
} from "@hugeicons/core-free-icons"

import { EditDocumentDialog } from "@/app/[firmSlug]/hr/employees/[employeeId]/record-actions"
import { DOCUMENT_TYPE_LABELS, DocumentPreviewDialog } from "@/components/document-preview"
import { documentKind } from "@/lib/document-kind"
import { FacetFilter, type FacetOption } from "@/components/filters/facet-filter"
import { DangerButton, FormMessage } from "@/components/forms/form-field"
import { useAction } from "@/components/forms/use-action"
import { StatusPill, type PillTone } from "@/components/primitives"
import { BulkActionBar } from "@/components/bulk-action-bar"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { formatDate, formatNumber } from "@/lib/format"
import { byId, useUndoVisible } from "@/lib/undo"
import { cn } from "@/lib/utils"
import {
  deleteDocument,
  deleteDocuments,
  verifyDocument,
  verifyDocuments,
} from "@/server/actions/documents"

/** How a document is named to the undo queue — the same in Décisions. */
const documentKey = (id: string) => `document:${id}`

export type EmployeeDocument = {
  id: string
  documentType: string
  fileName: string
  fileSize: number | null
  mimeType: string | null
  expiryDate: Date | null
  isVerified: boolean
  description: string | null
  /** Changes when the file is replaced; versions the preview URLs. */
  updatedAt: Date
}

type Status = "verified" | "pending" | "expiring" | "expired"

const STATUS: Record<Status, { label: string; tone: PillTone }> = {
  expired: { label: "Expiré", tone: "alert" },
  expiring: { label: "Expire bientôt", tone: "signal" },
  pending: { label: "Non vérifié", tone: "muted" },
  verified: { label: "Vérifié", tone: "ok" },
}

const SOON_MS = 60 * 86_400_000

/** Expiry outranks verification: a verified but expired ID is still unusable. */
function statusOf(document: EmployeeDocument, now: number): Status {
  const expiry = document.expiryDate?.getTime()
  if (expiry !== undefined && expiry < now) return "expired"
  if (expiry !== undefined && expiry - now < SOON_MS) return "expiring"
  return document.isVerified ? "verified" : "pending"
}

function extensionOf(document: EmployeeDocument) {
  const mime = document.mimeType?.toLowerCase() ?? ""
  if (mime === "application/pdf") return "pdf"
  if (mime === "image/png") return "png"
  if (mime === "image/jpeg") return "jpg"
  const ext = document.fileName.toLowerCase().split(".").pop() ?? ""
  return ext === "jpeg" ? "jpg" : ext
}

const FILE_ICON: Record<string, typeof File01Icon> = {
  pdf: Pdf01Icon,
  png: Png01Icon,
  jpg: Jpg01Icon,
  doc: Doc01Icon,
  docx: Doc01Icon,
}

function titleOf(document: EmployeeDocument) {
  return (
    document.description ||
    DOCUMENT_TYPE_LABELS[document.documentType] ||
    document.documentType
  )
}

/* -------------------------------------------------------------------------- */

export function DocumentsTab({
  documents: stored,
  firmSlug,
  canWrite,
}: {
  documents: EmployeeDocument[]
  firmSlug: string
  canWrite: boolean
}) {
  // A delete leaves the screen as soon as it is confirmed; the write itself
  // waits behind the toast's "Annuler".
  const documents = useUndoVisible(stored, "document", byId)

  const [query, setQuery] = React.useState("")
  const [types, setTypes] = React.useState<string[]>([])
  const [statuses, setStatuses] = React.useState<string[]>([])
  // Fixed for the render so every card and every count agree on "now".
  const [now] = React.useState(() => Date.now())
  const [selected, setSelected] = React.useState<Set<string>>(() => new Set())
  const [confirmingBulk, setConfirmingBulk] = React.useState(false)

  // `?piece=<id>` opens that piece's edit dialog: it is where "Remplacer la
  // pièce" in Décisions lands. Read during render, cleared from the URL when
  // the dialog closes, like `?edit=1` on the record header.
  const searchParams = useSearchParams()
  const pathname = usePathname()
  const router = useRouter()
  const requestedPiece = canWrite ? searchParams.get("piece") : null

  function clearRequestedPiece() {
    const next = new URLSearchParams(searchParams.toString())
    next.delete("piece")
    router.replace(`${pathname}${next.size ? `?${next}` : ""}`, { scroll: false })
  }

  // A deleted document must leave the selection, or the count would lie.
  const liveIds = React.useMemo(() => new Set(documents.map((d) => d.id)), [documents])
  const selectedIds = [...selected].filter((id) => liveIds.has(id))

  function toggle(id: string, on: boolean) {
    setSelected((current) => {
      const next = new Set(current)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  }

  const plural = (n: number) => (n > 1 ? "s" : "")
  // What was asked for decides the toast; the result only carries the count.
  const verifyingTo = React.useRef(true)
  const bulkVerify = useAction(verifyDocuments, {
    success: (data) =>
      verifyingTo.current
        ? `${formatNumber(data.count)} pièce${plural(data.count)} vérifiée${plural(data.count)}.`
        : `Vérification retirée sur ${formatNumber(data.count)} pièce${plural(data.count)}.`,
    onSuccess: () => setSelected(new Set()),
  })
  const bulkDelete = useAction(deleteDocuments, {
    success: `${formatNumber(selectedIds.length)} pièce${plural(selectedIds.length)} supprimée${plural(selectedIds.length)}.`,
    undo: { keys: selectedIds.map(documentKey), hide: true, undone: "Suppression annulée." },
    onSuccess: () => {
      setSelected(new Set())
      setConfirmingBulk(false)
    },
  })
  const bulkPending = bulkVerify.pending || bulkDelete.pending

  const rows = React.useMemo(
    () => documents.map((document) => ({ document, status: statusOf(document, now) })),
    [documents, now]
  )

  const needle = query.trim().toLocaleLowerCase("fr")
  const matchesQuery = (document: EmployeeDocument) =>
    !needle ||
    [document.fileName, document.description, DOCUMENT_TYPE_LABELS[document.documentType]]
      .filter(Boolean)
      .some((value) => value!.toLocaleLowerCase("fr").includes(needle))

  // Each facet counts with the other filters applied but not its own.
  const typeOptions: FacetOption[] = React.useMemo(() => {
    const counts = new Map<string, number>()
    for (const { document, status } of rows) {
      if (!matchesQuery(document)) continue
      if (statuses.length && !statuses.includes(status)) continue
      counts.set(document.documentType, (counts.get(document.documentType) ?? 0) + 1)
    }
    const present = new Set(documents.map((document) => document.documentType))
    return [...present].map((value) => ({
      value,
      label: DOCUMENT_TYPE_LABELS[value] ?? value,
      count: counts.get(value) ?? 0,
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, needle, statuses, documents])

  const statusOptions: FacetOption[] = React.useMemo(() => {
    const counts = new Map<string, number>()
    for (const { document, status } of rows) {
      if (!matchesQuery(document)) continue
      if (types.length && !types.includes(document.documentType)) continue
      counts.set(status, (counts.get(status) ?? 0) + 1)
    }
    return (Object.keys(STATUS) as Status[]).map((value) => ({
      value,
      label: STATUS[value].label,
      count: counts.get(value) ?? 0,
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, needle, types])

  const visible = rows.filter(
    ({ document, status }) =>
      matchesQuery(document) &&
      (!types.length || types.includes(document.documentType)) &&
      (!statuses.length || statuses.includes(status))
  )

  const filtering = Boolean(needle || types.length || statuses.length)

  const visibleIds = visible.map(({ document }) => document.id)
  const visibleChosen = visibleIds.filter((id) => selected.has(id)).length
  const allVisibleSelected = visibleIds.length > 0 && visibleChosen === visibleIds.length
  const someVisibleSelected = visibleChosen > 0 && !allVisibleSelected
  const allSelectedVerified =
    selectedIds.length > 0 &&
    selectedIds.every((id) => documents.find((d) => d.id === id)?.isVerified)

  function selectVisible(on: boolean) {
    setSelected((current) => {
      const next = new Set(current)
      for (const id of visibleIds) {
        if (on) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }

  function reset() {
    setQuery("")
    setTypes([])
    setStatuses([])
  }

  if (documents.length === 0) {
    return (
      <p className="py-6 text-center text-[13px] text-ink-3">
        Aucune pièce déposée pour cet employé.
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex h-[29px] w-full items-center gap-2 rounded-[7px] border border-line px-2.5 sm:w-[240px]">
          <HugeiconsIcon icon={Search01Icon} size={13} className="shrink-0 text-ink-3" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Nom, type, fichier…"
            aria-label="Rechercher une pièce"
            className="w-full border-none bg-transparent text-[12.5px] outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Effacer la recherche"
              className="text-ink-3 hover:text-ink"
            >
              <HugeiconsIcon icon={Cancel01Icon} size={12} />
            </button>
          ) : null}
        </div>

        <FacetFilter label="Type" options={typeOptions} selected={types} onChange={setTypes} />
        <FacetFilter
          label="Statut"
          options={statusOptions}
          selected={statuses}
          onChange={setStatuses}
        />

        {canWrite && visible.length > 0 ? (
          <label className="order-last ml-auto flex h-[29px] cursor-pointer items-center gap-2 rounded-[7px] px-2 text-[12.5px] text-ink-2 transition-colors hover:bg-sub">
            <Checkbox
              checked={allVisibleSelected}
              indeterminate={someVisibleSelected}
              onCheckedChange={() => selectVisible(!allVisibleSelected)}
            />
            Tout sélectionner
          </label>
        ) : null}

        {filtering ? (
          <>
            <button
              type="button"
              onClick={reset}
              className="h-[29px] rounded-[7px] px-2 text-[12.5px] text-ink-3 transition-colors hover:bg-sub hover:text-ink"
            >
              Réinitialiser
            </button>
            <span className="text-xs text-ink-3">
              <span className="num">{formatNumber(visible.length)}</span> sur{" "}
              <span className="num">{formatNumber(documents.length)}</span>
            </span>
          </>
        ) : null}
      </div>

      {visible.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-8 text-center">
          <p className="text-[13px] text-ink-3">Aucune pièce ne correspond.</p>
          <button
            type="button"
            onClick={reset}
            className="text-[12.5px] font-medium hover:text-brand"
          >
            Réinitialiser les filtres
          </button>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {visible.map(({ document, status }) => (
            <DocumentTile
              key={document.id}
              document={document}
              status={status}
              firmSlug={firmSlug}
              canWrite={canWrite}
              selected={selected.has(document.id)}
              selecting={selectedIds.length > 0}
              onSelectedChange={(on) => toggle(document.id, on)}
              editRequested={requestedPiece === document.id}
              onEditRequestHandled={clearRequestedPiece}
            />
          ))}
        </div>
      )}

      {canWrite ? (
        <BulkActionBar
          selectedCount={selectedIds.length}
          totalMatching={visible.length}
          selectAllMatching={allVisibleSelected}
          onSelectAllMatching={() => selectVisible(true)}
          onClear={() => setSelected(new Set())}
          noun={{ one: "pièce", many: "pièces", feminine: true }}
          actions={[
            {
              id: "verify",
              label: allSelectedVerified ? "Retirer la vérification" : "Valider",
              icon: ShieldCheckIcon,
              primary: !allSelectedVerified,
              pending: bulkVerify.pending,
              disabled: bulkPending,
              onRun: () => {
                verifyingTo.current = !allSelectedVerified
                bulkVerify.run({
                  firmSlug,
                  ids: selectedIds,
                  isVerified: !allSelectedVerified,
                })
              },
            },
            {
              id: "delete",
              label: "Supprimer",
              icon: Delete02Icon,
              danger: true,
              disabled: bulkPending,
              onRun: () => setConfirmingBulk(true),
            },
          ]}
        />
      ) : null}

      {confirmingBulk ? (
        <Dialog open onOpenChange={(next) => !next && setConfirmingBulk(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>
                Supprimer {formatNumber(selectedIds.length)} pièce
                {plural(selectedIds.length)}
              </DialogTitle>
              <DialogDescription>Suppression définitive, fichiers compris.</DialogDescription>
            </DialogHeader>
            {bulkDelete.error ? <FormMessage>{bulkDelete.error}</FormMessage> : null}
            <DialogFooter>
              <button
                type="button"
                onClick={() => setConfirmingBulk(false)}
                className="h-9 rounded-[7px] border border-line bg-surface px-3 text-[13px] hover:bg-sub"
              >
                Annuler
              </button>
              <DangerButton
                pending={bulkDelete.pending}
                onClick={() => bulkDelete.run({ firmSlug, ids: selectedIds })}
              >
                Supprimer
              </DangerButton>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  )
}

/* -------------------------------------------------------------------------- */

/**
 * The tile's picture: a small server-made WebP (see the thumbnail route), or
 * the file-type placeholder when there is none to make. A text-only PDF
 * answers 404 and keeps the placeholder.
 */
function DocumentThumbnail({
  src,
  drawable,
  icon,
}: {
  src: string
  drawable: boolean
  icon: typeof File01Icon
}) {
  const [state, setState] = React.useState<"loading" | "ready" | "failed">("loading")

  // An image that settled before hydration fired its load or error event with
  // no handler attached yet; read the outcome off the element instead.
  const settleEarly = React.useCallback((node: HTMLImageElement | null) => {
    if (node?.complete) setState(node.naturalWidth > 0 ? "ready" : "failed")
  }, [])

  if (!drawable || state === "failed") {
    return (
      <span className="flex size-full flex-col items-center justify-center gap-2 text-ink-3">
        <HugeiconsIcon icon={icon} size={34} strokeWidth={1.3} />
        <span className="text-xs">Aucun aperçu disponible</span>
      </span>
    )
  }

  return (
    <>
      {state === "loading" ? (
        <span aria-hidden className="absolute inset-0 animate-pulse bg-line/40" />
      ) : null}
      {/* eslint-disable-next-line @next/next/no-img-element -- a small WebP from our own authenticated route; next/image would cache what must not be */}
      <img
        ref={settleEarly}
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        // Below everything the page needs to be usable.
        fetchPriority="low"
        onLoad={() => setState("ready")}
        onError={() => setState("failed")}
        className={cn(
          "relative size-full object-cover object-top transition-opacity duration-300",
          state === "ready" ? "opacity-100" : "opacity-0"
        )}
      />
    </>
  )
}

function DocumentTile({
  document,
  status,
  firmSlug,
  canWrite,
  selected,
  selecting,
  onSelectedChange,
  editRequested,
  onEditRequestHandled,
}: {
  document: EmployeeDocument
  status: Status
  firmSlug: string
  canWrite: boolean
  selected: boolean
  /** Once anything is selected, every checkbox stays visible. */
  selecting: boolean
  onSelectedChange: (selected: boolean) => void
  /** `?piece=<id>` in the URL, sent by "Remplacer la pièce" in Décisions. */
  editRequested: boolean
  onEditRequestHandled: () => void
}) {
  const [previewing, setPreviewing] = React.useState(false)
  const [confirming, setConfirming] = React.useState(false)
  const [editing, setEditing] = React.useState(false)

  const href = `/${firmSlug}/api/files/${document.id}`
  const title = titleOf(document)
  const extension = extensionOf(document)
  const fileIcon = FILE_ICON[extension] ?? File01Icon
  const pill = STATUS[status]
  const editOpen = canWrite && (editing || editRequested)

  function closeEdit() {
    setEditing(false)
    if (editRequested) onEditRequestHandled()
  }

  const verify = useAction(verifyDocument, {
    success: () =>
      document.isVerified ? "Vérification retirée." : `${title} est marquée vérifiée.`,
  })
  const remove = useAction(deleteDocument, {
    success: `${title} a été supprimée.`,
    undo: { keys: [documentKey(document.id)], hide: true, undone: "Suppression annulée." },
    onSuccess: () => setConfirming(false),
  })
  const pending = verify.pending || remove.pending

  return (
    <article
      className={cn(
        "group relative flex flex-col rounded-xl border bg-surface p-1.5 transition-colors",
        selected ? "border-brand/70" : "border-line hover:border-line-2"
      )}
    >
      <button
        type="button"
        onClick={() => setPreviewing(true)}
        aria-haspopup="dialog"
        aria-label={`Aperçu de ${title}`}
        className="relative aspect-[16/10] overflow-hidden rounded-lg bg-sunken text-left"
      >
        <DocumentThumbnail
          // A replaced file is a new picture: start over rather than keep the
          // old one's loaded (or failed) state.
          key={document.updatedAt.getTime()}
          src={`${href}/thumbnail?v=${document.updatedAt.getTime()}`}
          drawable={documentKind(document) !== "other"}
          icon={fileIcon}
        />

        <StatusPill tone={pill.tone} className="absolute bottom-2 left-2 shadow-sm">
          {status === "expired" || status === "expiring"
            ? `${pill.label === "Expiré" ? "Expiré le" : "Expire le"} ${formatDate(document.expiryDate!)}`
            : pill.label}
        </StatusPill>
      </button>

      {canWrite ? (
        <span
          className={cn(
            "absolute top-3.5 left-3.5 grid size-7 place-items-center rounded-md bg-surface shadow-sm ring-1 ring-line transition-opacity",
            selected || selecting
              ? "opacity-100"
              : "opacity-0 group-hover:opacity-100 has-focus-visible:opacity-100"
          )}
        >
          <Checkbox
            checked={selected}
            onCheckedChange={(on) => onSelectedChange(Boolean(on))}
            aria-label={`Sélectionner ${title}`}
          />
        </span>
      ) : null}

      {canWrite ? (
        <button
          type="button"
          disabled={pending}
          onClick={() => setConfirming(true)}
          aria-label={`Supprimer ${title}`}
          className="absolute top-3.5 right-3.5 grid size-8 place-items-center rounded-full bg-surface text-ink-2 opacity-0 shadow-sm ring-1 ring-line transition-[opacity,color] group-hover:opacity-100 hover:text-alert focus-visible:opacity-100 disabled:opacity-40"
        >
          <HugeiconsIcon icon={Delete02Icon} size={15} strokeWidth={1.8} />
        </button>
      ) : null}

      <div className="flex items-center gap-2.5 px-1.5 pt-2.5 pb-1">
        <HugeiconsIcon
          icon={fileIcon}
          size={26}
          strokeWidth={1.4}
          className="shrink-0 text-ink-3"
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium" title={title}>
            {title}
          </p>
          <p className="mono truncate text-[11.5px] text-ink-3" title={document.fileName}>
            {document.fileName}
          </p>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`Actions pour ${title}`}
            className="grid size-8 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-sunken hover:text-ink data-popup-open:bg-sunken"
          >
            <HugeiconsIcon icon={MoreHorizontalIcon} size={16} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem onClick={() => setPreviewing(true)}>
              <HugeiconsIcon icon={ViewIcon} />
              Aperçu
            </DropdownMenuItem>
            <DropdownMenuItem render={<a href={href} target="_blank" rel="noreferrer" />}>
              <HugeiconsIcon icon={LinkSquare02Icon} />
              Ouvrir dans un onglet
            </DropdownMenuItem>
            <DropdownMenuItem
              render={<a href={`${href}?download=1`} download={document.fileName} />}
            >
              <HugeiconsIcon icon={Download04Icon} />
              Télécharger
            </DropdownMenuItem>
            {canWrite ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={pending} onClick={() => setEditing(true)}>
                  <HugeiconsIcon icon={Edit02Icon} />
                  Modifier
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={pending}
                  onClick={() =>
                    verify.run({ firmSlug, id: document.id, isVerified: !document.isVerified })
                  }
                >
                  <HugeiconsIcon icon={ShieldCheckIcon} />
                  {document.isVerified ? "Retirer la vérification" : "Marquer vérifiée"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  disabled={pending}
                  onClick={() => setConfirming(true)}
                >
                  <HugeiconsIcon icon={Delete02Icon} />
                  Supprimer
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {verify.error ? (
        <p role="alert" className="px-1.5 pb-1 text-[11px] text-alert">
          {verify.error}
        </p>
      ) : null}

      <DocumentPreviewDialog
        document={previewing ? document : null}
        firmSlug={firmSlug}
        onClose={() => setPreviewing(false)}
      />

      {editOpen ? (
        <EditDocumentDialog firmSlug={firmSlug} document={document} onClose={closeEdit} />
      ) : null}

      {confirming ? (
        <Dialog open onOpenChange={(next) => !next && setConfirming(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Supprimer la pièce</DialogTitle>
              <DialogDescription>
                {document.fileName} sera supprimé définitivement.
              </DialogDescription>
            </DialogHeader>
            {remove.error ? <FormMessage>{remove.error}</FormMessage> : null}
            <DialogFooter>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="h-9 rounded-[7px] border border-line bg-surface px-3 text-[13px] hover:bg-sub"
              >
                Annuler
              </button>
              <DangerButton
                pending={remove.pending}
                onClick={() => remove.run({ firmSlug, id: document.id })}
              >
                Supprimer
              </DangerButton>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </article>
  )
}
