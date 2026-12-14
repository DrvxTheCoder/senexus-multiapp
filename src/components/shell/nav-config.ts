import {
  ArrowDataTransferHorizontalIcon,
  Building03Icon,
  Calendar03Icon,
  CreditCardIcon,
  CheckmarkCircle02Icon,
  DashboardSquare01Icon,
  File01Icon,
  Folder01Icon,
  HealthIcon,
  Hospital01Icon,
  InboxCheckIcon,
  Settings02Icon,
  UserMultipleIcon,
  Wallet01Icon,
  UserSettings01Icon,
} from "@hugeicons/core-free-icons"
import type { IconSvgElement } from "@hugeicons/react"
import type { FirmRole } from "@prisma/client"

import { roleAtLeast } from "@/types/auth"

/**
 * §3.4 — modules gate navigation and authorisation, not rendering. Every entry
 * here is a real file-system route; nothing dispatches through a component map.
 *
 * Navigation is **grouped by module**, the way the legacy sidebar does it: one
 * collapsible group per module, whose label is the module's name. That is the
 * honest shape — "Clients" belongs to CRM, "Contrats" to RH — and it means a
 * firm that has CRM switched off loses a whole labelled section rather than
 * having one item quietly vanish from a flat list.
 *
 * A group's `module` is the `Module.slug` that must be enabled for the firm.
 * Groups whose module is disabled are hidden here and 404 at the route.
 */
export type NavItem = {
  label: string
  href: string
  icon: IconSvgElement
  /**
   * Hides the link below this role. Navigation only — the route enforces the
   * same bar itself; this just avoids offering a link that always answers 403.
   */
  minimumRole?: FirmRole
  /**
   * Only these roles see the link — an exact list, for the rare entry whose
   * audience is not "this role and above". Same contract as `minimumRole`:
   * navigation only, the route enforces it too.
   */
  roles?: FirmRole[]
  /** A live count shown beside the label, by the sidebar. */
  badge?: "ipm-validations"
}

export type NavGroup = {
  id: string
  label: string
  /** `null` for groups that are not gated on a module. */
  module: string | null
  /**
   * Shown only to HR firms (`Firm.homeModule` null). The workspace pages read
   * employees and contracts, so a firm hors RH would only ever see them empty.
   */
  hrOnly?: boolean
  /** Rendered as a collapsible section; single-item groups render flat. */
  collapsible: boolean
  icon?: IconSvgElement
  items: NavItem[]
}

