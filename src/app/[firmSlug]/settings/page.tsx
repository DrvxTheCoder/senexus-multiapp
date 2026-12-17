import type { Metadata } from "next"
import { forbidden } from "next/navigation"
import { HugeiconsIcon } from "@hugeicons/react"
import { LockIcon, Settings02Icon, SquareLock02Icon } from "@hugeicons/core-free-icons"

import { SettingsWorkspace } from "@/app/[firmSlug]/settings/_components/settings-workspace"
import { HR_ONLY_TABS, isSettingsTab } from "@/app/[firmSlug]/settings/_components/types"
import { readContractDocumentSettings } from "@/lib/contract-document-settings"
import { StatusPill } from "@/components/primitives"
import { TopBar } from "@/components/shell/top-bar"
import { db } from "@/lib/db"
import { firmHomeHref } from "@/lib/firm-home"
import { formatDateProse } from "@/lib/format"
import { requireFirmPage } from "@/server/auth/firm-page"
import { readHrSettings } from "@/server/domain/hr-settings"
import { HR_MODULE_SLUG, derivePrefix } from "@/server/domain/matricule"
import { normaliseThemeColor } from "@/server/firms/theme"
import { ROLE_RANK, canManageFirmSettings } from "@/types/auth"

export const metadata: Metadata = { title: "Paramètres" }

/**
 * Firm settings — the administrator's control surface for one firm.
 *
 * Reserved to the ADMIN role, owners included out: the link is hidden for
 * everyone else and this page answers 403 to a typed URL. Every action it
 * calls re-checks the same predicate, so none of the three can drift.
 *
 * Five tabs — Général, Apparence, Modules, Membres, Échéances — bound to
 * `?tab=` so each is linkable, and one save bar for everything staged across
 * them. Anything that crosses firms (creating one, renaming its slug, owners
 * and administrators) stays in the holding console, which this page links to.
 */
