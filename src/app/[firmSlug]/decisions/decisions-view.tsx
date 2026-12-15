"use client"

import * as React from "react"
import Link from "next/link"
import type { ColumnDef, SortingState } from "@tanstack/react-table"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  ArrowUpRight01Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Delete02Icon,
  Files02Icon,
  Agreement03Icon,
  Audit01Icon,
  IdIcon,
  Search01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons"

import { BulkActionBar, type BulkAction } from "@/components/bulk-action-bar"
import { DataTable } from "@/components/data-table"
import { DangerButton, FormMessage } from "@/components/forms/form-field"
import { useAction } from "@/components/forms/use-action"
import { CEILING_DAYS, InterimMeter } from "@/components/interim-meter"
import { Pager, RowCheckbox } from "@/components/list-controls"
import { Panel } from "@/components/panel"
import {
  Avatar,
  EmptyState,
  SegmentedControl,
  StatusPill,
  TwoFacts,
} from "@/components/primitives"
import { ResourceDrawer } from "@/components/resource-drawer"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  DECISION_GROUPS,
  SNOOZE_DAYS,
  type DecisionGroup,
} from "@/lib/forms/decision-schemas"
import { formatDate, formatDays, formatNumber, initials } from "@/lib/format"
import { notify } from "@/lib/toast"
import { UNDO_WINDOW_MS, useUndoState } from "@/lib/undo"
import { cn } from "@/lib/utils"
import { restoreDecisions, settleDecisions } from "@/server/actions/decisions"
import { stampVisa } from "@/server/actions/contract-crud"
import { deleteDocument, verifyDocument } from "@/server/actions/documents"
import type { Decision } from "@/server/queries/decisions"

const PAGE_SIZE = 20

type Tone = Decision["tone"]
type ToneFilter = "all" | Tone

const GROUP_LOOK: Record<
  DecisionGroup,
  { label: string; title: string; description: string; icon: IconSvgElement }
> = {
  plafond: {
    label: "Plafond légal",
    title: "Plafond légal 730 j",
    description: "Intérimaires au-delà de la zone d'alerte des 730 jours cumulés.",
    icon: Audit01Icon,
  },
  contrat: {
    label: "Contrats",
    title: "Contrats",
    description: "Échéances proches et visas de l'inspection du travail en attente.",
    icon: Agreement03Icon,
  },
  dossier: {
    label: "Dossiers",
    title: "Dossiers incomplets",
    description: "Informations obligatoires manquantes sur la fiche employé.",
    icon: IdIcon,
  },
  document: {
    label: "Documents",
    title: "Documents",
    description: "Pièces expirées ou en attente de vérification.",
    icon: Files02Icon,
  },
}

const TONE_LABEL: Record<Tone, string> = {
  alert: "Urgent",
  signal: "À surveiller",
  muted: "Normal",
}
const TONE_PILL: Record<Tone, "alert" | "signal" | "muted"> = {
  alert: "alert",
  signal: "signal",
  muted: "muted",
}
const TONE_RANK: Record<Tone, number> = { alert: 0, signal: 1, muted: 2 }

/** The one thing each row offers. `drawer` opens the detail instead. */
type RowAction =
  | { kind: "link"; label: string; href: string }
  | { kind: "visa"; label: string }
  | { kind: "drawer"; label: string }

function actionFor(decision: Decision, canAct: boolean): RowAction {
  // Every decision links into the employee record; the tab is ours to pick.
  const record = decision.href.split("?")[0]
  switch (decision.facts.kind) {
    case "ceiling-breach":
      return { kind: "link", label: "Requalifier en CDI", href: `${record}?tab=contrats` }
    case "ceiling-warning":
      return { kind: "drawer", label: "Voir le détail" }
    case "contract-expiring":
      return { kind: "link", label: "Renouveler", href: `${record}?tab=contrats` }
    case "contract-unvised":
      return canAct
        ? { kind: "visa", label: "Marquer visé" }
        : { kind: "drawer", label: "Voir le détail" }
    case "employee-incomplete":
      return { kind: "link", label: "Compléter la fiche", href: record }
    case "document-expired":
      // `piece` opens that piece's edit dialog on arrival, file field and all.
      return {
        kind: "link",
        label: "Remplacer la pièce",
        href: `${record}?tab=documents&piece=${encodeURIComponent(decision.facts.documentId)}`,
      }
    case "document-unverified":
      return { kind: "drawer", label: canAct ? "Vérifier" : "Voir le détail" }
  }
}

