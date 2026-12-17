/**
 * Ce que le contrat imprimé dit de l'employeur.
 *
 * Stored in the HR module's `FirmModule.settings`, under `contractDocument`,
 * beside the matricule prefix and the alert threshold — the schema is frozen,
 * and these values are only ever read by the contract export.
 *
 * Isomorphic: the settings page shows them, the export prints them, and both
 * read them through `readContractDocumentSettings`, so an absent or malformed
 * key reads as the same defaults on both sides.
 *
 * ## Signature and cachet are opt-in, per firm
 *
 * A contract printed with the representative's signature and the firm's
 * cachet already on it is a committed document the moment it leaves the
 * printer. That is a decision for the firm's administrator to take once, here,
 * not something any HR user flips per export: `applySignature` and
 * `applyStamp` both default to `false`, and the export reads nothing else.
 */

export const REPRESENTATIVE_CIVILITIES = ["Madame", "Monsieur"] as const
export type RepresentativeCivility =
  (typeof REPRESENTATIVE_CIVILITIES)[number] | ""

export type ContractDocumentSettings = {
  /** Raison sociale with its legal form, as it should read: `SYNERGIE PRO SN SARL`. */
  legalName: string
  /** Capital social, free text: `1 000 000 FCFA`. */
  capital: string
  /** Siège: `Dakar, Sud Foire VDN, Cité Sipres/CPI Lot 55-66`. */
  address: string
  rccm: string
  ninea: string
  /** Telephones as they should print in the footer. */
  phone: string
  /** Where the contract is signed: `Dakar`. */
  city: string
  representativeCivility: RepresentativeCivility
  representativeName: string
  /** `Gérante`, `Directeur général`… */
  representativeTitle: string
  /** Number of originals, printed in words and in figures. */
  copies: number
  /** Monthly transport allowance in FCFA; `null` leaves the line out. */
  transportAllowance: number | null
  /** The representative's scanned signature. */
  signature: string | null
  applySignature: boolean
  applyStamp: boolean
}

export const DEFAULT_CONTRACT_COPIES = 4

/** The national transport allowance at the time of writing. Editable per firm. */
export const DEFAULT_TRANSPORT_ALLOWANCE = 26_000

export const EMPTY_CONTRACT_DOCUMENT: ContractDocumentSettings = {
  legalName: "",
  capital: "",
  address: "",
  rccm: "",
  ninea: "",
  phone: "",
  city: "Dakar",
  representativeCivility: "",
  representativeName: "",
  representativeTitle: "",
  copies: DEFAULT_CONTRACT_COPIES,
  transportAllowance: DEFAULT_TRANSPORT_ALLOWANCE,
  signature: null,
  applySignature: false,
  applyStamp: false,
}

const text = (value: unknown, fallback: string) =>
  typeof value === "string" ? value : fallback

/** Reads the block out of an HR `settings` value, whatever shape it is in. */
export function readContractDocumentSettings(
  settings: unknown
): ContractDocumentSettings {
  const root = (settings ?? {}) as { contractDocument?: unknown }
  const raw = (root.contractDocument ?? {}) as Record<string, unknown>
  const d = EMPTY_CONTRACT_DOCUMENT

  const civility = raw.representativeCivility
  const copies = raw.copies
  const transport = raw.transportAllowance

  return {
    legalName: text(raw.legalName, d.legalName),
    capital: text(raw.capital, d.capital),
    address: text(raw.address, d.address),
    rccm: text(raw.rccm, d.rccm),
    ninea: text(raw.ninea, d.ninea),
    phone: text(raw.phone, d.phone),
    city: text(raw.city, d.city),
    representativeCivility: (
      REPRESENTATIVE_CIVILITIES as readonly unknown[]
    ).includes(civility)
      ? (civility as RepresentativeCivility)
      : "",
    representativeName: text(raw.representativeName, d.representativeName),
    representativeTitle: text(raw.representativeTitle, d.representativeTitle),
    copies:
      typeof copies === "number" &&
      Number.isInteger(copies) &&
      copies >= 1 &&
      copies <= 9
        ? copies
        : d.copies,
    transportAllowance:
      transport === null
        ? null
        : typeof transport === "number" &&
            Number.isFinite(transport) &&
            transport >= 0
          ? Math.round(transport)
          : d.transportAllowance,
    signature:
      typeof raw.signature === "string" && raw.signature ? raw.signature : null,
    applySignature: raw.applySignature === true,
    applyStamp: raw.applyStamp === true,
  }
}

/**
 * The contract types the printed template is written for.
 *
 * Only the contrat de travail temporaire for now: its text — the décret of
 * 2009, the entreprise utilisatrice, the mise à disposition — is specific to
 * interim work, and printing it on a CDI would be a wrong contract, not an
 * approximate one. Another type joins this list with its own text.
 */
export const PRINTABLE_CONTRACT_TYPES = ["INTERIM"] as const

export function isPrintableContractType(type: string): boolean {
  return (PRINTABLE_CONTRACT_TYPES as readonly string[]).includes(type)
}
