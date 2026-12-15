"use client"

import * as React from "react"
import Link from "next/link"
import { useQueryStates } from "nuqs"
import type { ColumnDef, SortingState } from "@tanstack/react-table"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Cancel01Icon,
  PlusSignIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons"

import {
  VoidPharmacyVoucherDialog,
  VoucherAmountDialog,
} from "@/app/[firmSlug]/ipm/bons/pharmacy-dialogs"
import { CancelVoucherDialog } from "@/app/[firmSlug]/ipm/bons/voucher-dialogs"
import { DatePicker } from "@/components/forms/date-picker"
import { DataTable } from "@/components/data-table"
import { FacetFilter } from "@/components/filters/facet-filter"
import { FilterChips, type FilterChip } from "@/components/filters/filter-chips"
import { useAction } from "@/components/forms/use-action"
import { Pager } from "@/components/list-controls"
import { Panel } from "@/components/panel"
import { EmptyState, StatusPill, TagCode, TwoFacts } from "@/components/primitives"
import { DocumentLink } from "@/components/document-link"
import { voucherPdfUrl } from "@/lib/ipm/document-urls"
import { ResourceDrawer } from "@/components/resource-drawer"
import { Button } from "@/components/ui/button"
import { formatCurrency, formatDate, formatNumber } from "@/lib/format"
import {
  VOUCHER_ORIGIN_LABELS,
  VOUCHER_STATUS_LABELS,
  VOUCHER_STATUS_TONES,
  VOUCHER_TYPE_LABELS,
  type VoucherQuery,
} from "@/lib/queries/ipm/voucher-query"
import {
  toVoucherQuery,
  voucherSearchParams,
} from "@/lib/queries/ipm/voucher-params"
import { settleVoucher } from "@/server/actions/ipm-vouchers"
import { FLAG_LABELS as REVIEW_FLAG_LABELS_TYPED } from "@/server/domain/ipm/portal-review"
import { formatRate } from "@/server/domain/ipm/rates"
import type { VoucherRow, VoucherSummary } from "@/server/queries/ipm/vouchers"
import type { Paged } from "@/server/queries/types"

export type OpenVoucher = {
  id: string
  number: string
  type: string
  status: string
  issueDate: Date
  expiryDate: Date
  beneficiaryName: string
  memberId: string
  memberMatricule: string
  providerName: string
  categoryLabel: string
  serviceTypeLabel: string
  /** Null while a bon de pharmacie waits for its amount. */
  totalAmount: number | null
  insurerShare: number
  memberShare: number
  appliedRate: number
  rateSource: string
  settledAt: Date | null
  cancelledAt: Date | null
  cancelReason: string | null
  issuedByName: string | null
  settledByName: string | null
  origin: "BACKOFFICE" | "PORTAL"
  /** Portal bons only; may be null when the upload was not possible. */
  receiptUrl: string | null
  reviewFlags: string[]
  reviewReason: string | null
  reviewedAt: Date | null
  /** Bon de pharmacie issued without an amount. */
  deferredAmount: boolean
  /** An ordonnance is attached; read through the authenticated route. */
  hasPrescription: boolean
  amountSource: "PROVIDER" | "BACK_OFFICE" | null
  validatedAt: Date | null
  validatedBy: string | null
  invoice: { number: string; status: string } | null
  amountChanges: {
    id: string
    kind: "VALIDATE" | "ADJUST" | "VOID"
    previousAmount: number | null
    newAmount: number | null
    reason: string | null
    createdAt: Date
    actor: string
  }[]
  lines: {
    id: string
    label: string
    quantity: number
    unitPrice: number
    amount: number
  }[]
}

/**
 * Bons.
 *
 * A row opens a **drawer** rather than navigating: a bon is a document you
 * read, act on and dismiss — settle it, cancel it, look at its lines — not a
 * place you work for ten minutes. That is the same distinction the CRM makes
 * for a client, and the opposite of the one participants make.
 *
 * The open bon is a URL parameter, so its contents are server-rendered like
 * everything else and a colleague can be sent a link that opens on one
 * document.
 */