/** The piece an item is about, when it is about one. */
function documentOf(decision: Decision): string | null {
  return decision.facts.kind === "document-expired" ||
    decision.facts.kind === "document-unverified"
    ? decision.facts.documentId
    : null
}

/**
 * The Décisions queue, one category at a time.
 *
 * Everything is already in hand — the resolver returns the whole queue — so
 * filtering, sorting and paging happen here, over a list a few hundred rows
 * long at most. The category is mirrored in `?categorie=` so a tab can be
 * linked to; the rest is the view's own business.
 *
 * Handling an item hides it at once and offers "Annuler" in the toast rather
 * than asking for confirmation first: when triaging dozens of rows, undo is
 * cheaper than a dialog.
 */
export function DecisionsView({
  firmSlug,
  decisions,
  initialGroup,
  groups,
  canAct,
}: {
  firmSlug: string
  decisions: Decision[]
  initialGroup: DecisionGroup | null
  groups: Record<DecisionGroup, boolean>
  canAct: boolean
}) {
  const enabledGroups = DECISION_GROUPS.filter((group) => groups[group])

  /* ---- Optimistic removal ---------------------------------------------- */

  // Keys settled in this session. The refresh that follows the write drops
  // them from `decisions` too; until then, and if it is slow, this hides them.
  const [hidden, setHidden] = React.useState<Set<string>>(() => new Set())
  // A piece being deleted takes every item about it along — the expiry and
  // the missing check alike — and brings them back if the delete is undone.
  const { hidden: deleted } = useUndoState()
  const live = React.useMemo(
    () =>
      decisions.filter((decision) => {
        if (hidden.has(decision.key)) return false
        const documentId = documentOf(decision)
        return !documentId || !deleted.has(`document:${documentId}`)
      }),
    [decisions, hidden, deleted]
  )

  const byGroup = React.useMemo(() => {
    const map = Object.fromEntries(
      DECISION_GROUPS.map((group) => [group, [] as Decision[]])
    ) as Record<DecisionGroup, Decision[]>
    for (const decision of live) map[decision.group].push(decision)
    return map
  }, [live])

  /* ---- View state ------------------------------------------------------- */

  const [group, setGroup] = React.useState<DecisionGroup>(() => {
    if (initialGroup && groups[initialGroup]) return initialGroup
    return enabledGroups.find((g) => byGroup[g].length > 0) ?? enabledGroups[0] ?? "plafond"
  })
  const [query, setQuery] = React.useState("")
  const [tone, setTone] = React.useState<ToneFilter>("all")
  const [sorting, setSorting] = React.useState<SortingState>([])
  const [page, setPage] = React.useState(1)
  const [selected, setSelected] = React.useState<Set<string>>(() => new Set())
  const [openKey, setOpenKey] = React.useState<string | null>(null)

  function selectGroup(next: DecisionGroup) {
    setGroup(next)
    setQuery("")
    setTone("all")
    setSorting([])
    setPage(1)
    setSelected(new Set())
    const url = new URL(window.location.href)
    url.searchParams.set("categorie", next)
    window.history.replaceState(null, "", url)
  }

  const all = byGroup[group]
  const tones = (["alert", "signal", "muted"] as const).filter((t) =>
    all.some((decision) => decision.tone === t)
  )
  // A category where every row has the same priority says nothing with it.
  const showTone = tones.length > 1
  const activeTone: ToneFilter = showTone ? tone : "all"

  const rows = React.useMemo(() => {
    const needle = query.trim().toLowerCase()
    const filtered = all.filter(
      (decision) =>
        (activeTone === "all" || decision.tone === activeTone) &&
        (!needle ||
          `${decision.employee.name} ${decision.employee.matricule}`
            .toLowerCase()
            .includes(needle))
    )
    const sort = sorting[0]
    return [...filtered].sort((a, b) => {
      if (sort?.id === "employee") {
        const order = a.employee.name.localeCompare(b.employee.name, "fr")
        return sort.desc ? -order : order
      }
      if (sort?.id === "metric") {
        const order = a.magnitude - b.magnitude
        return sort.desc ? -order : order
      }
      return (
        TONE_RANK[a.tone] - TONE_RANK[b.tone] ||
        b.magnitude - a.magnitude ||
        a.employee.name.localeCompare(b.employee.name, "fr")
      )
    })
  }, [all, activeTone, query, sorting])

  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const pageRows = rows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  const open = openKey ? live.find((decision) => decision.key === openKey) ?? null : null

  /* ---- Writes ----------------------------------------------------------- */

  const restore = useAction(restoreDecisions, {
    success: (data) =>
      data.count > 1 ? `${formatNumber(data.count)} éléments remis dans la file.` : "Élément remis dans la file.",
  })

  // A refused write puts back everything hidden optimistically. Writes that
  // succeeded are gone from `decisions` by then, so nothing wrong reappears.
  const revert = () => setHidden(new Set())

  const settle = useAction(settleDecisions, {
    success: false,
    onSuccess: (data) => {
      const keys = data.keys
      const message = data.snoozeDays
        ? `${keys.length > 1 ? `${formatNumber(keys.length)} éléments reportés` : "Reporté"} de ${data.snoozeDays} jours.`
        : keys.length > 1
          ? `${formatNumber(keys.length)} éléments marqués comme traités.`
          : "Marqué comme traité."
      notify.success(message, {
        duration: UNDO_WINDOW_MS,
        action: {
          label: "Annuler",
          onClick: () => {
            unhide(keys)
            restore.run({ firmSlug, keys })
          },
        },
      })
    },
    onError: revert,
  })

  const visa = useAction(stampVisa, {
    onError: revert,
    success: (data) =>
      data.applied > 1
        ? `${formatNumber(data.applied)} contrats marqués visés.`
        : "Contrat marqué visé.",
  })
  const verify = useAction(verifyDocument, {
    success: "Pièce vérifiée.",
    onError: revert,
  })

  // A delete takes the file with the row, so it is confirmed first; then,
  // like everything else here, it offers "Annuler" — by waiting for the toast
  // to close before anything is written.
  const [deleting, setDeleting] = React.useState<Decision | null>(null)
  const remove = useAction(deleteDocument, {
    success: "Pièce supprimée.",
    undo: {
      keys: deleting ? [`document:${documentOf(deleting)}`] : [],
      hide: true,
      undone: "Suppression annulée.",
    },
    onSuccess: () => {
      if (deleting && openKey === deleting.key) setOpenKey(null)
      setDeleting(null)
    },
  })

  function hide(keys: string[]) {
    setHidden((prev) => new Set([...prev, ...keys]))
    setSelected((prev) => {
      const next = new Set(prev)
      for (const key of keys) next.delete(key)
      return next
    })
    if (openKey && keys.includes(openKey)) setOpenKey(null)
  }

  function unhide(keys: string[]) {
    setHidden((prev) => {
      const next = new Set(prev)
      for (const key of keys) next.delete(key)
      return next
    })
  }

  function settleKeys(keys: string[], snoozeDays?: number) {
    if (keys.length === 0) return
    hide(keys)
    settle.run({ firmSlug, keys, snoozeDays })
  }

  function stampVisas(items: Decision[]) {
    const ids = items.flatMap((decision) =>
      decision.facts.kind === "contract-unvised" ? [decision.facts.contractId] : []
    )
    if (ids.length === 0) return
    hide(items.map((decision) => decision.key))
    visa.run({ firmSlug, ids, isVise: true })
  }

  function verifyPiece(decision: Decision) {
    if (decision.facts.kind !== "document-unverified") return
    hide([decision.key])
    verify.run({ firmSlug, id: decision.facts.documentId, isVerified: true })
  }

  /* ---- Selection -------------------------------------------------------- */

  const allOnPage = pageRows.length > 0 && pageRows.every((d) => selected.has(d.key))

  function toggleRow(key: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function togglePage() {
    setSelected((prev) => {
      const next = new Set(prev)
      for (const decision of pageRows) {
        if (allOnPage) next.delete(decision.key)
        else next.add(decision.key)
      }
      return next
    })
  }

  const selectedItems = all.filter((decision) => selected.has(decision.key))
  const selectedUnvised = selectedItems.filter((d) => d.facts.kind === "contract-unvised")

  const bulkActions: BulkAction[] = [
    ...(selectedUnvised.length > 0
      ? [
          {
            id: "visa",
            label:
              selectedUnvised.length === selectedItems.length
                ? "Marquer visés"
                : `Marquer visés (${formatNumber(selectedUnvised.length)})`,
            icon: Tick02Icon,
            onRun: () => stampVisas(selectedUnvised),
          },
        ]
      : []),
    {
      id: "done",
      label: "Marquer comme traités",
      icon: CheckmarkCircle02Icon,
      onRun: () => settleKeys(selectedItems.map((decision) => decision.key)),
    },
  ]

  /* ---- Columns ---------------------------------------------------------- */

  const columns = buildColumns({
    group,
    showTone,
    canAct,
    allOnPage,
    selected,
    togglePage,
    toggleRow,
    onOpen: setOpenKey,
    onVisa: (decision) => stampVisas([decision]),
  })

  /* ---- Render ----------------------------------------------------------- */

  const look = GROUP_LOOK[group]
  const urgentInGroup = all.filter((decision) => decision.tone === "alert").length
  const from = rows.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1
  const to = Math.min(currentPage * PAGE_SIZE, rows.length)

  return (
    <>
      <Tabs
        value={group}
        onValueChange={(value) => selectGroup(value as DecisionGroup)}
        className="gap-3.5"
      >
        <TabsList
          aria-label="Catégories de décisions"
          className="grid h-auto! w-full grid-cols-2 gap-3.5 rounded-none bg-transparent p-0 lg:grid-cols-4"
        >
          {enabledGroups.map((id) => {
            const items = byGroup[id]
            const urgent = items.filter((decision) => decision.tone === "alert").length
            const groupLook = GROUP_LOOK[id]
            return (
              <TabsTrigger
                key={id}
                value={id}
                className={cn(
                  "h-auto justify-start gap-3 rounded-panel border border-line bg-surface p-3.5 text-left font-normal cursor-pointer text-ink transition-colors",
                  "hover:border-line-2 hover:text-ink",
                  "data-active:border-brand/40 data-active:bg-brand-tint/40 data-active:shadow-none data-active:ring-3 data-active:ring-brand/10",
                  "after:hidden"
                )}
              >
                <span
                  aria-hidden
                  className="grid size-10 shrink-0 place-items-center rounded-full text-ink-2 ring-1 ring-line"
                >
                  <HugeiconsIcon icon={groupLook.icon} className="size-5" />
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-[12.5px] text-ink-3">{groupLook.label}</span>
                  <span className="text-[22px] leading-tight font-semibold tracking-[-0.02em] tabular-nums">
                    {formatNumber(items.length)}
                  </span>
                  <span className="flex items-center gap-1.5 truncate text-xs text-ink-3">
                    <span
                      aria-hidden
                      className={cn("size-1.5 rounded-full", urgent > 0 ? "bg-alert" : "bg-ok")}
                    />
                    {urgent > 0
                      ? `dont ${formatNumber(urgent)} urgent${urgent > 1 ? "s" : ""}`
                      : "Aucun urgent"}
                  </span>
                </span>
              </TabsTrigger>
            )
          })}
        </TabsList>

        <Panel
          title={look.title}
          description={look.description}
          stats={[
            { label: "À traiter", value: formatNumber(all.length) },
            ...(urgentInGroup > 0
              ? [{ label: "Urgents", value: formatNumber(urgentInGroup), tone: "alert" as const }]
              : []),
          ]}
          padded={false}
          footer={{
            summary: (
              <span className="num">
                {rows.length === 0
                  ? "Aucun élément"
                  : `${formatNumber(from)} – ${formatNumber(to)} sur ${formatNumber(rows.length)}${
                      rows.length !== all.length ? ` (filtré sur ${formatNumber(all.length)})` : ""
                    }`}
              </span>
            ),
            action:
              pageCount > 1 ? (
                <Pager page={currentPage} pageCount={pageCount} onChange={setPage} />
              ) : null,
          }}
        >
          {all.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-line px-[15px] py-2.5">
              <div className="flex h-[29px] w-[240px] items-center gap-2 rounded-[7px] border border-line px-2.5">
                <HugeiconsIcon icon={Search01Icon} size={13} className="text-ink-3" />
                <input
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value)
                    setPage(1)
                  }}
                  placeholder="Nom ou matricule…"
                  aria-label={`Rechercher dans ${look.label}`}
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

              {showTone ? (
                <SegmentedControl<ToneFilter>
                  ariaLabel="Filtrer par priorité"
                  value={activeTone}
                  onChange={(next) => {
                    setTone(next)
                    setPage(1)
                  }}
                  options={[
                    { value: "all", label: `Tous · ${formatNumber(all.length)}` },
                    ...tones.map((t) => ({
                      value: t,
                      label: `${t === "alert" ? "Urgents" : TONE_LABEL[t]} · ${formatNumber(
                        all.filter((decision) => decision.tone === t).length
                      )}`,
                    })),
                  ]}
                />
              ) : null}
            </div>
          ) : null}

          {group === "plafond" && all.length > 0 ? (
            // Said once here rather than on every row.
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line bg-sub px-[15px] py-2 text-[12.5px] text-ink-2">
              <span>
                Au-delà de <b className="font-semibold">{CEILING_DAYS} jours cumulés</b>{" "}
                chez un même employeur, la requalification en CDI est à envisager.
              </span>
              <span className="text-ink-3">La zone d&apos;alerte commence à 621 jours.</span>
            </p>
          ) : null}

          <DataTable
            data={pageRows}
            columns={columns}
            getRowId={(decision) => decision.key}
            sorting={sorting}
            onSortingChange={(next) => {
              setSorting(next)
              setPage(1)
            }}
            selectedIds={selected}
            onRowClick={(decision) => setOpenKey(decision.key)}
            label={look.title}
            empty={
              all.length === 0 ? (
                <div className="border-t border-line">
                  <EmptyState
                    title="Tout est traité"
                    description={`Il ne reste aucune décision dans « ${look.label} ».`}
                  />
                </div>
              ) : (
                <div className="border-t border-line">
                  <EmptyState
                    title="Aucun résultat"
                    description="Essayez un autre nom ou un matricule, ou retirez le filtre."
                  />
                </div>
              )
            }
          />
        </Panel>
      </Tabs>

      {canAct ? (
        <BulkActionBar
          selectedCount={selectedItems.length}
          totalMatching={rows.length}
          selectAllMatching={false}
          onSelectAllMatching={() => setSelected(new Set(rows.map((d) => d.key)))}
          onClear={() => setSelected(new Set())}
          actions={bulkActions}
        />
      ) : null}

      <DecisionDrawer
        decision={open}
        canAct={canAct}
        pending={settle.pending || visa.pending || verify.pending || remove.pending}
        onClose={() => setOpenKey(null)}
        onSettle={(snoozeDays) => open && settleKeys([open.key], snoozeDays)}
        onVisa={() => open && stampVisas([open])}
        onVerify={() => open && verifyPiece(open)}
        onDelete={() => {
          remove.reset()
          setDeleting(open)
        }}
      />

      {deleting &&
      (deleting.facts.kind === "document-expired" ||
        deleting.facts.kind === "document-unverified") ? (
        <Dialog open onOpenChange={(next) => !next && !remove.pending && setDeleting(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Supprimer la pièce</DialogTitle>
              <DialogDescription>
                {deleting.facts.fileName} de {deleting.employee.name} sera supprimé
                définitivement, fichier compris.
              </DialogDescription>
            </DialogHeader>
            {remove.error ? <FormMessage>{remove.error}</FormMessage> : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={remove.pending}
                onClick={() => setDeleting(null)}
              >
                Annuler
              </Button>
              <DangerButton
                pending={remove.pending}
                onClick={() => {
                  if (
                    deleting.facts.kind === "document-expired" ||
                    deleting.facts.kind === "document-unverified"
                  ) {
                    remove.run({ firmSlug, id: deleting.facts.documentId })
                  }
                }}
              >
                Supprimer
              </DangerButton>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  )
}

/* ========================================================================== */

function buildColumns({
  group,
  showTone,
  canAct,
  allOnPage,
  selected,
  togglePage,
  toggleRow,
  onOpen,
  onVisa,
}: {
  group: DecisionGroup
  showTone: boolean
  canAct: boolean
  allOnPage: boolean
  selected: Set<string>
  togglePage: () => void
  toggleRow: (key: string) => void
  onOpen: (key: string) => void
  onVisa: (decision: Decision) => void
}): ColumnDef<Decision, unknown>[] {
  const columns: ColumnDef<Decision, unknown>[] = []

  if (canAct) {
    columns.push({
      id: "select",
      meta: { width: 34 },
      header: () => (
        <RowCheckbox checked={allOnPage} onChange={togglePage} label="Sélectionner la page" />
      ),
      cell: ({ row }) => (
        <RowCheckbox
          checked={selected.has(row.original.key)}
          onChange={() => toggleRow(row.original.key)}
          label={`Sélectionner ${row.original.employee.name}`}
        />
      ),
    })
  }

  columns.push({
    id: "employee",
    // TanStack only offers a sort control on a column with an accessor.
    accessorFn: (decision) => decision.employee.name,
    header: "Employé",
    cell: ({ row }) => {
      const { employee } = row.original
      const [first, ...rest] = employee.name.split(" ")
      return (
        <div className="flex items-center gap-2.5">
          <Avatar initials={initials(first, rest.join(" "))} />
          <TwoFacts
            primary={<span className="font-medium">{employee.name}</span>}
            secondary={<span className="mono">{employee.matricule}</span>}
          />
        </div>
      )
    },
  })

  columns.push(...groupColumns(group))

  if (showTone) {
    columns.push({
      id: "tone",
      header: "Priorité",
      meta: { width: 120 },
      cell: ({ row }) => (
        <StatusPill dot tone={TONE_PILL[row.original.tone]}>
          {TONE_LABEL[row.original.tone]}
        </StatusPill>
      ),
    })
  }

  columns.push({
    id: "action",
    header: () => <span className="sr-only">Action</span>,
    meta: { align: "right" },
    cell: ({ row }) => {
      const decision = row.original
      const action = actionFor(decision, canAct)
      const emphasis =
        decision.tone === "alert" &&
        "border-brand/25 bg-brand-tint text-brand hover:bg-brand-tint hover:text-brand"
      const stop = (event: React.MouseEvent) => event.stopPropagation()

      if (action.kind === "link") {
        return (
          <Link
            href={action.href}
            onClick={stop}
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), emphasis)}
          >
            {action.label}
          </Link>
        )
      }
      return (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={cn(emphasis)}
          onClick={(event) => {
            stop(event)
            if (action.kind === "visa") onVisa(decision)
            else onOpen(decision.key)
          }}
        >
          {action.label}
        </Button>
      )
    },
  })

  return columns
}

