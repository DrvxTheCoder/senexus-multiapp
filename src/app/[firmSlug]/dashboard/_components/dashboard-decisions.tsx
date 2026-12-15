"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import type { ColumnDef, SortingState } from "@tanstack/react-table"

import {
  RenewContractDialog,
  TerminateContractDialog,
} from "@/app/[firmSlug]/hr/contracts/contract-dialogs"
import {
  ApproveLeaveButton,
  LEAVE_TYPE_OPTIONS,
  RejectLeaveDialog,
} from "@/app/[firmSlug]/hr/leaves/leave-dialogs"
import { BulkActionBar, type BulkAction } from "@/components/bulk-action-bar"
import { DataTable } from "@/components/data-table"
import { useAction } from "@/components/forms/use-action"
import { InterimMeter } from "@/components/interim-meter"
import { RowCheckbox } from "@/components/list-controls"
import { Panel } from "@/components/panel"
import { Avatar, EmptyState, StatusPill, TwoFacts } from "@/components/primitives"
import { Badge } from "@/components/reui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CEILING_LIMIT_DAYS } from "@/lib/ceiling-buckets"
import { formatDate, formatDays, formatNumber, initials } from "@/lib/format"
import { notify } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { settleDecisions } from "@/server/actions/decisions"
import { approveLeave } from "@/server/actions/leaves"

/**
 * The dashboard's slice of the Décisions queue, three tabs deep: breaches of
 * the ceiling, contracts reaching their end, and leave requests. Each row
 * carries the one or two actions that settle it, wired to the same dialogs and
 * server actions as the full screens; "Tout voir" opens the full queue.
 */

type Person = { id: string; name: string; matricule: string }

export type DashboardDecisionRow =
  | {
      kind: "ceiling"
      key: string
      employee: Person
      client: string | null
      usedDays: number
      contractId: string | null
    }
  | {
      kind: "expiry"
      key: string
      employee: Person
      client: string | null
      contractId: string
      contractType: string
      endDate: string
      daysLeft: number
      usedDays: number
    }
  | {
      kind: "leave"
      key: string
      employee: Person
      client: string | null
      leaveType: string
      startDate: string
      endDate: string
      totalDays: number
      waitingDays: number
    }

type TabKey = "ceiling" | "expiry" | "leave"

export type DashboardDecisionTab = {
  key: TabKey
  label: string
  /** Everything outstanding, not only the rows shown. */
  count: number
  rows: DashboardDecisionRow[]
  summary: string
  href: string
}

const LEAVE_LABEL: Record<string, string> = Object.fromEntries(
  LEAVE_TYPE_OPTIONS.map((option) => [option.value, option.label])
)

const shortDate = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" })

function leavePeriod(start: string, end: string): string {
  const a = new Date(start)
  const b = new Date(end)
  return a.getUTCMonth() === b.getUTCMonth() && a.getUTCFullYear() === b.getUTCFullYear()
    ? `${a.getUTCDate()} – ${shortDate.format(b)}`
    : `${shortDate.format(a)} – ${shortDate.format(b)}`
}

const NO_SORT: SortingState = []

