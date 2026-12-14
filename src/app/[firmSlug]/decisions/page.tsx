import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { Suspense } from "react"

import { DecisionsView } from "@/app/[firmSlug]/decisions/decisions-view"
import { TableSkeleton } from "@/components/primitives"
import { TopBar } from "@/components/shell/top-bar"
import { firmHomeHref, isHrFirm } from "@/lib/firm-home"
import { isDecisionGroup, type DecisionGroup } from "@/lib/forms/decision-schemas"
import { requireFirmPage } from "@/server/auth/firm-page"
import type { FirmContext } from "@/server/auth/require-firm-access"
import { listDecisions } from "@/server/queries/decisions"
import { roleAtLeast } from "@/types/auth"

export const metadata: Metadata = { title: "Décisions" }

/**
 * Q10 — the Décisions queue.
 *
 * Four categories, each a tab carrying its own count, so the shape of the work
 * shows before any scrolling; one category at a time below, as a paged table
 * whose columns say what the numbers mean. Every row has one explicit action,
 * and a drawer for the rest: postpone, or mark as handled.
 *
 * Access-filtered like every other query: a responsable sees only their own
 * portfolio's alerts.
 */
export default async function DecisionsPage({
  params,
  searchParams,
}: PageProps<"/[firmSlug]/decisions">) {
  const { firmSlug } = await params
  const { categorie } = await searchParams
  const ctx = await requireFirmPage(firmSlug)
  // Every category here is about employees and contracts; a firm hors RH has
  // no queue, so the page goes home instead of showing a permanent "rien".
  if (!isHrFirm(ctx.firm)) redirect(firmHomeHref(ctx.firm))

  return (
    <>
      <TopBar
        homeHref={firmHomeHref(ctx.firm)}
        crumbs={[
          { label: ctx.firm.name, href: firmHomeHref(ctx.firm) },
          { label: "Décisions" },
        ]}
      />

      <div className="flex-1 overflow-y-auto">
        <div className="p-4.5 pb-24">
          <header className="mb-3.5">
            <h1 className="text-[21px] leading-tight font-semibold tracking-[-0.022em]">
              Décisions
            </h1>
            <p className="mt-1 text-[13px] text-ink-3">
              Ce qui demande votre attention : plafond légal, contrats, dossiers
              et documents.
            </p>
          </header>

          <Suspense
            fallback={
              <div aria-hidden className="flex flex-col gap-3.5">
                <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
                  {Array.from({ length: 4 }).map((_, index) => (
                    <div
                      key={index}
                      className="h-[78px] animate-pulse rounded-panel border border-line bg-surface"
                    />
                  ))}
                </div>
                <div className="overflow-hidden rounded-panel border border-line bg-surface">
                  <TableSkeleton rows={10} columns={[4, 24, 30, 14, 12]} />
                </div>
              </div>
            }
          >
            <DecisionsLoader
              ctx={ctx}
              initialGroup={isDecisionGroup(categorie) ? categorie : null}
            />
          </Suspense>
        </div>
      </div>
    </>
  )
}

async function DecisionsLoader({
  ctx,
  initialGroup,
}: {
  ctx: FirmContext
  initialGroup: DecisionGroup | null
}) {
  const decisions = await listDecisions(ctx, 5000)
  const hr = ctx.firm.modules.includes("hr")

  return (
    <DecisionsView
      firmSlug={ctx.firm.slug}
      decisions={decisions}
      initialGroup={initialGroup}
      groups={{
        plafond: hr,
        contrat: hr,
        dossier: hr,
        document: ctx.firm.modules.includes("documents"),
      }}
      // Settling, stamping a visa and verifying a piece are all manager work.
      canAct={roleAtLeast(ctx.role, "MANAGER")}
    />
  )
}