/**
 * The picker, sized for the filter row: auto width and the 29px height the
 * facet buttons use, rather than the 36px full-width the forms want.
 */
const REVIEW_FLAG_LABELS: Record<string, string> = REVIEW_FLAG_LABELS_TYPED

const FILTER_PICKER =
  "h-[29px]! w-auto min-w-[132px] gap-2 px-2 text-[12.5px] data-[size=default]:h-[29px]"

export function VouchersView({
  firmSlug,
  page,
  summary,
  open,
  canWrite,
}: {
  firmSlug: string
  page: Paged<VoucherRow>
  summary: VoucherSummary
  open: OpenVoucher | null
  canWrite: boolean
}) {
  const [params, setParams] = useQueryStates(voucherSearchParams, {
    shallow: false,
  })
  const query: VoucherQuery = toVoucherQuery(params)

  const [cancelling, setCancelling] = React.useState<OpenVoucher | null>(null)
  const [pricing, setPricing] = React.useState<{
    voucher: OpenVoucher
    mode: "validate" | "adjust"
  } | null>(null)
  const [voiding, setVoiding] = React.useState<OpenVoucher | null>(null)

  const settle = useAction(settleVoucher, { success: "Bon réglé." })

  // Same shape as the clients list: the draft is synced during render rather
  // than in an effect, and the URL is written only once typing settles.
  const urlSearch = params.q ?? ""
  const [search, setSearch] = React.useState({ draft: urlSearch, url: urlSearch })
  if (search.url !== urlSearch) setSearch({ draft: urlSearch, url: urlSearch })

  React.useEffect(() => {
    if (search.draft === urlSearch) return
    const timer = setTimeout(() => {
      void setParams({ q: search.draft || null, page: null })
    }, 300)
    return () => clearTimeout(timer)
  }, [search.draft, urlSearch, setParams])

  const sorting: SortingState = query.sort.map((entry) => ({
    id: entry.id,
    desc: entry.desc,
  }))

  const labelFor = (facet: string, value: string) =>
    page.facets[facet]?.find((bucket) => bucket.value === value)?.label ?? value

  /**
   * The chips show what *is* filtered, including filters that arrived from a
   * dashboard drill-through. Without them a pre-filtered list looks like the
   * whole list.
   */
  const chips: FilterChip[] = [
    ...(params.status ?? []).map((value) => ({
      key: `status:${value}`,
      label: "Statut",
      value: VOUCHER_STATUS_LABELS[value] ?? value,
      onRemove: () =>
        void setParams({
          status: (params.status ?? []).filter((entry) => entry !== value).length
            ? (params.status ?? []).filter((entry) => entry !== value)
            : null,
          page: null,
        }),
    })),
    ...(params.type ?? []).map((value) => ({
      key: `type:${value}`,
      label: "Type",
      value: VOUCHER_TYPE_LABELS[value] ?? value,
      onRemove: () =>
        void setParams({
          type: (params.type ?? []).filter((entry) => entry !== value).length
            ? (params.type ?? []).filter((entry) => entry !== value)
            : null,
          page: null,
        }),
    })),
    ...(params.origin ?? []).map((value) => ({
      key: `origin:${value}`,
      label: "Origine",
      value: VOUCHER_ORIGIN_LABELS[value] ?? value,
      onRemove: () =>
        void setParams({
          origin: (params.origin ?? []).filter((entry) => entry !== value).length
            ? (params.origin ?? []).filter((entry) => entry !== value)
            : null,
          page: null,
        }),
    })),
    ...(params.provider ?? []).map((value) => ({
      key: `provider:${value}`,
      label: "Prestataire",
      value: labelFor("provider", value),
      onRemove: () =>
        void setParams({
          provider: (params.provider ?? []).filter((entry) => entry !== value).length
            ? (params.provider ?? []).filter((entry) => entry !== value)
            : null,
          page: null,
        }),
    })),
    ...(params.category ?? []).map((value) => ({
      key: `category:${value}`,
      label: "Catégorie",
      value: labelFor("category", value),
      onRemove: () =>
        void setParams({
          category: (params.category ?? []).filter((entry) => entry !== value).length
            ? (params.category ?? []).filter((entry) => entry !== value)
            : null,
          page: null,
        }),
    })),
    ...(params.flagged
      ? [
          {
            key: "flagged",
            label: "Revue",
            value: "Signalés",
            onRemove: () => void setParams({ flagged: null, page: null }),
          },
        ]
      : []),
    ...(params.member
      ? [
          {
            key: "member",
            label: "Participant",
            value: params.member,
            onRemove: () => void setParams({ member: null, page: null }),
          },
        ]
      : []),
  ]

  const columns = React.useMemo<ColumnDef<VoucherRow, unknown>[]>(
    () => [
      {
        id: "number",
        header: "Numéro",
        enableSorting: true,
        cell: ({ row }) => (
          <div>
            <div className="flex items-center gap-1.5">
              <TagCode>{row.original.number}</TagCode>
              {row.original.origin === "PORTAL" ? (
                <StatusPill tone="brand">Portail</StatusPill>
              ) : null}
            </div>
            <div className="mt-px text-[11.5px] text-ink-3">
              {VOUCHER_TYPE_LABELS[
                row.original.type as keyof typeof VOUCHER_TYPE_LABELS
              ] ?? row.original.type}{" "}
              · {formatDate(row.original.issueDate)}
            </div>
          </div>
        ),
      },
      {
        id: "beneficiary",
        header: "Bénéficiaire",
        enableSorting: true,
        cell: ({ row }) => (
          <TwoFacts
            primary={row.original.beneficiaryName}
            secondary={row.original.memberMatricule}
          />
        ),
      },
      {
        id: "provider",
        header: "Prestataire",
        enableSorting: true,
        cell: ({ row }) => (
          <TwoFacts
            primary={row.original.providerName}
            secondary={row.original.categoryLabel}
          />
        ),
      },
      {
        id: "totalAmount",
        header: "Total",
        enableSorting: true,
        cell: ({ row }) =>
          row.original.totalAmount === null ? (
            <span className="text-[12px] text-ink-3">À saisir</span>
          ) : (
            <span className="num">{formatCurrency(row.original.totalAmount)}</span>
          ),
      },
      {
        id: "insurerShare",
        header: "Part IPM",
        enableSorting: true,
        cell: ({ row }) => (
          <span className="num font-medium">
            {formatCurrency(row.original.insurerShare)}
          </span>
        ),
      },
      {
        id: "memberShare",
        header: "Ticket",
        cell: ({ row }) => (
          <span className="num text-ink-3">
            {formatCurrency(row.original.memberShare)}
          </span>
        ),
      },
      {
        id: "status",
        header: "Statut",
        enableSorting: true,
        cell: ({ row }) => (
          <div className="flex items-center gap-1.5">
            <StatusPill
              tone={
                VOUCHER_STATUS_TONES[
                  row.original.status as keyof typeof VOUCHER_STATUS_TONES
                ] ?? "muted"
              }
            >
              {VOUCHER_STATUS_LABELS[
                row.original.status as keyof typeof VOUCHER_STATUS_LABELS
              ] ?? row.original.status}
            </StatusPill>
            {/* Derived from the expiry date, not stored — a bon lapses by a
                date passing, not by somebody writing to it. */}
            {row.original.lapsed ? (
              <StatusPill tone="alert">Périmé</StatusPill>
            ) : null}
            {row.original.amountByIpm ? (
              <StatusPill tone="brand">Saisi par l&apos;IPM</StatusPill>
            ) : null}
            {row.original.reviewFlags.length > 0 ? (
              <span
                title={row.original.reviewFlags
                  .map((flag) => REVIEW_FLAG_LABELS[flag] ?? flag)
                  .join(" · ")}
              >
                <StatusPill tone="signal">Signalé</StatusPill>
              </span>
            ) : null}
          </div>
        ),
      },
      {
        id: "document",
        header: "",
        size: 40,
        cell: ({ row }) => (
          // `stopPropagation`, because the row opens the drawer and a click on
          // this link means the document, not the panel behind it.
          <span
            className="flex justify-end"
            onClick={(event) => event.stopPropagation()}
          >
            <DocumentLink
              compact
              href={voucherPdfUrl(firmSlug, row.original.id)}
              label={`Imprimer le bon ${row.original.number}`}
            />
          </span>
        ),
      },
    ],
    [firmSlug]
  )

  const from = page.total === 0 ? 0 : (page.page - 1) * page.perPage + 1
  const to = Math.min(page.page * page.perPage, page.total)

  return (
    <>
      <Panel
        title="Bons émis"
        description="Comptés dans les plafonds dès l'émission."
        info="Un bon engage l'institution dès son émission : sa part est comptée avant d'être facturée."
        padded={false}
        stats={[
          {
            label: "En attente de montant",
            value: formatNumber(summary.awaitingAmount),
            tone: summary.awaitingAmount > 0 ? "signal" : undefined,
          },
          { label: "En circulation", value: formatNumber(summary.issued) },
          {
            label: "Engagé non réglé",
            value: formatCurrency(summary.outstanding),
            tone: summary.outstanding > 0 ? "signal" : undefined,
          },
          {
            label: "Réglés ce mois",
            value: formatCurrency(summary.settledThisMonth),
          },
        ]}
        tools={
          canWrite ? (
            <Button
              size="sm"
              nativeButton={false}
              render={
                <Link href={`/${firmSlug}/ipm/bons/nouveau`}>
                  <HugeiconsIcon icon={PlusSignIcon} size={13} />
                  Émettre un bon
                </Link>
              }
            />
          ) : null
        }
        footer={{
          summary: (
            <span className="num">
              {page.total === 0
                ? "Aucun bon"
                : `${formatNumber(from)} – ${formatNumber(to)} sur ${formatNumber(page.total)} bons`}
            </span>
          ),
          action: (
            <Pager
              page={page.page}
              pageCount={page.pageCount}
              onChange={(next) => void setParams({ page: next })}
            />
          ),
        }}
      >
        <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-[15px] py-2.5">
          <div className="flex h-[29px] w-[240px] items-center gap-2 rounded-[7px] border border-line px-2.5">
            <HugeiconsIcon icon={Search01Icon} size={13} className="text-ink-3" />
            <input
              value={search.draft}
              onChange={(event) =>
                setSearch((current) => ({ ...current, draft: event.target.value }))
              }
              placeholder="Numéro, nom, matricule…"
              aria-label="Rechercher un bon"
              className="w-full border-none bg-transparent text-[12.5px] outline-none"
            />
            {search.draft ? (
              <button
                type="button"
                onClick={() => setSearch((current) => ({ ...current, draft: "" }))}
                aria-label="Effacer la recherche"
                className="text-ink-3 hover:text-ink"
              >
                <HugeiconsIcon icon={Cancel01Icon} size={12} />
              </button>
            ) : null}
          </div>

          {/*
            The two queues a gestionnaire works: bons de pharmacie nobody has
            priced yet, and bons something flagged. Shortcuts onto the same
            URL filters the facets write.
          */}
          <QuickToggle
            active={
              (params.status ?? []).length === 1 && params.status?.[0] === "AWAITING_AMOUNT"
            }
            onToggle={(on) =>
              void setParams({ status: on ? ["AWAITING_AMOUNT"] : null, page: null })
            }
          >
            En attente de montant
          </QuickToggle>
          <QuickToggle
            active={Boolean(params.flagged)}
            onToggle={(on) => void setParams({ flagged: on ? true : null, page: null })}
          >
            Signalés
          </QuickToggle>

          <FacetFilter
            label="Statut"
            options={page.facets.status ?? []}
            selected={params.status ?? []}
            onChange={(values) =>
              void setParams({
                status: values.length ? (values as typeof params.status) : null,
                page: null,
              })
            }
          />
          <FacetFilter
            label="Type"
            options={page.facets.type ?? []}
            selected={params.type ?? []}
            onChange={(values) =>
              void setParams({
                type: values.length ? (values as typeof params.type) : null,
                page: null,
              })
            }
          />
          <FacetFilter
            label="Origine"
            options={page.facets.origin ?? []}
            selected={params.origin ?? []}
            onChange={(values) =>
              void setParams({
                origin: values.length ? (values as typeof params.origin) : null,
                page: null,
              })
            }
          />
          <FacetFilter
            label="Prestataire"
            options={page.facets.provider ?? []}
            selected={params.provider ?? []}
            onChange={(values) =>
              void setParams({ provider: values.length ? values : null, page: null })
            }
          />
          <FacetFilter
            label="Catégorie"
            options={page.facets.category ?? []}
            selected={params.category ?? []}
            onChange={(values) =>
              void setParams({ category: values.length ? values : null, page: null })
            }
          />

          {/*
            The same picker the forms use, sized to sit beside the facet
            buttons. A native date input here was the last place in the module
            where the browser's own calendar showed up.
          */}
          <div className="ml-auto flex items-center gap-1.5">
            <label className="text-[11.5px] text-ink-3" htmlFor="bons-from">
              Émis du
            </label>
            <DatePicker
              id="bons-from"
              value={params.from ?? ""}
              onChange={(value) => void setParams({ from: value || null, page: null })}
              placeholder="début"
              className={FILTER_PICKER}
            />
            <label className="text-[11.5px] text-ink-3" htmlFor="bons-to">
              au
            </label>
            <DatePicker
              id="bons-to"
              value={params.to ?? ""}
              onChange={(value) => void setParams({ to: value || null, page: null })}
              placeholder="fin"
              className={FILTER_PICKER}
            />
          </div>
        </div>

        <FilterChips
          chips={chips}
          onClearAll={() =>
            void setParams({
              q: null,
              status: null,
              type: null,
              origin: null,
              provider: null,
              category: null,
              member: null,
              flagged: null,
              from: null,
              to: null,
              page: null,
            })
          }
        />

        <DataTable
          data={page.rows}
          columns={columns}
          getRowId={(row) => row.id}
          sorting={sorting}
          onSortingChange={(next) =>
            void setParams({
              sort: next.length
                ? next.map((entry) => (entry.desc ? `-${entry.id}` : entry.id))
                : null,
              page: null,
            })
          }
          onRowClick={(row) => void setParams({ open: row.id })}
          label="Bons de prise en charge"
          empty={
            <EmptyState
              title={
                chips.length > 0 || params.q
                  ? "Aucun bon ne correspond"
                  : "Aucun bon émis"
              }
              description={
                chips.length > 0 || params.q
                  ? "Retirez un filtre pour élargir la recherche."
                  : "Émettez un bon depuis la fiche d'un participant ou avec le bouton Émettre."
              }
            />
          }
        />
      </Panel>

      <ResourceDrawer
        open={Boolean(open)}
        onClose={() => void setParams({ open: null })}
        title={open?.number ?? ""}
        subtitle={
          open
            ? `${VOUCHER_TYPE_LABELS[open.type as keyof typeof VOUCHER_TYPE_LABELS] ?? open.type} · ${open.beneficiaryName}`
            : undefined
        }
        footer={
          open ? (
            <div className="flex flex-wrap items-center gap-2">
              <DocumentLink
                href={voucherPdfUrl(firmSlug, open.id)}
                label="Imprimer (3 exemplaires)"
              />
              {canWrite && open.deferredAmount ? (
                <PharmacyActions
                  voucher={open}
                  onPrice={(mode) => setPricing({ voucher: open, mode })}
                  onVoid={() => setVoiding(open)}
                />
              ) : !canWrite ? null : ["ISSUED", "PRESENTED"].includes(open.status) ? (
                <>
                  <Button
                    size="sm"
                    disabled={settle.pending}
                    onClick={() =>
                      void settle.run({
                        firmSlug,
                        voucherId: open.id,
                        settledOn: new Date().toISOString().slice(0, 10),
                      })
                    }
                  >
                    Régler
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => setCancelling(open)}
                  >
                    Annuler le bon
                  </Button>
                </>
              ) : (
                <span className="text-[12.5px] text-ink-3">
                  {open.status === "CANCELLED" ? (
                    `Annulé — ${open.cancelReason ?? "sans motif"}`
                  ) : open.status === "REJECTED" ? (
                    `Refusé — ${open.reviewReason ?? "sans motif"}`
                  ) : open.status === "PENDING_REVIEW" ? (
                    <Link
                      href={`/${firmSlug}/ipm/validations`}
                      className="text-brand hover:underline"
                    >
                      En attente de validation — ouvrir la file
                    </Link>
                  ) : (
                    "Aucune action disponible à ce stade."
                  )}
                </span>
              )}
            </div>
          ) : null
        }
      >
        {open ? <VoucherDetail firmSlug={firmSlug} voucher={open} /> : null}
      </ResourceDrawer>

      {pricing ? (
        <VoucherAmountDialog
          firmSlug={firmSlug}
          voucher={{
            id: pricing.voucher.id,
            number: pricing.voucher.number,
            totalAmount: pricing.voucher.totalAmount,
          }}
          mode={pricing.mode}
          onClose={() => setPricing(null)}
        />
      ) : null}

      {voiding ? (
        <VoidPharmacyVoucherDialog
          firmSlug={firmSlug}
          voucher={{
            id: voiding.id,
            number: voiding.number,
            validated: ["SETTLED", "INVOICED"].includes(voiding.status),
          }}
          onClose={() => setVoiding(null)}
        />
      ) : null}

      {cancelling ? (
        <CancelVoucherDialog
          firmSlug={firmSlug}
          voucher={{ id: cancelling.id, number: cancelling.number }}
          onClose={() => setCancelling(null)}
        />
      ) : null}
    </>
  )
}