export function DashboardDecisions({
  firmSlug,
  tabs,
  canAct,
}: {
  firmSlug: string
  tabs: DashboardDecisionTab[]
  canAct: boolean
}) {
  const router = useRouter()
  const [tab, setTab] = React.useState<TabKey>(
    () => tabs.find((entry) => entry.count > 0)?.key ?? tabs[0]?.key ?? "ceiling"
  )
  const [selected, setSelected] = React.useState<Set<string>>(new Set())
  const [dialog, setDialog] = React.useState<
    | { kind: "terminate"; contract: { id: string; employeeName: string } }
    | { kind: "renew"; contract: { id: string; employeeName: string; usedDays: number } }
    | { kind: "reject"; request: { id: string; employeeName: string } }
    | null
  >(null)
  const [bulkPending, startBulk] = React.useTransition()

  const current = tabs.find((entry) => entry.key === tab) ?? tabs[0]
  const rows = current?.rows ?? []

  const settle = useAction(settleDecisions, {
    success: (data) =>
      data.keys.length > 1
        ? `${formatNumber(data.keys.length)} éléments marqués comme traités.`
        : "Marqué comme traité.",
    onSuccess: () => setSelected(new Set()),
  })

  function approveAll(ids: string[]) {
    startBulk(async () => {
      let done = 0
      for (const id of ids) {
        const result = await approveLeave({ firmSlug, id })
        if (result.ok) done += 1
      }
      setSelected(new Set())
      if (done === ids.length) {
        notify.success(done > 1 ? `${formatNumber(done)} congés approuvés.` : "Congé approuvé.")
      } else {
        notify.error(`${formatNumber(done)} sur ${formatNumber(ids.length)} congés approuvés.`, {
          description: "Les autres demandes ont été refusées par le serveur ; ouvrez-les pour voir pourquoi.",
        })
      }
      router.refresh()
    })
  }

  const allOnPage = rows.length > 0 && rows.every((row) => selected.has(row.key))
  const toggleRow = (key: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const togglePage = () =>
    setSelected(allOnPage ? new Set() : new Set(rows.map((row) => row.key)))

  const columns = buildColumns({
    kind: tab,
    firmSlug,
    canAct,
    selected,
    allOnPage,
    toggleRow,
    togglePage,
    onTerminate: (contract) => setDialog({ kind: "terminate", contract }),
    onRenew: (contract) => setDialog({ kind: "renew", contract }),
    onReject: (request) => setDialog({ kind: "reject", request }),
  })

  const selectedKeys = rows.filter((row) => selected.has(row.key)).map((row) => row.key)
  const bulkActions: BulkAction[] =
    tab === "leave"
      ? [{ id: "approve", label: "Approuver", onRun: () => approveAll(selectedKeys) }]
      : [
          {
            id: "settle",
            label: "Marquer comme traités",
            onRun: () => settle.run({ firmSlug, keys: selectedKeys }),
          },
        ]

  return (
    <>
      <Tabs
        value={tab}
        onValueChange={(value) => {
          setTab(value as TabKey)
          setSelected(new Set())
        }}
        className="gap-0"
      >
        <Panel
          title="Décisions en attente"
          description="Triées par urgence, puis par ancienneté."
          padded={false}
          className="h-full"
          footer={{
            summary: current?.summary ?? "",
            action: current ? (
              <Link href={current.href} className="font-medium hover:text-brand">
                Tout voir
              </Link>
            ) : null,
          }}
        >
          <TabsList
            variant="line"
            className="w-full justify-start gap-0.5 overflow-x-auto overflow-y-hidden rounded-none border-b border-line p-0 px-[15px] group-data-horizontal/tabs:h-auto! [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {tabs.map((entry) => (
              <TabsTrigger
                key={entry.key}
                value={entry.key}
                className="h-auto flex-none gap-2 rounded-none border-0 px-2.5 py-2 text-[12.5px] font-normal text-ink-2 group-data-horizontal/tabs:after:bottom-0! after:bg-brand hover:text-ink data-active:font-medium data-active:text-ink"
              >
                {entry.label}
                <Badge
                  size="sm"
                  className="num"
                  variant={
                    entry.count === 0
                      ? "secondary"
                      : entry.key === "ceiling"
                        ? "destructive-light"
                        : entry.key === "expiry"
                          ? "warning-light"
                          : "secondary"
                  }
                >
                  {formatNumber(entry.count)}
                </Badge>
              </TabsTrigger>
            ))}
          </TabsList>

          <div className="overflow-x-auto">
            <div className="min-w-[640px]">
              <DataTable
                data={rows}
                columns={columns}
                getRowId={(row) => row.key}
                sorting={NO_SORT}
                onSortingChange={() => undefined}
                selectedIds={selected}
                label={current?.label ?? "Décisions"}
                empty={
                  <div className="border-t border-line">
                    <EmptyState
                      title="Rien à traiter"
                      description={
                        tab === "leave"
                          ? "Aucune demande de congé en attente."
                          : tab === "expiry"
                            ? "Aucun contrat n'arrive à échéance dans son délai d'alerte."
                            : "Aucun intérimaire au-delà de 730 jours."
                      }
                    />
                  </div>
                }
              />
            </div>
          </div>
        </Panel>
      </Tabs>

      {canAct ? (
        <BulkActionBar
          selectedCount={selectedKeys.length}
          totalMatching={rows.length}
          selectAllMatching={false}
          onSelectAllMatching={() => setSelected(new Set(rows.map((row) => row.key)))}
          onClear={() => setSelected(new Set())}
          actions={bulkActions.map((action) => ({
            ...action,
            onRun: settle.pending || bulkPending ? () => undefined : action.onRun,
          }))}
        />
      ) : null}

      {dialog?.kind === "terminate" ? (
        <TerminateContractDialog firmSlug={firmSlug} contract={dialog.contract} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === "renew" ? (
        <RenewContractDialog firmSlug={firmSlug} contract={dialog.contract} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === "reject" ? (
        <RejectLeaveDialog firmSlug={firmSlug} request={dialog.request} onClose={() => setDialog(null)} />
      ) : null}
    </>
  )
}

/* ========================================================================== */