export default async function SettingsPage({
  params,
  searchParams,
}: PageProps<"/[firmSlug]/settings">) {
  const { firmSlug } = await params
  const { tab } = await searchParams
  const ctx = await requireFirmPage(firmSlug)
  if (!canManageFirmSettings(ctx.role)) forbidden()

  const hasHr = ctx.firm.modules.includes(HR_MODULE_SLUG)

  const [firm, modules, members, candidates, thresholds] = await Promise.all([
    db.firm.findUniqueOrThrow({
      where: { id: ctx.firmId },
      select: {
        name: true,
        slug: true,
        logo: true,
        letterhead: true,
        stamp: true,
        themeColor: true,
        createdAt: true,
        holding: { select: { name: true } },
        firmModules: {
          where: { module: { slug: HR_MODULE_SLUG } },
          select: { settings: true },
          take: 1,
        },
        _count: { select: { employees: true, clients: true, contracts: true } },
      },
    }),
    // Every module available on the platform, whether or not this firm has a
    // row for it yet: switching one on creates the row.
    db.module.findMany({
      where: { isActive: true },
      select: {
        id: true,
        slug: true,
        name: true,
        description: true,
        basePath: true,
        dependencies: { select: { dependsOnId: true } },
        firmModules: {
          where: { firmId: ctx.firmId },
          select: { isEnabled: true },
          take: 1,
        },
      },
      orderBy: { name: "asc" },
    }),
    db.userFirm.findMany({
      where: { firmId: ctx.firmId },
      select: {
        role: true,
        user: { select: { id: true, name: true, email: true, image: true } },
      },
    }),
    // People already in the group but not in this firm: the only ones this
    // page may grant access to.
    db.user.findMany({
      where: {
        userFirms: {
          some: { firm: { holdingId: ctx.firm.holdingId } },
          none: { firmId: ctx.firmId },
        },
      },
      select: { id: true, name: true, email: true },
      orderBy: { name: "asc" },
    }),
    hasHr
      ? db.contract.groupBy({
          by: ["alertThreshold"],
          where: { firmId: ctx.firmId, status: "ACTIVE" },
          _count: { _all: true },
          orderBy: { alertThreshold: "asc" },
        })
      : Promise.resolve([]),
  ])

  const hr = readHrSettings(firm.firmModules[0]?.settings)
  const activeIds = new Set(modules.map((row) => row.id))

  const memberRows = members
    .map((member) => ({
      userId: member.user.id,
      name: member.user.name ?? member.user.email,
      email: member.user.email,
      image: member.user.image,
      role: member.role,
      locked:
        member.user.id === ctx.userId
          ? ("self" as const)
          : member.role === "OWNER" || member.role === "ADMIN"
            ? ("elevated" as const)
            : null,
    }))
    .sort(
      (a, b) =>
        Number(b.locked === "self") - Number(a.locked === "self") ||
        ROLE_RANK[a.role] - ROLE_RANK[b.role] ||
        a.name.localeCompare(b.name, "fr")
    )

  return (
    <>
      <TopBar
        homeHref={firmHomeHref(ctx.firm)}
        crumbs={[
          { label: ctx.firm.name, href: firmHomeHref(ctx.firm) },
          { label: "Paramètres" },
        ]}
      />

      <div className="flex flex-1 flex-col overflow-y-auto">
        <div className="flex w-full max-w-[1040px] grow flex-col px-4.5 pt-4.5">

          <SettingsWorkspace
            header={
              <div className="flex flex-wrap items-center gap-3.5 p-[15px]">
                <span
                  aria-hidden
                  className="grid size-11 shrink-0 place-items-center rounded-[10px] bg-brand-tint text-brand"
                >
                  <HugeiconsIcon icon={Settings02Icon} className="size-5" />
                </span>
                <div className="min-w-0">
                  <h1 className="text-[19px] leading-tight font-semibold tracking-[-0.022em]">
                    Paramètres
                  </h1>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[12.5px] text-ink-3">
                    <span>{firm.name}</span>
                    <span>· {firm.holding.name}</span>
                    
                    <StatusPill tone="muted">
                      <HugeiconsIcon icon={SquareLock02Icon} className="size-3" />
                      Administrateurs
                    </StatusPill>
                  </div>
                </div>
              </div>
            }
            firmSlug={firmSlug}
            firmId={ctx.firmId}
            initialTab={isSettingsTab(tab) && (hasHr || !HR_ONLY_TABS.includes(tab)) ? tab : "general"}
            firm={{
              slug: firm.slug,
              holdingName: firm.holding.name,
              derivedPrefix: derivePrefix(firm.slug),
              hasHr,
              employees: firm._count.employees,
              contracts: firm._count.contracts,
              clients: firm._count.clients,
              createdAt: formatDateProse(firm.createdAt),
            }}
            saved={{
              name: firm.name,
              matriculePrefix: hr.matriculePrefix,
              themeColor: normaliseThemeColor(firm.themeColor) ?? "",
              logo: firm.logo || null,
              letterhead: firm.letterhead || null,
              stamp: firm.stamp || null,
              alertThreshold: hr.alertThreshold,
              contractDocument: readContractDocumentSettings(firm.firmModules[0]?.settings),
            }}
            modules={modules.map((row) => ({
              id: row.id,
              slug: row.slug,
              name: row.name,
              description: row.description,
              basePath: row.basePath,
              enabled: row.firmModules[0]?.isEnabled ?? false,
              // A dependency on an inactive module cannot be met or broken here.
              requires: row.dependencies
                .map((dep) => dep.dependsOnId)
                .filter((id) => activeIds.has(id)),
            }))}
            members={memberRows}
            candidates={candidates.map((user) => ({
              id: user.id,
              label: user.name ? `${user.name} · ${user.email}` : user.email,
            }))}
            distribution={thresholds.map((row) => ({
              days: row.alertThreshold,
              count: row._count._all,
            }))}
          />
        </div>
      </div>
    </>
  )
}
