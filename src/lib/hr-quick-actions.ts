import {
  Alert02Icon,
  FileAddIcon,
  RepeatIcon,
  Sun03Icon,
  UserAdd01Icon,
} from "@hugeicons/core-free-icons"
import type { IconSvgElement } from "@hugeicons/react"

/**
 * The HR quick actions: the dashboard's "Nouveau contrat" menu, its keyboard
 * shortcuts and the command palette's "Actions" section read this one list,
 * so a shortcut and a menu entry can never point at two different screens.
 *
 * Every action is a link into an existing screen (the create dialogs open on
 * arrival through `?nouveau=`, see useCreateIntent), so the action inherits
 * that screen's permissions rather than re-implementing them. All of them
 * write, so all of them need MANAGER.
 */

export type HrQuickActionId = "contract" | "employee" | "renew" | "ceiling" | "leaves"

export type HrQuickAction = {
  id: HrQuickActionId
  label: string
  /** Second line in menus. */
  hint: string
  /** Single-key shortcut on the dashboard. */
  shortcut: string
  icon: IconSvgElement
  /** Path under `/${firmSlug}`. */
  path: string
}

export const HR_QUICK_ACTIONS: readonly HrQuickAction[] = [
  {
    id: "contract",
    label: "Nouveau contrat",
    hint: "Intérim, CDD, CDI",
    shortcut: "N",
    icon: FileAddIcon,
    path: "/hr/contracts?nouveau=1",
  },
  {
    id: "employee",
    label: "Ajouter un employé",
    hint: "Fiche et pièces",
    shortcut: "E",
    icon: UserAdd01Icon,
    path: "/hr/employees?nouveau=1",
  },
  {
    id: "renew",
    label: "Renouveler en lot",
    hint: "Échéances des 7 prochains jours",
    shortcut: "R",
    icon: RepeatIcon,
    path: "/hr/contracts?status=ACTIVE&exp=7",
  },
  {
    id: "ceiling",
    label: "Traiter les dépassements",
    hint: "Au-delà de 730 jours",
    shortcut: "D",
    icon: Alert02Icon,
    path: "/decisions?categorie=plafond",
  },
  {
    id: "leaves",
    label: "Valider les congés",
    hint: "Demandes en attente",
    shortcut: "C",
    icon: Sun03Icon,
    path: "/hr/leaves?status=PENDING",
  },
]