/** Per category, the columns that carry the facts — headers name the unit. */
function groupColumns(group: DecisionGroup): ColumnDef<Decision, unknown>[] {
  switch (group) {
    case "plafond":
      return [
        {
          id: "metric",
          accessorFn: (decision) => decision.magnitude,
          header: "Jours cumulés",
          cell: ({ row }) =>
            "usedDays" in row.original.facts ? (
              <InterimMeter usedDays={row.original.facts.usedDays} applicable />
            ) : null,
        },
        {
          id: "gap",
          header: "Écart",
          cell: ({ row }) => {
            const facts = row.original.facts
            if (!("usedDays" in facts)) return null
            const over = facts.usedDays - CEILING_DAYS
            return over >= 0 ? (
              <TwoFacts
                primary={<span className="num font-medium text-alert">+{formatDays(over)}</span>}
                secondary="au-delà du plafond"
              />
            ) : (
              <TwoFacts
                primary={<span className="num font-medium text-signal">{formatDays(-over)}</span>}
                secondary="de marge"
              />
            )
          },
        },
        {
          id: "client",
          header: "Client",
          cell: ({ row }) =>
            "client" in row.original.facts && row.original.facts.client ? (
              <span className="text-ink-2">{row.original.facts.client}</span>
            ) : (
              <span className="text-ink-3">—</span>
            ),
        },
      ]

    case "contrat":
      return [
        {
          id: "contract",
          header: "Contrat",
          cell: ({ row }) => {
            const facts = row.original.facts
            if (facts.kind !== "contract-expiring" && facts.kind !== "contract-unvised") return null
            return (
              <TwoFacts
                primary={<StatusPill tone="muted">{facts.contractType}</StatusPill>}
                secondary={facts.client ?? "Sans client"}
              />
            )
          },
        },
        {
          id: "situation",
          header: "Situation",
          cell: ({ row }) =>
            row.original.facts.kind === "contract-expiring" ? (
              <TwoFacts
                primary="Échéance proche"
                secondary={`fin le ${formatDate(row.original.facts.endDate)}`}
              />
            ) : row.original.facts.kind === "contract-unvised" ? (
              <TwoFacts
                primary="Visa de l'inspection en attente"
                secondary={`depuis le ${formatDate(row.original.facts.startDate)}`}
              />
            ) : null,
        },
        {
          id: "metric",
          accessorFn: (decision) => decision.magnitude,
          header: "Délai",
          cell: ({ row }) => {
            const facts = row.original.facts
            if (facts.kind === "contract-expiring") {
              return (
                <span
                  className={cn(
                    "num font-medium",
                    row.original.tone === "alert" ? "text-alert" : "text-ink"
                  )}
                >
                  {facts.daysLeft <= 0 ? "aujourd'hui" : `dans ${formatDays(facts.daysLeft)}`}
                </span>
              )
            }
            if (facts.kind === "contract-unvised") {
              return <span className="num text-ink-2">depuis {formatDays(facts.waitingDays)}</span>
            }
            return null
          },
        },
      ]

    case "dossier":
      return [
        {
          id: "missing",
          header: "Information manquante",
          cell: ({ row }) =>
            row.original.facts.kind === "employee-incomplete" ? (
              <span className="flex flex-wrap gap-1">
                {row.original.facts.missing.map((field) => (
                  <StatusPill key={field} tone="muted">
                    {field}
                  </StatusPill>
                ))}
              </span>
            ) : null,
        },
        {
          id: "metric",
          accessorFn: (decision) => decision.magnitude,
          header: "En poste depuis",
          cell: ({ row }) => (
            <span className="num text-ink-2">{formatDays(row.original.ageDays)}</span>
          ),
        },
      ]

    case "document":
      return [
        {
          id: "document",
          header: "Document",
          cell: ({ row }) => {
            const facts = row.original.facts
            if (facts.kind !== "document-expired" && facts.kind !== "document-unverified") return null
            return (
              <TwoFacts
                primary={<StatusPill tone="muted">{facts.documentType}</StatusPill>}
                secondary={facts.fileName}
                className="max-w-[260px]"
              />
            )
          },
        },
        {
          id: "metric",
          accessorFn: (decision) => decision.magnitude,
          header: "Situation",
          cell: ({ row }) => {
            const facts = row.original.facts
            if (facts.kind === "document-expired") {
              return (
                <span className="num font-medium text-alert">
                  Expiré depuis {formatDays(facts.days)}
                </span>
              )
            }
            if (facts.kind === "document-unverified") {
              return (
                <TwoFacts
                  primary="En attente de vérification"
                  secondary={`déposé il y a ${formatDays(facts.days)}`}
                />
              )
            }
            return null
          },
        },
      ]
  }
}

