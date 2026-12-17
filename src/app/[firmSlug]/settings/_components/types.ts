import type { ContractDocumentSettings } from "@/lib/contract-document-settings"

/** The settings page's tabs, in order. Also the `?tab=` values. */
export const SETTINGS_TABS = [
  { id: "general", label: "Général" },
  { id: "appearance", label: "Apparence" },
  { id: "modules", label: "Modules" },
  { id: "members", label: "Membres" },
  { id: "deadlines", label: "Échéances" },
  { id: "contracts", label: "Contrats" },
] as const

/** Tabs that only exist when the firm has the HR module. */
export const HR_ONLY_TABS: readonly SettingsTab[] = ["deadlines", "contracts"]

export type SettingsTab = (typeof SETTINGS_TABS)[number]["id"]

export function isSettingsTab(value: unknown): value is SettingsTab {
  return SETTINGS_TABS.some((tab) => tab.id === value)
}

export type ModuleRow = {
  id: string
  slug: string
  name: string
  description: string | null
  basePath: string
  /** As stored, before anything staged on the page. */
  enabled: boolean
  /** Ids of the modules this one needs. */
  requires: string[]
}

export type MemberRow = {
  userId: string
  name: string
  email: string
  image: string | null
  role: string
  /**
   * Why the role cannot be changed here, if it cannot: the caller's own card,
   * or an owner/administrator, who belong to every firm and are managed in the
   * holding console.
   */
  locked: "self" | "elevated" | null
}

/** What is stored for the fields of the Général, Apparence and Échéances tabs. */
export type SavedSettings = {
  name: string
  matriculePrefix: string
  /** Normalised hex, or "" for the group's default. */
  themeColor: string
  logo: string | null
  letterhead: string | null
  stamp: string | null
  alertThreshold: number
  /** The contract export's employer block, signature and cachet switches. */
  contractDocument: ContractDocumentSettings
}

export type FirmFacts = {
  slug: string
  holdingName: string
  /** What matricules fall back to when no prefix is configured. */
  derivedPrefix: string
  hasHr: boolean
  employees: number
  contracts: number
  clients: number
  /** Already formatted. */
  createdAt: string
}

/** The group's default brand colour, used when a firm has set none. */
export const GROUP_DEFAULT_COLOR = "#0b5d53"