export const NAV_GROUPS: NavGroup[] = [
  {
    id: "workspace",
    label: "Espace de travail",
    module: null,
    hrOnly: true,
    collapsible: false,
    items: [
      {
        label: "Tableau de bord",
        href: "/dashboard",
        icon: DashboardSquare01Icon,
      },
      {
        label: "Décisions",
        href: "/decisions",
        icon: CheckmarkCircle02Icon,
      },
    ],
  },
  {
    id: "hr",
    label: "Ressources Humaines",
    module: "hr",
    collapsible: true,
    icon: UserMultipleIcon,
    items: [
      { label: "Employés", href: "/hr/employees", icon: UserMultipleIcon },
      { label: "Contrats", href: "/hr/contracts", icon: File01Icon },
      { label: "Congés", href: "/hr/leaves", icon: Calendar03Icon },
      {
        label: "Transferts",
        href: "/hr/transfers",
        icon: ArrowDataTransferHorizontalIcon,
      },
    ],
  },
  {
    id: "crm",
    label: "CRM",
    module: "crm",
    collapsible: true,
    icon: Building03Icon,
    items: [{ label: "Clients", href: "/crm/clients", icon: Building03Icon }],
  },
  {
    id: "documents",
    label: "Documents",
    // Its own module, so its route sits at the firm root rather than under /hr
    // and a firm can switch it off independently of HR.
    module: "documents",
    collapsible: false,
    items: [{ label: "Documents", href: "/documents", icon: Folder01Icon }],
  },
  {
    id: "ipm",
    label: "Prévoyance maladie",
    // Health data. The module gate is the only thing standing between a firm
    // that has no business seeing prestations and the pages that show them, so
    // this entry must never be given `module: null` for convenience.
    module: "ipm",
    collapsible: true,
    icon: HealthIcon,
    items: [
      { label: "Vue d'ensemble", href: "/ipm", icon: HealthIcon },
      { label: "Pilotage", href: "/ipm/pilotage", icon: DashboardSquare01Icon },
      { label: "Participants", href: "/ipm/participants", icon: UserMultipleIcon },
      { label: "Bons", href: "/ipm/bons", icon: File01Icon },
      {
        label: "Validations",
        href: "/ipm/validations",
        icon: InboxCheckIcon,
        minimumRole: "MANAGER",
        badge: "ipm-validations",
      },
      { label: "Prestataires", href: "/ipm/prestataires", icon: Hospital01Icon },
      { label: "Employeurs", href: "/ipm/employeurs", icon: Building03Icon },
      { label: "Cartes", href: "/ipm/cartes", icon: CreditCardIcon },
      { label: "Cotisations", href: "/ipm/cotisations", icon: Calendar03Icon },
      { label: "Factures", href: "/ipm/factures", icon: File01Icon },
      { label: "Décaissements", href: "/ipm/decaissements", icon: Wallet01Icon },
      { label: "Formules", href: "/ipm/formules", icon: File01Icon },
      { label: "Référentiel", href: "/ipm/referentiel", icon: Settings02Icon },
    ],
  },
  {
    id: "account",
    label: "Compte",
    module: null,
    collapsible: true,
    icon: Settings02Icon,
    items: [
      { label: "Profil", href: "/settings/profile", icon: UserSettings01Icon },
    ],
  },
  {
    // Company-level and admin-only, so it is not under "Compte" (the person's
    // own things) nor in the user menu. The section disappears for everyone
    // else, because an empty group is dropped.
    id: "administration",
    label: "Administration",
    module: null,
    collapsible: false,
    items: [
      {
        label: "Paramètres",
        href: "/settings",
        icon: Settings02Icon,
        // Administrators only — not owners. See `canManageFirmSettings`.
        roles: ["ADMIN"],
      },
    ],
  },
]

/** Whether `role` may be offered `item`. Both role gates, in one place. */
export function navItemAllowed(item: NavItem, role: FirmRole): boolean {
  if (item.roles && !item.roles.includes(role)) return false
  if (item.minimumRole && !roleAtLeast(role, item.minimumRole)) return false
  return true
}

export type NavOptions = {
  /** Whether the firm is an HR firm — see `isHrFirm`. Defaults to true. */
  hr?: boolean
}

/** Groups the firm actually has, with their items. Empty groups are dropped. */
export function visibleNavGroups(
  enabledModules: string[],
  { hr = true }: NavOptions = {}
): NavGroup[] {
  return NAV_GROUPS.filter(
    (group) => group.module === null || enabledModules.includes(group.module)
  )
    .filter((group) => hr || !group.hrOnly)
    .filter((group) => group.items.length > 0)
}

/** Flat list of every reachable item — used by the command palette. */
export function visibleNavItems(
  enabledModules: string[],
  options: NavOptions = {}
): NavItem[] {
  return visibleNavGroups(enabledModules, options).flatMap((group) => group.items)
}

/**
 * The item to light up for `pathname`, or `null` when the page belongs to no
 * nav entry.
 *
 * Prefix matching alone lights up two links at once: `/ipm/participants` sits
 * under "Vue d'ensemble" (`/ipm`) as much as under "Participants", and
 * `/settings/profile` under "Paramètres" (`/settings`). The deepest match is
 * the honest one — a parent entry is a page of its own, not a section header —
 * so the longest matching href wins and every other entry stays dark.
 */
export function activeNavHref(
  pathname: string,
  firmSlug: string,
  enabledModules: string[]
): string | null {
  const prefix = `/${firmSlug}`
  let best: string | null = null

  for (const item of visibleNavItems(enabledModules)) {
    const full = `${prefix}${item.href}`
    const matches = pathname === full || pathname.startsWith(`${full}/`)
    if (!matches) continue
    if (best === null || item.href.length > best.length) best = item.href
  }

  return best
}
