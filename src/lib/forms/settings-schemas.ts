import { z } from "zod"

import { HEX_COLOR } from "@/lib/forms/admin-schemas"

/**
 * Firm settings — the per-firm half of administration, edited from inside the
 * firm by its administrator. Isomorphic: the page and the actions parse with
 * the same objects.
 *
 * The slug is deliberately absent. It is a URL segment *and* the key the
 * session's memberships are matched on, so renaming it from here would lock
 * every member out of the firm until their token refreshed. It stays in the
 * holding console, where that cost is the operator's to weigh.
 */

const firmSlug = z.string().min(1)

const imageField = (label: string) =>
  z.string().url(`${label} invalide.`).or(z.literal("")).nullish()

/** The values offered for the contract alert threshold, in days. */
export const ALERT_THRESHOLDS = [15, 30, 45, 60, 90] as const

/**
 * The roles an administrator may hand out inside one firm.
 *
 * OWNER and ADMIN are absent on purpose: those two are members of *every* firm
 * (see `firmIdsFor` in the admin actions), so granting either one here, to a
 * single firm, would create exactly the half-state the holding console exists
 * to prevent. They are managed there.
 */
export const FIRM_MANAGED_ROLES = [
  "MANAGER",
  "RESPONSABLE",
  "STAFF",
  "VIEWER",
] as const

export type FirmManagedRole = (typeof FIRM_MANAGED_ROLES)[number]

/** The fields of the Général and Apparence tabs that live in the form. */
export const firmIdentityFormSchema = z.object({
  name: z.string().trim().min(2, "Le nom est requis.").max(120),
  themeColor: z
    .string()
    .trim()
    .regex(HEX_COLOR, "Format attendu : #RRGGBB, par exemple #0B5D53.")
    .or(z.literal("")),
  /** Absent when the firm has no HR module, which is where it is stored. */
  matriculePrefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{1,4}$/, "1 à 4 lettres, par exemple CI ou SP.")
    .or(z.literal(""))
    .optional(),
})

export type FirmIdentityFormInput = z.infer<typeof firmIdentityFormSchema>

/**
 * Everything the page's one save bar commits, in one transaction: a staged
 * module switch, a staged role and a renamed firm either all land or none do.
 * `modules` and `roles` carry only what changed.
 */
export const saveFirmSettingsSchema = firmIdentityFormSchema.extend({
  firmSlug,
  logo: imageField("Logo"),
  letterhead: imageField("En-tête"),
  stamp: imageField("Cachet"),
  modules: z
    .array(z.object({ moduleId: z.string().min(1), isEnabled: z.boolean() }))
    .default([]),
  roles: z
    .array(z.object({ userId: z.string().min(1), role: z.enum(FIRM_MANAGED_ROLES) }))
    .default([]),
  /** Default for new contracts. Absent leaves it alone. */
  alertThreshold: z.number().int().min(1).max(365).optional(),
})

export type SaveFirmSettingsInput = z.input<typeof saveFirmSettingsSchema>

/** Applies the *saved* default to every active contract. */
export const harmoniseAlertThresholdSchema = z.object({ firmSlug })

export const addMemberSchema = z.object({
  firmSlug,
  userId: z.string().min(1, "Choisissez un utilisateur."),
  role: z.enum(FIRM_MANAGED_ROLES, { message: "Choisissez un rôle." }),
})

export const addMemberFormSchema = addMemberSchema.omit({ firmSlug: true })
export type AddMemberFormInput = z.infer<typeof addMemberFormSchema>

export const removeMemberSchema = z.object({
  firmSlug,
  userId: z.string().min(1),
})
