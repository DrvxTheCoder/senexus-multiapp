"use server"

import type { Prisma } from "@prisma/client"

import {
  addMemberSchema,
  harmoniseAlertThresholdSchema,
  removeMemberSchema,
  saveFirmSettingsSchema,
} from "@/lib/forms/settings-schemas"
import { ActionError, firmAction } from "@/server/actions/define-action"
import type { FirmContext } from "@/server/auth/require-firm-access"
import {
  readHrSettings,
  writeContractDocumentSettings,
  writeDefaultAlertThreshold,
} from "@/server/domain/hr-settings"
import { HR_MODULE_SLUG, writeMatriculePrefix } from "@/server/domain/matricule"
import { ForbiddenError } from "@/server/errors"
import { safeDeleteFile } from "@/server/storage/zipline"
import { canManageFirmSettings } from "@/types/auth"

/**
 * Firm settings, edited from inside the firm.
 *
 * Every action is a `firmAction` — so tenancy comes from the slug and the
 * session, never from an id in the body — and then refuses anyone who is not
 * the firm's ADMIN. `minimumRole: "ADMIN"` would admit OWNER too, which is
 * not the rule: see `canManageFirmSettings`.
 */

function assertSettingsAdmin(ctx: FirmContext): void {
  if (!canManageFirmSettings(ctx.role)) {
    throw new ForbiddenError("Paramètres réservés aux administrateurs.")
  }
}

const settingsPath = (input: { firmSlug: string }) => `/${input.firmSlug}/settings`

/** `undefined` leaves the column alone, `""` removes it. */
function imageData(value: string | null | undefined): string | null | undefined {
  return value === undefined || value === null ? undefined : value || null
}

/** The membership being changed, refusing the cases this page must not touch. */
async function manageableMembership(
  tx: Prisma.TransactionClient,
  ctx: FirmContext,
  userId: string
) {
  if (userId === ctx.userId) {
    throw new ActionError("Vous ne pouvez pas modifier votre propre accès.")
  }

  const membership = await tx.userFirm.findUnique({
    where: { userId_firmId: { userId, firmId: ctx.firmId } },
    select: { role: true, user: { select: { name: true, email: true } } },
  })
  if (!membership) throw new ActionError("Ce membre n'appartient plus à l'entreprise.")

  if (membership.role === "OWNER" || membership.role === "ADMIN") {
    throw new ActionError(
      "Les propriétaires et administrateurs se gèrent depuis l'administration du groupe."
    )
  }

  return membership
}

/* ==========================================================================
 * The save bar: everything staged on the page, in one transaction
 * ========================================================================== */

