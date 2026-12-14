import type { Metadata } from "next"
import Link from "next/link"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowRight01Icon } from "@hugeicons/core-free-icons"

import { Panel } from "@/components/panel"
import { StatusPill } from "@/components/primitives"
import { TopBar } from "@/components/shell/top-bar"
import { roleLabel } from "@/components/shell/role-labels"
import {
  ChangePasswordForm,
  ProfileEditor,
} from "@/app/[firmSlug]/settings/profile/profile-forms"
import { db } from "@/lib/db"
import { firmHomeHref } from "@/lib/firm-home"
import { formatDateProse, initials } from "@/lib/format"
import { cn } from "@/lib/utils"
import { requireFirmPage } from "@/server/auth/firm-page"
import { resolveUserFirms } from "@/server/firms/resolve-firm"

export const metadata: Metadata = { title: "Profil" }

/**
 * The account holder's own record.
 *
 * Nothing here is administration: a user edits their own name, photo and
 * signature and changes their own password. Which firms they belong to, and in
 * what role, is shown read-only — that is an administrator's decision, not
 * theirs. The profile is global to the user, so the breadcrumb does not name
 * the current firm.
 */
export default async function ProfilePage({
  params,
}: PageProps<"/[firmSlug]/settings/profile">) {
  const { firmSlug } = await params
  const ctx = await requireFirmPage(firmSlug)

  const [user, firms] = await Promise.all([
    db.user.findUniqueOrThrow({
      where: { id: ctx.userId },
      select: {
        name: true,
        email: true,
        image: true,
        signatureUrl: true,
        emailVerified: true,
        createdAt: true,
        passwordHash: true,
      },
    }),
    resolveUserFirms(ctx.userId),
  ])

  return (
    <>
      <TopBar
        homeHref={firmHomeHref(ctx.firm)}
        crumbs={[{ label: "Compte" }, { label: "Profil" }]}
      />

      <div className="flex flex-1 flex-col overflow-y-auto">
        <div className="flex w-full max-w-295 grow flex-col px-4.5 pt-4.5">
          <header className="mb-4">
            <h1 className="text-[21px] leading-tight font-semibold tracking-[-0.022em]">
              Profil
            </h1>
            <p className="mt-1 max-w-[60ch] text-[13px] text-ink-3">
              Vos informations personnelles, votre signature et votre sécurité.
              Ce profil est commun à toutes vos entreprises.
            </p>
          </header>

          <ProfileEditor
            defaultName={user.name ?? ""}
            email={user.email}
            emailVerified={Boolean(user.emailVerified)}
            image={user.image}
            signatureUrl={user.signatureUrl}
            createdAt={formatDateProse(user.createdAt)}
            roleLabel={roleLabel(ctx.role)}
          >
            <Panel
              title="Vos accès"
              description="Entreprises auxquelles vous avez accès."
              padded={false}
              footer={{
                summary: `${firms.length} entreprise${firms.length > 1 ? "s" : ""}`,
                action: <span className="text-ink-3">Attribués par un administrateur</span>,
              }}
            >
              <ul className="px-1.5 pb-1.5">
                {firms.map((firm) => {
                  const current = firm.firmId === ctx.firm.id
                  const body = (
                    <>
                      <FirmLogo name={firm.firmName} logo={firm.logo} current={current} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium">
                          {firm.firmName}
                        </span>
                        <span className="block truncate text-[11.5px] text-ink-3">
                          {current ? "Entreprise actuelle" : "Basculer vers cette entreprise"}
                        </span>
                      </span>
                      <StatusPill tone={current ? "brand" : "muted"}>
                        {roleLabel(firm.role)}
                      </StatusPill>
                      <HugeiconsIcon
                        icon={ArrowRight01Icon}
                        size={15}
                        strokeWidth={1.8}
                        aria-hidden
                        className={cn(
                          "shrink-0 text-ink-3 opacity-0 transition-opacity",
                          current ? "invisible" : "group-hover:opacity-100 group-focus-visible:opacity-100"
                        )}
                      />
                    </>
                  )

                  return (
                    <li key={firm.firmId}>
                      {current ? (
                        <div
                          aria-current="true"
                          className="flex items-center gap-3 rounded-[7px] px-2.5 py-2"
                        >
                          {body}
                        </div>
                      ) : (
                        <Link
                          href={`/${firm.firmSlug}/dashboard`}
                          className="group flex items-center gap-3 rounded-[7px] px-2.5 py-2 transition-colors hover:bg-sub"
                        >
                          {body}
                        </Link>
                      )}
                    </li>
                  )
                })}
              </ul>
            </Panel>

            <Panel
              title="Mot de passe"
              description="Mettez à jour votre mot de passe sans passer par un administrateur."
            >
              {user.passwordHash ? (
                <ChangePasswordForm />
              ) : (
                <p className="text-[13px] text-ink-2">
                  Ce compte ne se connecte pas par mot de passe. Contactez un
                  administrateur.
                </p>
              )}
            </Panel>
          </ProfileEditor>
        </div>
      </div>
    </>
  )
}

function FirmLogo({
  name,
  logo,
  current,
}: {
  name: string
  logo: string | null
  current: boolean
}) {
  if (logo) {
    return (
      <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-[7px] border border-line bg-white p-0.5">
        {/* eslint-disable-next-line @next/next/no-img-element -- Zipline host from env */}
        <img src={logo} alt="" className="max-h-full max-w-full object-contain" />
      </span>
    )
  }
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-[7px] text-[11.5px] font-semibold",
        current ? "bg-brand text-brand-contrast" : "bg-sunken text-ink-2"
      )}
    >
      {initials(name)}
    </span>
  )
}