function buildColumns({
  kind,
  firmSlug,
  canAct,
  selected,
  allOnPage,
  toggleRow,
  togglePage,
  onTerminate,
  onRenew,
  onReject,
}: {
  kind: TabKey
  firmSlug: string
  canAct: boolean
  selected: Set<string>
  allOnPage: boolean
  toggleRow: (key: string) => void
  togglePage: () => void
  onTerminate: (contract: { id: string; employeeName: string }) => void
  onRenew: (contract: { id: string; employeeName: string; usedDays: number }) => void
  onReject: (request: { id: string; employeeName: string }) => void
}): ColumnDef<DashboardDecisionRow, unknown>[] {
  const columns: ColumnDef<DashboardDecisionRow, unknown>[] = []

  if (canAct) {
    columns.push({
      id: "select",
      meta: { width: 34 },
      header: () => <RowCheckbox checked={allOnPage} onChange={togglePage} label="Sélectionner tout" />,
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
    header: "Employé",
    cell: ({ row }) => {
      const { employee } = row.original
      const [first, ...rest] = employee.name.split(" ")
      const sub =
        row.original.kind === "leave"
          ? (LEAVE_LABEL[row.original.leaveType] ?? row.original.leaveType)
          : row.original.kind === "expiry"
            ? row.original.contractType
            : "Intérim"
      return (
        <Link
          href={`/${firmSlug}/hr/employees/${employee.id}`}
          className="flex items-center gap-2.5 hover:text-brand"
        >
          <Avatar initials={initials(first, rest.join(" "))} />
          <TwoFacts primary={<span className="font-medium">{employee.name}</span>} secondary={sub} />
        </Link>
      )
    },
  })

  columns.push({
    id: "client",
    header: "Client",
    cell: ({ row }) => <span className="text-ink-2">{row.original.client ?? "—"}</span>,
  })

  if (kind === "ceiling") {
    columns.push({
      id: "days",
      header: `Jours cumulés / ${CEILING_LIMIT_DAYS}`,
      meta: { width: 190 },
      cell: ({ row }) => {
        if (row.original.kind !== "ceiling") return null
        const over = row.original.usedDays - CEILING_LIMIT_DAYS
        return (
          <div>
            <InterimMeter usedDays={row.original.usedDays} applicable />
            <span className="num mt-0.5 block text-[11.5px] text-ink-3">
              {formatDays(row.original.usedDays)}
              {over > 0 ? <span className="text-alert"> · +{formatNumber(over)} j</span> : null}
            </span>
          </div>
        )
      },
    })
  } else if (kind === "expiry") {
    columns.push({
      id: "end",
      header: "Échéance",
      meta: { width: 170 },
      cell: ({ row }) => {
        if (row.original.kind !== "expiry") return null
        const { daysLeft, endDate } = row.original
        return (
          <span className="flex items-center gap-2">
            <StatusPill tone={daysLeft <= 7 ? "alert" : "signal"}>{formatDate(endDate)}</StatusPill>
            <span className="text-[11.5px] text-ink-3">
              {daysLeft <= 0 ? "aujourd'hui" : `dans ${formatNumber(daysLeft)} j`}
            </span>
          </span>
        )
      },
    })
  } else {
    columns.push({
      id: "period",
      header: "Période",
      meta: { width: 170 },
      cell: ({ row }) => {
        if (row.original.kind !== "leave") return null
        return (
          <TwoFacts
            primary={<span className="num">{leavePeriod(row.original.startDate, row.original.endDate)}</span>}
            secondary={`${formatNumber(row.original.totalDays)} j · demandé il y a ${formatNumber(row.original.waitingDays)} j`}
          />
        )
      },
    })
  }

  if (canAct) {
    columns.push({
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      meta: { align: "right" },
      cell: ({ row }) => {
        const item = row.original
        const name = item.employee.name
        if (item.kind === "ceiling") {
          return (
            <span className="flex justify-end gap-1.5">
              <Link
                href={`/${firmSlug}/hr/contracts?nouveau=CDI&employe=${item.employee.id}`}
                className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
              >
                Proposer un CDI
              </Link>
              {item.contractId ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onTerminate({ id: item.contractId as string, employeeName: name })}
                >
                  Clôturer
                </Button>
              ) : null}
            </span>
          )
        }
        if (item.kind === "expiry") {
          return (
            <span className="flex justify-end gap-1.5">
              <Button
                variant="outline"
                size="sm"
                onClick={() => onRenew({ id: item.contractId, employeeName: name, usedDays: item.usedDays })}
              >
                Renouveler
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onTerminate({ id: item.contractId, employeeName: name })}
              >
                Terminer
              </Button>
            </span>
          )
        }
        return (
          <span className="flex items-start justify-end gap-1.5">
            <ApproveLeaveButton firmSlug={firmSlug} id={item.key} />
            <Button variant="ghost" size="sm" onClick={() => onReject({ id: item.key, employeeName: name })}>
              Refuser
            </Button>
          </span>
        )
      },
    })
  }

  return columns
}