function VoucherDetail({
  firmSlug,
  voucher,
}: {
  firmSlug: string
  voucher: OpenVoucher
}) {
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-x-5 gap-y-2.5 text-[13px]">
        <Fact label="Participant">
          <Link
            href={`/${firmSlug}/ipm/participants/${voucher.memberId}`}
            className="text-brand hover:underline"
          >
            {voucher.memberMatricule}
          </Link>
        </Fact>
        <Fact label="Prestataire">{voucher.providerName}</Fact>
        <Fact label="Prestation">{voucher.serviceTypeLabel}</Fact>
        <Fact label="Catégorie">{voucher.categoryLabel}</Fact>
        <Fact label="Émis le">{formatDate(voucher.issueDate)}</Fact>
        <Fact label="Valable jusqu'au">{formatDate(voucher.expiryDate)}</Fact>
        <Fact label="Émis par">
          {voucher.origin === "PORTAL"
            ? "Le participant, sur le portail"
            : (voucher.issuedByName ?? "—")}
        </Fact>
        <Fact label="Réglé par">
          {voucher.settledByName
            ? `${voucher.settledByName} · ${formatDate(voucher.settledAt)}`
            : "—"}
        </Fact>
      </dl>

      {voucher.deferredAmount ? (
        <PharmacyPanel firmSlug={firmSlug} voucher={voucher} />
      ) : null}

      {voucher.origin === "PORTAL" && !voucher.deferredAmount ? (
        <div className="flex items-start gap-3 rounded-[7px] border border-line p-3">
          {voucher.receiptUrl ? (
            // A plain <img>, as for participant photos: the Zipline host comes
            // from an environment variable and cannot be allow-listed at build.
            <a href={voucher.receiptUrl} target="_blank" rel="noreferrer" className="shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={voucher.receiptUrl}
                alt={`Reçu du bon ${voucher.number}`}
                className="h-24 w-20 rounded-[5px] border border-line object-cover"
              />
            </a>
          ) : (
            <div className="grid h-24 w-20 shrink-0 place-items-center rounded-[5px] border border-dashed border-line text-center text-[11px] text-ink-3">
              Reçu indisponible
            </div>
          )}
          <div className="min-w-0 text-[12.5px]">
            <p className="font-medium">Émis depuis le portail</p>
            {voucher.reviewFlags.length ? (
              <ul className="mt-1 space-y-0.5 text-ink-2">
                {voucher.reviewFlags.map((flag) => (
                  <li key={flag}>• {REVIEW_FLAG_LABELS[flag] ?? flag}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-ink-3">Aucun signalement.</p>
            )}
            {voucher.reviewedAt ? (
              <p className="mt-1 text-ink-3">Vu le {formatDate(voucher.reviewedAt)}</p>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="rounded-[7px] border border-line">
        <div className="border-b border-line bg-sub px-3 py-1.5 text-[11.5px] text-ink-3">
          Lignes
        </div>
        <table className="w-full text-[12.5px]">
          <tbody>
            {voucher.lines.map((line) => (
              <tr key={line.id} className="border-b border-line last:border-0">
                <td className="px-3 py-2">{line.label}</td>
                <td className="num px-3 py-2 text-right text-ink-3">
                  {line.quantity} × {formatCurrency(line.unitPrice)}
                </td>
                <td className="num px-3 py-2 text-right font-medium">
                  {formatCurrency(line.amount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <dl className="space-y-1.5 border-t border-line pt-3 text-[13px]">
        <Row
          label="Total"
          value={
            voucher.totalAmount === null
              ? "À saisir par la pharmacie"
              : formatCurrency(voucher.totalAmount)
          }
        />
        <Row
          label="Part IPM"
          value={formatCurrency(voucher.insurerShare)}
          strong
        />
        <Row
          label="Ticket modérateur"
          value={formatCurrency(voucher.memberShare)}
        />
        <Row
          label="Taux appliqué"
          value={`${formatRate(voucher.appliedRate)} · ${
            voucher.rateSource === "EMPLOYER" ? "dérogation employeur" : "formule"
          }`}
        />
      </dl>
    </div>
  )
}

function Fact({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div>
      <dt className="text-[11.5px] text-ink-3">{label}</dt>
      <dd className="mt-px truncate">{children}</dd>
    </div>
  )
}

function Row({
  label,
  value,
  strong,
}: {
  label: string
  value: string
  strong?: boolean
}) {
  return (
    <div className="flex justify-between">
      <dt className="text-ink-3">{label}</dt>
      <dd className={`num ${strong ? "font-semibold" : ""}`}>{value}</dd>
    </div>
  )
}

function QuickToggle({
  active,
  onToggle,
  children,
}: {
  active: boolean
  onToggle: (on: boolean) => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={() => onToggle(!active)}
      className={`h-[29px] rounded-[7px] border px-2.5 text-[12.5px] ${
        active ? "border-brand bg-brand-tint text-brand" : "border-line text-ink-2 hover:bg-sub"
      }`}
    >
      {children}
    </button>
  )
}

const LOCKED_INVOICE = ["APPROVED", "PAID"]

/**
 * What the gestionnaire may do to a bon de pharmacie, by its state. The
 * server decides again on submit; this only avoids offering what it would
 * refuse.
 */
function PharmacyActions({
  voucher,
  onPrice,
  onVoid,
}: {
  voucher: OpenVoucher
  onPrice: (mode: "validate" | "adjust") => void
  onVoid: () => void
}) {
  const locked = voucher.invoice !== null && LOCKED_INVOICE.includes(voucher.invoice.status)
  const closed = ["CANCELLED", "REJECTED"].includes(voucher.status)
  const validated = ["SETTLED", "INVOICED"].includes(voucher.status)

  if (closed) {
    return (
      <span className="text-[12.5px] text-ink-3">
        Annulé — {voucher.cancelReason ?? "sans motif"}
      </span>
    )
  }
  if (locked && voucher.invoice) {
    return (
      <span className="text-[12.5px] text-ink-3">
        Sur la facture {voucher.invoice.number}, déjà{" "}
        {voucher.invoice.status === "PAID" ? "réglée" : "approuvée"} : plus de modification.
      </span>
    )
  }
  return (
    <>
      <Button size="sm" onClick={() => onPrice(validated ? "adjust" : "validate")}>
        {validated ? "Corriger le montant" : "Saisir le montant"}
      </Button>
      <Button size="sm" variant="destructive" onClick={onVoid}>
        Annuler le bon
      </Button>
    </>
  )
}

const CHANGE_LABELS: Record<OpenVoucher["amountChanges"][number]["kind"], string> = {
  VALIDATE: "Validé",
  ADJUST: "Corrigé",
  VOID: "Annulé",
}

/**
 * The ordonnance and the amount's history. The file is read through the
 * session-checked route, never from storage directly; a PDF and a photo both
 * render in the frame.
 */
function PharmacyPanel({ firmSlug, voucher }: { firmSlug: string; voucher: OpenVoucher }) {
  const prescriptionHref = `/${firmSlug}/api/ipm/bons/${voucher.id}/prescription`
  return (
    <div className="space-y-3 rounded-[7px] border border-line p-3 text-[12.5px]">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium">Bon de pharmacie — montant saisi à la délivrance</p>
        {voucher.amountSource === "BACK_OFFICE" ? (
          <StatusPill tone="brand">Saisi par l&apos;IPM</StatusPill>
        ) : null}
      </div>

      {voucher.hasPrescription ? (
        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="text-ink-3">Ordonnance</span>
            <a
              href={prescriptionHref}
              target="_blank"
              rel="noreferrer"
              className="text-brand hover:underline"
            >
              Ouvrir
            </a>
          </div>
          <iframe
            src={prescriptionHref}
            title={`Ordonnance du bon ${voucher.number}`}
            className="h-64 w-full rounded-[5px] border border-line bg-sub"
          />
        </div>
      ) : (
        <p className="text-ink-3">Aucune ordonnance jointe.</p>
      )}

      {voucher.validatedAt ? (
        <p className="text-ink-2">
          Validé le {formatDate(voucher.validatedAt)}
          {voucher.validatedBy ? ` par ${voucher.validatedBy}` : ""}.
        </p>
      ) : (
        <p className="text-ink-2">
          En attente du montant de la pharmacie, jusqu&apos;au {formatDate(voucher.expiryDate)}.
        </p>
      )}

      {voucher.reviewFlags.length ? (
        <ul className="space-y-0.5 text-ink-2">
          {voucher.reviewFlags.map((flag) => (
            <li key={flag}>• {REVIEW_FLAG_LABELS[flag] ?? flag}</li>
          ))}
        </ul>
      ) : null}

      {voucher.amountChanges.length ? (
        <table className="w-full">
          <tbody>
            {voucher.amountChanges.map((change) => (
              <tr key={change.id} className="border-t border-line align-top">
                <td className="py-1.5 pr-2 whitespace-nowrap text-ink-3">
                  {formatDate(change.createdAt)}
                </td>
                <td className="py-1.5 pr-2">
                  <span className="font-medium">{CHANGE_LABELS[change.kind]}</span>
                  {change.kind !== "VOID" ? (
                    <span className="num">
                      {" "}
                      {change.previousAmount !== null
                        ? `${formatCurrency(change.previousAmount)} → `
                        : ""}
                      {change.newAmount !== null ? formatCurrency(change.newAmount) : ""}
                    </span>
                  ) : null}
                  <div className="text-ink-3">
                    {change.actor}
                    {change.reason ? ` — ${change.reason}` : ""}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  )
}