/* ========================================================================== */

function factsFor(decision: Decision): [string, React.ReactNode][] {
  const facts = decision.facts
  switch (facts.kind) {
    case "ceiling-breach":
    case "ceiling-warning": {
      const over = facts.usedDays - CEILING_DAYS
      return [
        ["Jours cumulés", formatDays(facts.usedDays)],
        ["Plafond légal", formatDays(CEILING_DAYS)],
        [over >= 0 ? "Dépassement" : "Marge restante", formatDays(Math.abs(over))],
        ["Client", facts.client ?? "—"],
        [
          "Recommandation",
          over >= 0
            ? "Requalification en CDI à envisager"
            : "Anticiper la fin de mission ou la requalification",
        ],
      ]
    }
    case "contract-expiring":
      return [
        ["Contrat", facts.contractType],
        ["Client", facts.client ?? "—"],
        ["Fin du contrat", formatDate(facts.endDate)],
        ["Délai", facts.daysLeft <= 0 ? "aujourd'hui" : `dans ${formatDays(facts.daysLeft)}`],
      ]
    case "contract-unvised":
      return [
        ["Contrat", facts.contractType],
        ["Client", facts.client ?? "—"],
        ["Début du contrat", formatDate(facts.startDate)],
        ["Visa en attente depuis", formatDays(facts.waitingDays)],
      ]
    case "employee-incomplete":
      return [
        ["Information manquante", facts.missing.join(", ")],
        ["En poste depuis", formatDays(decision.ageDays)],
      ]
    case "document-expired":
    case "document-unverified":
      return [
        ["Document", facts.documentType],
        ["Fichier", facts.fileName],
        [
          "Situation",
          facts.kind === "document-expired"
            ? `Expiré depuis ${formatDays(facts.days)}`
            : `En attente de vérification depuis ${formatDays(facts.days)}`,
        ],
      ]
  }
}