export const saveFirmSettings = firmAction({
  input: saveFirmSettingsSchema,
  revalidate: settingsPath,
  handler: async ({ input, ctx, tx, audit, afterCommit }) => {
    assertSettingsAdmin(ctx)

    /* ---- Identity and images ------------------------------------------ */

    const before = await tx.firm.findUniqueOrThrow({
      where: { id: ctx.firmId },
      select: { logo: true, letterhead: true, stamp: true },
    })

    const images = {
      logo: imageData(input.logo),
      letterhead: imageData(input.letterhead),
      stamp: imageData(input.stamp),
    }

    await tx.firm.update({
      where: { id: ctx.firmId },
      data: { name: input.name, themeColor: input.themeColor || null, ...images },
    })

    if (input.matriculePrefix !== undefined) {
      await writeMatriculePrefix(tx, ctx.firmId, input.matriculePrefix)
    }

    await audit({
      action: "UPDATE",
      entity: "FIRM",
      entityId: ctx.firmId,
      metadata: {
        via: "settings",
        name: input.name,
        themeColor: input.themeColor || null,
        images: Object.entries(images)
          .filter(([, value]) => value !== undefined)
          .map(([key]) => key),
      },
    })

    /* ---- Modules -------------------------------------------------------- */

    if (input.modules.length > 0) {
      const catalogue = await tx.module.findMany({
        where: { isActive: true },
        select: {
          id: true,
          slug: true,
          name: true,
          dependencies: { select: { dependsOnId: true } },
          firmModules: {
            where: { firmId: ctx.firmId },
            select: { isEnabled: true },
            take: 1,
          },
        },
      })
      const byId = new Map(catalogue.map((row) => [row.id, row]))

      // The state the firm will be in once every switch lands — dependencies
      // are checked against that, so turning HR off together with Documents
      // is accepted, and Documents on without HR is not.
      const enabled = new Set(
        catalogue.filter((row) => row.firmModules[0]?.isEnabled).map((row) => row.id)
      )
      for (const change of input.modules) {
        if (!byId.has(change.moduleId)) {
          throw new ActionError("Module introuvable ou indisponible.")
        }
        if (change.isEnabled) enabled.add(change.moduleId)
        else enabled.delete(change.moduleId)
      }
      for (const id of enabled) {
        const row = byId.get(id)
        const missing = row?.dependencies
          .map((dep) => byId.get(dep.dependsOnId))
          .filter((dep) => dep && !enabled.has(dep.id))
        if (row && missing && missing.length > 0) {
          throw new ActionError(
            `${row.name} nécessite ${missing.map((dep) => dep!.name).join(", ")}.`
          )
        }
      }

      for (const change of input.modules) {
        await tx.firmModule.upsert({
          where: { firmId_moduleId: { firmId: ctx.firmId, moduleId: change.moduleId } },
          update: { isEnabled: change.isEnabled },
          create: {
            firmId: ctx.firmId,
            moduleId: change.moduleId,
            isEnabled: change.isEnabled,
            installedBy: ctx.userId,
          },
        })
        await audit({
          action: change.isEnabled ? "ENABLE" : "DISABLE",
          entity: "FIRM_MODULE",
          entityId: change.moduleId,
          metadata: { via: "settings", slug: byId.get(change.moduleId)!.slug },
        })
      }
    }

    /* ---- Roles ---------------------------------------------------------- */

    for (const change of input.roles) {
      const membership = await manageableMembership(tx, ctx, change.userId)
      if (membership.role === change.role) continue

      await tx.userFirm.update({
        where: { userId_firmId: { userId: change.userId, firmId: ctx.firmId } },
        data: { role: change.role },
      })

      // Client assignments only mean something for RESPONSABLE. Leaving them
      // behind would silently re-narrow the user the day they are moved back.
      if (membership.role === "RESPONSABLE") {
        await tx.userClientAssignment.deleteMany({
          where: { userId: change.userId, firmId: ctx.firmId },
        })
      }

      await audit({
        action: "UPDATE",
        entity: "USER_FIRM",
        entityId: change.userId,
        metadata: { via: "settings", from: membership.role, to: change.role },
      })
    }

    /* ---- Default alert threshold --------------------------------------- */

    if (input.alertThreshold !== undefined) {
      const stored = await writeDefaultAlertThreshold(tx, ctx.firmId, input.alertThreshold)
      if (!stored) {
        throw new ActionError(
          "Le seuil par défaut nécessite le module Ressources humaines."
        )
      }
      await audit({
        action: "UPDATE",
        entity: "FIRM_MODULE",
        entityId: ctx.firmId,
        metadata: { via: "settings", alertThresholdDefault: input.alertThreshold },
      })
    }

    /* ---- Contract export: employer block, signature, cachet ------------ */

    if (input.contractDocument !== undefined) {
      const block = input.contractDocument
      const signature = block.signature || null
      // The cachet the export would use is the one this same save leaves on
      // the firm, so a cachet removed in Apparence cannot stay "applied".
      const stamp = images.stamp === undefined ? before.stamp : images.stamp

      if (block.applySignature && !signature) {
        throw new ActionError(
          "Ajoutez la signature du représentant avant de l'apposer sur les contrats."
        )
      }
      if (block.applyStamp && !stamp) {
        throw new ActionError(
          "Ajoutez le cachet dans Apparence avant de l'apposer sur les contrats."
        )
      }

      const written = await writeContractDocumentSettings(tx, ctx.firmId, {
        ...block,
        signature,
      })
      if (!written.stored) {
        throw new ActionError(
          "Le modèle de contrat nécessite le module Ressources humaines."
        )
      }

      await audit({
        action: "UPDATE",
        entity: "FIRM_MODULE",
        entityId: ctx.firmId,
        metadata: {
          via: "settings",
          contractDocument: true,
          // What changes the legal weight of a printed contract, named
          // explicitly in the trail.
          applySignature: block.applySignature,
          applyStamp: block.applyStamp,
          signatureReplaced: written.previousSignature !== signature,
        },
      })

      const previousSignature = written.previousSignature
      if (previousSignature && previousSignature !== signature) {
        afterCommit(() => safeDeleteFile(previousSignature))
      }
    }

    // Only once the write has committed, and unable to fail it — an orphaned
    // blob is cheaper than a lost logo.
    for (const key of ["logo", "letterhead", "stamp"] as const) {
      const next = images[key]
      const previous = before[key]
      if (next !== undefined && previous && previous !== next) {
        afterCommit(() => safeDeleteFile(previous))
      }
    }
  },
})

/* ==========================================================================
 * Contract alert threshold — harmonise existing contracts
 * ========================================================================== */

/**
 * Sets every **active** contract to the firm's *saved* default.
 *
 * The threshold is stored per contract (and read from there), so "the firm's
 * threshold" is only ever the sum of those rows. Taking the value from the
 * stored default rather than from the request means the page cannot apply a
 * number it has not saved. Ended and draft contracts keep theirs: rewriting
 * history would change what past alerts claimed to be based on.
 */
export const harmoniseAlertThreshold = firmAction({
  input: harmoniseAlertThresholdSchema,
  module: HR_MODULE_SLUG,
  revalidate: settingsPath,
  handler: async ({ ctx, tx, audit }) => {
    assertSettingsAdmin(ctx)

    const hr = await tx.firmModule.findFirst({
      where: { firmId: ctx.firmId, module: { slug: HR_MODULE_SLUG } },
      select: { settings: true },
    })
    const days = readHrSettings(hr?.settings).alertThreshold

    const { count } = await tx.contract.updateMany({
      where: { firmId: ctx.firmId, status: "ACTIVE", NOT: { alertThreshold: days } },
      data: { alertThreshold: days },
    })

    await audit({
      action: "UPDATE",
      entity: "CONTRACT",
      entityId: ctx.firmId,
      metadata: { via: "settings", alertThreshold: days, contracts: count },
    })

    return { count, days }
  },
})

/* ==========================================================================
 * Members — immediate, each behind its own confirmation
 * ========================================================================== */

export const addMember = firmAction({
  input: addMemberSchema,
  revalidate: settingsPath,
  handler: async ({ input, ctx, tx, audit }) => {
    assertSettingsAdmin(ctx)

    // Only someone already in this holding: this page grants access to a
    // firm, it does not create accounts or reach across groups.
    const user = await tx.user.findFirst({
      where: {
        id: input.userId,
        userFirms: { some: { firm: { holdingId: ctx.firm.holdingId } } },
      },
      select: { id: true, name: true, email: true },
    })
    if (!user) throw new ActionError("Utilisateur introuvable dans ce groupe.")

    const existing = await tx.userFirm.findUnique({
      where: { userId_firmId: { userId: user.id, firmId: ctx.firmId } },
      select: { id: true },
    })
    if (existing) throw new ActionError("Cet utilisateur est déjà membre.")

    await tx.userFirm.create({
      data: { userId: user.id, firmId: ctx.firmId, role: input.role },
    })

    await audit({
      action: "CREATE",
      entity: "USER_FIRM",
      entityId: user.id,
      metadata: { via: "settings", role: input.role },
    })

    return { name: user.name ?? user.email }
  },
})

export const removeMember = firmAction({
  input: removeMemberSchema,
  revalidate: settingsPath,
  handler: async ({ input, ctx, tx, audit }) => {
    assertSettingsAdmin(ctx)
    const membership = await manageableMembership(tx, ctx, input.userId)

    await tx.userClientAssignment.deleteMany({
      where: { userId: input.userId, firmId: ctx.firmId },
    })
    await tx.userFirm.delete({
      where: { userId_firmId: { userId: input.userId, firmId: ctx.firmId } },
    })

    await audit({
      action: "DELETE",
      entity: "USER_FIRM",
      entityId: input.userId,
      metadata: { via: "settings", role: membership.role },
    })

    return { name: membership.user.name ?? membership.user.email }
  },
})