function DecisionDrawer({
  decision,
  canAct,
  pending,
  onClose,
  onSettle,
  onVisa,
  onVerify,
  onDelete,
}: {
  decision: Decision | null
  canAct: boolean
  pending: boolean
  onClose: () => void
  onSettle: (snoozeDays?: number) => void
  onVisa: () => void
  onVerify: () => void
  /** Asks to delete the piece behind a document decision; confirmed upstream. */
  onDelete: () => void
}) {
  const action = decision ? actionFor(decision, canAct) : null
  const primary = cn(buttonVariants({ size: "lg" }), "w-full text-white")

  return (
    <ResourceDrawer
      open={decision !== null}
      onClose={onClose}
      title={decision?.employee.name ?? ""}
      subtitle={
        decision ? (
          <>
            <span className="mono">{decision.employee.matricule}</span> ·{" "}
            {GROUP_LOOK[decision.group].label}
          </>
        ) : undefined
      }
    >
      {decision ? (
        <div className="flex flex-col gap-5">
          <div className="flex items-center gap-2">
            <StatusPill dot tone={TONE_PILL[decision.tone]}>
              {TONE_LABEL[decision.tone]}
            </StatusPill>
            <span className="text-[12.5px] text-ink-3">{decision.detail}</span>
          </div>

          {"usedDays" in decision.facts ? (
            <InterimMeter usedDays={decision.facts.usedDays} applicable size="panel" />
          ) : null}

          <section>
            <h3 className="mb-1.5 text-[13px] font-semibold">Situation</h3>
            <dl>
              {factsFor(decision).map(([label, value]) => (
                <div
                  key={label}
                  className="grid grid-cols-[150px_1fr] gap-3 border-b border-line py-1.5 text-[13px] last:border-b-0"
                >
                  <dt className="text-[12.5px] text-ink-3">{label}</dt>
                  <dd className="min-w-0 break-words">{value}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="flex flex-col gap-2">
            {action?.kind === "link" ? (
              <Link href={action.href} className={primary}>
                {action.label}
              </Link>
            ) : decision.facts.kind === "contract-unvised" && canAct ? (
              <Button size="lg" className="w-full text-white" disabled={pending} onClick={onVisa}>
                Marquer visé
              </Button>
            ) : decision.facts.kind === "document-unverified" && canAct ? (
              <Button size="lg" className="w-full text-white" disabled={pending} onClick={onVerify}>
                Marquer la pièce comme vérifiée
              </Button>
            ) : null}

            <Link
              href={decision.href}
              className={cn(buttonVariants({ variant: "outline", size: "lg" }), "w-full")}
            >
              <HugeiconsIcon icon={ArrowUpRight01Icon} />
              Ouvrir la fiche de {decision.employee.name}
            </Link>

            {canAct &&
            (decision.facts.kind === "document-expired" ||
              decision.facts.kind === "document-unverified") ? (
              <Button
                type="button"
                variant="destructive"
                size="lg"
                className="w-full"
                disabled={pending}
                onClick={onDelete}
              >
                <HugeiconsIcon icon={Delete02Icon} />
                Supprimer la pièce
              </Button>
            ) : null}
          </section>

          {canAct ? (
            <section className="flex flex-col gap-2 border-t border-line pt-4">
              <h3 className="text-[13px] font-semibold">Plus tard</h3>
              <p className="-mt-1 text-[12.5px] text-ink-3">
                Retire l&apos;élément de la file pour la durée choisie. Il revient
                ensuite s&apos;il n&apos;est pas réglé.
              </p>
              <div className="grid grid-cols-3 gap-2">
                {SNOOZE_DAYS.map((days) => (
                  <Button
                    key={days}
                    type="button"
                    variant="outline"
                    disabled={pending}
                    onClick={() => onSettle(days)}
                  >
                    <HugeiconsIcon icon={Clock01Icon} />
                    {days} jours
                  </Button>
                ))}
              </div>
              <Button
                type="button"
                variant="ghost"
                disabled={pending}
                onClick={() => onSettle()}
              >
                <HugeiconsIcon icon={CheckmarkCircle02Icon} />
                Marquer comme traité
              </Button>
            </section>
          ) : null}
        </div>
      ) : null}
    </ResourceDrawer>
  )
}
