import "server-only"

import * as React from "react"
import { Document, Image, Page, Text, View } from "@react-pdf/renderer"

import {
  contractSpan,
  copiesInWords,
  durationProse,
  longDate,
  numericDate,
} from "@/lib/contract-duration"
import { CONTRACT_SANS, CONTRACT_TITLE, DOC_DISPLAY } from "@/server/pdf/fonts"
import type { FittedImage } from "@/server/pdf/images"
import { fcfa, palette as makePalette } from "@/server/pdf/theme"
import type { ContractDocument } from "@/server/queries/contract-document"

/**
 * Le contrat de travail temporaire.
 *
 * The text is the firm's own — the reference contract, clause for clause —
 * and is not ours to rewrite. The page is set the way the original is: black
 * text in Calibri (Carlito, its metric twin) distinguished by weight alone, the
 * title in Bebas Neue, and the firm's colour in exactly one place — the
 * footer band, in Montserrat, as on the original's letterhead.
 *
 * ## Two pages
 *
 * The first sheet carries the parties, articles 1 to 3 and article 4's pay
 * figures (4.1), with room between paragraphs so each article can be found at
 * a glance. The second opens on 4.2 and carries the final provisions, 5.2's
 * disciplinary list, kept in one piece, and the signatures. A signature page
 * that also carries clauses cannot be swapped for another contract's last
 * page unnoticed, and the clauses it carries are the ones the worker is
 * signing up to be sanctioned under.
 *
 * The break before 4.2 is soft, not `break`: `minPresenceAhead` of a whole
 * page keeps 4.2 with everything after it, so it starts a page unless the rest
 * of the contract fits where it stands. When long addresses or client names
 * push 4.1 off page one, 4.1 opens page two and 4.2 follows it there — the
 * same two pages, rather than a near-empty second page and a third. Only if
 * page one overflows past article 3 does the contract run to three pages.
 *
 * The type is set at 11pt, Word's Calibri default, because the contract is
 * read on paper. Check a render after any change to the spacing or the type
 * sizes: page one has about 25pt of slack under 4.1 on a typical contract,
 * roughly two wrapped lines in the identity grid.
 *
 * ## What changed besides the setting
 *
 *   - **A blank is a blank to fill.** `Numéro dossier` and an absent trial
 *     period print as a dotted leader rather than as a bare label.
 *   - **Images keep their proportions.** Letterhead, logo, cachet and
 *     signature are each scaled to fit their box on both axes, then centred:
 *     a cachet squeezed into a fixed width is not that firm's cachet any more.
 *   - **Spelling and agreement** are corrected (« quatre exemplaires »,
 *     « contrat de mise à disposition », « lié / liée », « d’Agent »); no
 *     clause is added or removed.
 *
 * No `lineHeight` anywhere in this file, on purpose: react-pdf multiplies it
 * on top of the face's own leading, which doubled every row and pushed the
 * fixed footer off the sheet, silently. The natural leading is what is used.
 */

/* ==========================================================================
 * Geometry and type
 * ========================================================================== */

const PAGE = {
  width: 595.28,
  height: 841.89,
  paddingX: 44,
  paddingTop: 20,
  paddingBottom: 48,
}
const CONTENT = PAGE.width - PAGE.paddingX * 2

const T = {
  body: 10,
  small: 9,
  section: 11,
  title: 25,
  footer: 6.6,
}

const INK = "#000000"
/** Labels: still black, one step lighter, so the bold values carry the eye. */
const INK_SOFT = "#2b2b2b"
const HAIR = "#b9b9b9"

/** The dotted leader a blank field prints as. */
const BLANK = "……………………"

/* ==========================================================================
 * Helpers
 * ========================================================================== */

const CIVILITY: Record<string, string> = { MALE: "M.", FEMALE: "Mme" }

function workerName(employee: ContractDocument["employee"]): string {
  const civility = employee.gender ? CIVILITY[employee.gender] : undefined
  return [civility, employee.firstName, employee.lastName.toUpperCase()]
    .filter(Boolean)
    .join(" ")
}

/** « de » before a consonant, « d’ » before a vowel or a mute h: « d’Agent ». */
function elide(word: string | null): string {
  return word && /^[aeiouyhàâäéèêëîïôöùûü]/i.test(word) ? "d’" : "de "
}

/** `lié` / `liée`, `dénommé` / `dénommée`. Masculine when the gender is unknown. */
function agree(
  gender: string | null,
  masculine: string,
  feminine: string
): string {
  return gender === "FEMALE" ? feminine : masculine
}

/**
 * The size an image prints at inside a `maxWidth × maxHeight` box: scaled on
 * both axes by the same factor, so it is never stretched. Both dimensions are
 * set on the `<Image>`, which is what stops react-pdf from filling the box.
 */
function fit(image: FittedImage, maxWidth: number, maxHeight: number) {
  const scale = Math.min(maxWidth / image.width, maxHeight / image.height)
  return { width: image.width * scale, height: image.height * scale }
}

/* ==========================================================================
 * Document
 * ========================================================================== */

export type ContractAssets = {
  letterhead: FittedImage | null
  /** Only fetched when there is no letterhead: the typed fallback uses it. */
  logo: FittedImage | null
  /** Present only when the firm applies its cachet to contracts. */
  stamp: FittedImage | null
  /** Present only when the firm applies its representative's signature. */
  signature: FittedImage | null
}

export function ContractPdf({
  document: contract,
  assets,
}: {
  document: ContractDocument
  assets: ContractAssets
}) {
  const accent = makePalette(contract.firm.themeColor).accent
  const s = contract.settings
  const employer = s.legalName || contract.firm.name.toUpperCase()
  const employee = contract.employee
  const gender = employee.gender

  const span = contract.endDate
    ? contractSpan(contract.startDate, contract.endDate)
    : null
  const duration = span ? durationProse(span) : null
  const client = contract.client
  const clientName = client?.name.toUpperCase() ?? null
  const workplace = client
    ? [client.name, client.address].filter(Boolean).join(", ").toUpperCase()
    : null
  const position = contract.position || employee.jobTitle || null
  const representative = [s.representativeCivility, s.representativeName]
    .filter(Boolean)
    .join(" ")

  const birth = employee.dateOfBirth
    ? `${numericDate(employee.dateOfBirth)}${employee.placeOfBirth ? ` à ${employee.placeOfBirth}` : ""}`
    : employee.placeOfBirth
      ? `${BLANK} à ${employee.placeOfBirth}`
      : null

  return (
    <Document
      title={`Contrat de travail temporaire — ${workerName(employee)}`}
      author={employer}
      subject={position ?? "Contrat de travail temporaire"}
      creator={contract.firm.name}
      producer={contract.firm.name}
      language="fr"
    >
      <Page
        size="A4"
        style={{
          paddingTop: PAGE.paddingTop,
          paddingBottom: PAGE.paddingBottom,
          paddingHorizontal: PAGE.paddingX,
          fontFamily: CONTRACT_SANS,
          fontSize: T.body,
          color: INK,
        }}
      >
        <Header assets={assets} employer={employer} />

        {/* ---- Titre ---------------------------------------------------- */}
        <View style={{ alignItems: "center", marginTop: -10, marginBottom: 10 }}>
          <Text
            style={{
              fontFamily: CONTRACT_TITLE,
              fontSize: T.title,
              // letterSpacing: 1,
            }}
          >
            CONTRAT DE TRAVAIL TEMPORAIRE
          </Text>
          <Text style={{ fontWeight: 700, fontSize: T.small }}>
            (DÉCRET 2009-1412 DU 23 DÉCEMBRE 2009)
          </Text>
        </View>

        {/* ---- Les parties ---------------------------------------------- */}
        <Section>Entre les soussignés :</Section>
        <Text style={{ textAlign: "justify" }}>
          <B>{employer}</B>
          {s.capital ? (
            <>
              , société au capital de <B>{s.capital}</B>
            </>
          ) : null}
          , sise <B>{s.address || BLANK}</B>, inscrite au Registre du Commerce
          sous le <B>N° {s.rccm || BLANK}</B> / NINEA <B>{s.ninea || BLANK}</B>{" "}
          et représentée par <B>{representative || BLANK}</B> agissant en
          qualité de <B>{s.representativeTitle || BLANK}</B>, d’une part,
        </Text>

        <Section marginTop={10}>Et :</Section>
        <IdentityGrid
          left={[
            ["Prénom et nom", workerName(employee)],
            ["Date et lieu de naissance", birth],
            ["Situation de famille", employee.maritalStatus],
            ["Adresse complète", employee.address],
            ["Nationalité", employee.nationality],
            ["N° pièce d’identité", employee.cni],
          ]}
          right={[
            ["Emploi tenu", position],
            ["Date d’engagement", numericDate(contract.startDate)],
            ["Durée du contrat", duration],
            ["Classification", contract.categoryName],
            ["Numéro dossier", null],
            ["Autorisation d’embauche", null],
          ]}
          full={[
            [
              "Filiation",
              employee.fatherName || employee.motherName
                ? `Père : ${employee.fatherName || BLANK}   ·   Mère : ${employee.motherName || BLANK}`
                : null,
            ],
            ["Lieu d’emploi", workplace],
          ]}
        />
        <Text style={{ marginTop: 8 }}>
          Ci-après {agree(gender, "dénommé", "dénommée")} le <B>travailleur</B>,
          d’autre part. Il a été convenu ce qui suit :
        </Text>

        {/* ---- Références et conditions --------------------------------- */}
        <Section marginTop={10}>
          Référence aux textes régissant le contrat :
        </Section>
        <Bullets
          items={[
            "Loi n° 97-17 du 1er décembre 1997 modifiée, instituant le Code du Travail ;",
            "Décret n° 2009-1412 du 23 décembre 2009 ;",
            <Text key="cc">
              Convention collective : <B>{contract.conventionName || BLANK}</B>
            </Text>,
          ]}
        />

        <Section marginTop={10}>Conditions particulières :</Section>
        <Text>
          Période d’essai du{" "}
          {contract.trialPeriodEnd ? (
            <>
              <B>{numericDate(contract.startDate)}</B> au{" "}
              <B>{numericDate(contract.trialPeriodEnd)}</B>
            </>
          ) : (
            <>
              {BLANK} au {BLANK}
            </>
          )}
          . Le travailleur déclare formellement n’être{" "}
          {agree(gender, "lié", "liée")} à aucun employeur et{" "}
          {agree(gender, "qu’il", "qu’elle")} est libre de tout engagement.
        </Text>

        {/* ---- Articles ------------------------------------------------- */}
        <Article number="1" title="Objet du contrat">
          Le travailleur temporaire est engagé par l’entreprise de travail
          temporaire dans le cadre du présent contrat pour effectuer
          provisoirement une mission précise et temporaire au profit de
          l’entreprise utilisatrice.
        </Article>

        <Article number="2" title="Mission confiée au travailleur temporaire">
          Le travailleur temporaire est engagé par l’Entreprise de Travail
          Temporaire en qualité {elide(position)}
          <B>{position || BLANK}</B> en vue d’être mis à la disposition de
          l’Entreprise Utilisatrice <B>{clientName || BLANK}</B> pour y exercer
          une mission.
        </Article>

        <Article number="3" title="Durée du contrat">
          Le présent contrat de travail temporaire ne peut avoir une durée
          supérieure à deux (2) ans. Il est conclu pour une durée déterminée de{" "}
          <B>{duration || BLANK}</B>, telle que fixée dans le contrat de mise à
          disposition signé entre l’Entreprise de Travail Temporaire et
          l’Entreprise Utilisatrice. Il prend effet le{" "}
          <B>{longDate(contract.startDate)}</B> pour se terminer le{" "}
          <B>{contract.endDate ? longDate(contract.endDate) : BLANK}</B>.
        </Article>

        {/* 4.1 and its figures in one piece: « comme suit : » must not end
            a page. */}
        <View wrap={false}>
          <Article number="4" title="Rémunération">
            <B>4.1</B> En rapport avec la classification professionnelle du
            travailleur temporaire, il lui sera versé une rémunération
            mensuelle décomposée comme suit, en francs CFA :
          </Article>
          <PayLines
            rows={[
              ["Salaire de base catégoriel", contract.salary],
              ...(s.transportAllowance !== null
                ? [
                    ["Prime de transport", s.transportAllowance] as [
                      string,
                      number,
                    ],
                  ]
                : []),
            ]}
          />
        </View>
        {/* 4.2 opens page two, unless the rest fits: see "Two pages". */}
        <Text minPresenceAhead={PAGE.height} style={{ textAlign: "justify" }}>
          <B>4.2</B> L’entreprise de travail temporaire doit verser aux
          Institutions de Prévoyance Sociale et au Trésor Public toutes les
          charges sociales et fiscales occasionnées par le contrat de travail
          temporaire, conformément aux textes en vigueur.
        </Text>

        <Article number="5" title="Dispositions finales">
          Le travailleur temporaire sera soumis, durant l’exécution de sa
          mission, à toutes les obligations applicables aux employés de
          l’Entreprise Utilisatrice, notamment celles prévues par le règlement
          intérieur.
        </Article>
        <Text style={{ fontWeight: 700, marginTop: 8, marginBottom: 1 }}>
          5.1 Obligation de fidélité et de non-concurrence
        </Text>
        <Text style={{ textAlign: "justify" }}>
          Le travailleur s’engage à consacrer, dans le cadre de la
          réglementation en vigueur, tout son temps, toute son activité et
          toutes ses connaissances à l’exercice de ses fonctions et à ne
          s’occuper exclusivement, pendant la durée du présent contrat, que des
          activités de l’employeur, s’interdisant formellement de s’intéresser
          directement ou indirectement à d’autres affaires, sauf accord exprès,
          écrit et préalable de son employeur.
        </Text>
        {/* 5.2 in one piece: a list split across a page reads as two. */}
        <View wrap={false} style={{ marginTop: 8 }}>
          <Text style={{ fontWeight: 700, marginBottom: 1 }}>
            5.2 Discipline générale
          </Text>
          <Text>
            Le non-respect des éléments disciplinaires suivants peut être source
            de sanction :
          </Text>
          <Bullets
            columns={2}
            items={[
              "Absences répétées ;",
              "Indiscipline récurrente ou notoire ;",
              "Tentative de vol ;",
              "Obstacle à l’organisation interne du travail ;",
              "Mauvaise tenue récurrente ou notoire ;",
              "Non-respect du règlement intérieur ;",
              "Manque de performance lié à la quantité ou à la qualité du travail par rapport à la moyenne des travailleurs commis aux mêmes tâches ;",
              "Le respect de l’organisation du travail.",
            ]}
          />
        </View>

        {/* ---- Signatures: one block, never split ------------------------ */}
        <View wrap={false} style={{ marginTop: 60 }}>
          <Text>
            Fait en <B>{copiesInWords(s.copies)}</B> exemplaires originaux,{" "}
            <B>
              {s.city || BLANK}, le {numericDate(contract.startDate)}
            </B>
            .
          </Text>

          {/* The original's arrangement: the two parties side by side, the
              worker on the left and the employer on the right, and the
              inspection's visa centred beneath them. */}
          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              marginTop: 16,
            }}
          >
            <SignatureBlock
              align="left"
              title="Le travailleur"
              lines={[
                "Signature précédée de la mention manuscrite",
                <B key="lu">« Lu et approuvé »</B>,
              ]}
            />
            <SignatureBlock
              align="right"
              title="L’employeur"
              lines={[
                `Pour ${employer}`,
                // representative
                //   ? `${representative}${s.representativeTitle ? `, ${s.representativeTitle}` : ""}`
                //   : null,
              ]}
              stamp={assets.stamp}
              signature={assets.signature}
            />
          </View>

          <View style={{ alignItems: "center", marginTop: 14 }}>
            <SignatureBlock align="center" title="L’inspection du travail" />
          </View>
        </View>

        <Footer accent={accent} employer={employer} settings={s} />
      </Page>
    </Document>
  )
}

/* ==========================================================================
 * Pieces
 * ========================================================================== */

function B({ children }: { children: React.ReactNode }) {
  return <Text style={{ fontWeight: 700 }}>{children}</Text>
}

/** A bold uppercase lead-in: « ENTRE LES SOUSSIGNÉS : ». */
function Section({
  children,
  marginTop = 0,
}: {
  children: string
  marginTop?: number
}) {
  return (
    <Text
      minPresenceAhead={20}
      style={{
        fontSize: T.section,
        fontWeight: 700,
        textTransform: "uppercase",
        marginTop,
        marginBottom: 3,
      }}
    >
      {children}
    </Text>
  )
}

/** « Article 1 : OBJET DU CONTRAT », then its text, kept together. */
function Article({
  number,
  title,
  children,
}: {
  number: string
  title: string
  children: React.ReactNode
}) {
  return (
    <View wrap={false} style={{ marginTop: 10 }}>
      <Text style={{ fontWeight: 700, marginBottom: 2 }}>
        Article {number} : {title.toUpperCase()}
      </Text>
      <Text style={{ textAlign: "justify" }}>{children}</Text>
    </View>
  )
}

/**
 * The letterhead, or the firm's name set in type when there is none, on every
 * page. Fitted on both axes and set against the left margin, so a banner of
 * any proportion prints as drawn.
 */
function Header({
  assets,
  employer,
}: {
  assets: ContractAssets
  employer: string
}) {
  if (assets.letterhead) {
    const size = fit(assets.letterhead, CONTENT * 0.8, 52)
    return (
      <View fixed style={{ alignItems: "flex-start", marginBottom: 8 }}>
        <Image src={assets.letterhead.src} style={size} />
      </View>
    )
  }

  return (
    <View
      fixed
      style={{
        flexDirection: "row",
        alignItems: "center",
        marginBottom: 14,
        paddingBottom: 6,
        borderBottomWidth: 0.8,
        borderBottomColor: INK,
        borderBottomStyle: "solid",
      }}
    >
      {assets.logo ? (
        <Image
          src={assets.logo.src}
          style={{ ...fit(assets.logo, 150, 44), marginRight: 10 }}
        />
      ) : null}
      <Text style={{ fontWeight: 700, fontSize: 14 }}>{employer}</Text>
    </View>
  )
}

/** Label widths: the left column's labels are longer than the right's. */
const GRID_LABEL = { left: 124, right: 124 }

/**
 * L'identification du travailleur, in two columns of label / value pairs,
 * ruled between rows. Values are bold; a missing one is a dotted leader.
 */
function IdentityGrid({
  left,
  right,
  full,
}: {
  left: [string, string | null | undefined][]
  right: [string, string | null | undefined][]
  /** The long values — filiation, workplace — across both columns. */
  full: [string, string | null | undefined][]
}) {
  const row = (
    [label, value]: [string, string | null | undefined],
    labelWidth: number,
    ruled: boolean
  ) => {
    const empty = value === null || value === undefined || value === ""
    return (
      <View
        key={label}
        style={{
          flexDirection: "row",
          paddingVertical: 2,
          borderTopWidth: ruled ? 0.5 : 0,
          borderTopColor: HAIR,
          borderTopStyle: "solid",
        }}
      >
        <Text style={{ width: labelWidth, color: INK_SOFT }}>{label} :</Text>
        <Text style={{ flex: 1, fontWeight: empty ? 400 : 700 }}>
          {empty ? BLANK : value}
        </Text>
      </View>
    )
  }

  return (
    <View
      wrap={false}
      style={{
        borderTopWidth: 0.8,
        borderTopColor: INK,
        borderTopStyle: "solid",
        borderBottomWidth: 0.8,
        borderBottomColor: INK,
        borderBottomStyle: "solid",
        paddingVertical: 1,
      }}
    >
      <View style={{ flexDirection: "row" }}>
        <View style={{ flex: 1 }}>
          {left.map((entry, index) => row(entry, GRID_LABEL.left, index > 0))}
        </View>
        <View style={{ width: 16 }} />
        <View style={{ flex: 1 }}>
          {right.map((entry, index) => row(entry, GRID_LABEL.right, index > 0))}
        </View>
      </View>
      {full.map((entry) => row(entry, GRID_LABEL.left, true))}
    </View>
  )
}

function Bullets({
  items,
  columns = 1,
}: {
  items: React.ReactNode[]
  columns?: 1 | 2
}) {
  const half = Math.ceil(items.length / columns)
  const groups =
    columns === 2 ? [items.slice(0, half), items.slice(half)] : [items]

  return (
    // One block: a two-column list split across a page break reads as two
    // unrelated lists.
    <View style={{ flexDirection: "row", marginTop: 5 }} wrap={false}>
      {groups.map((group, g) => (
        <View
          key={g}
          style={{ flex: 1, marginRight: g < groups.length - 1 ? 14 : 0 }}
        >
          {group.map((item, index) => (
            <View
              key={index}
              style={{ flexDirection: "row", marginBottom: 1 }}
              wrap={false}
            >
              <Text style={{ width: 10 }}>•</Text>
              <Text style={{ flex: 1 }}>{item}</Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  )
}

/** Article 4's figures: label, dotted run, amount — as a pay clause reads. */
function PayLines({ rows }: { rows: [string, number | null][] }) {
  return (
    <View
      wrap={false}
      style={{ marginVertical: 4, marginLeft: 12, width: 270 }}
    >
      {rows.map(([label, amount]) => (
        <View
          key={label}
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            paddingVertical: 1.6,
            borderBottomWidth: 0.5,
            borderBottomColor: HAIR,
            borderBottomStyle: "solid",
          }}
        >
          <Text style={{ fontWeight: 700 }}>{label} :</Text>
          <Text style={{ fontWeight: 700 }}>
            {amount === null ? BLANK : fcfa(amount)}
          </Text>
        </View>
      ))}
    </View>
  )
}

const BLOCK_WIDTH = CONTENT * 0.42
const INK_BOX = { width: BLOCK_WIDTH, height: 90 }

/**
 * Un bloc de signature: a bold title, its mentions, then blank room for ink.
 * No frame — the original leaves the space open.
 *
 * The employer's block carries the cachet and the representative's signature
 * only when the firm has switched them on — the route fetches neither
 * otherwise. Each image is fitted to the ink box on both axes and centred on
 * it; the signature is drawn over the cachet, the way ink lands on paper.
 */
function SignatureBlock({
  align,
  title,
  lines = [],
  stamp,
  signature,
}: {
  align: "left" | "right" | "center"
  title: string
  lines?: React.ReactNode[]
  stamp?: FittedImage | null
  signature?: FittedImage | null
}) {
  const textAlign = align
  const alignItems =
    align === "left" ? "flex-start" : align === "right" ? "flex-end" : "center"

  const placed = (image: FittedImage, maxWidth: number, maxHeight: number) => {
    const size = fit(image, maxWidth, maxHeight)
    return {
      position: "absolute" as const,
      left: (INK_BOX.width - size.width) / 2,
      top: (INK_BOX.height - size.height) / 2,
      ...size,
    }
  }

  return (
    <View style={{ width: BLOCK_WIDTH, alignItems }}>
      <Text
        style={{
          fontWeight: 700,
          textTransform: "uppercase",
          textAlign,
          marginBottom: 2,
        }}
      >
        {title}
      </Text>
      {lines.filter(Boolean).map((line, index) => (
        <Text key={index} style={{ textAlign }}>
          {line}
        </Text>
      ))}

      <View
        style={{
          ...INK_BOX,
          position: "relative",
          marginTop: 6,
          marginBottom: 4,
        }}
      >
        {stamp ? (
          <Image
            src={stamp.src}
            style={placed(stamp, INK_BOX.width * 0.85, INK_BOX.height * 0.85)}
          />
        ) : null}
        {signature ? (
          <Image
            src={signature.src}
            style={placed(
              signature,
              INK_BOX.width * 0.85,
              INK_BOX.height * 0.8
            )}
          />
        ) : null}
      </View>
    </View>
  )
}

/**
 * Le pied de page: a band in the firm's colour, white Montserrat, the legal
 * identity on two centred lines — the original's footer, set from settings.
 * The page count appears only when the contract has overflowed one page.
 */
function Footer({
  accent,
  employer,
  settings: s,
}: {
  accent: string
  employer: string
  settings: ContractDocument["settings"]
}) {
  const part = (label: string, value: string, first: boolean) => (
    <Text key={label}>
      {first ? "" : "  "}
      <Text style={{ fontWeight: 700 }}>{label} : </Text>
      {value}
    </Text>
  )
  const legal = [
    s.rccm ? part("RCCM", s.rccm, false) : null,
    s.ninea ? part("NINEA", s.ninea, false) : null,
  ]
  const contact = [
    s.phone ? part("Contact", s.phone, true) : null,
    s.address ? part("Adresse", s.address, !s.phone) : null,
  ].filter(Boolean)

  const line = {
    fontFamily: DOC_DISPLAY,
    fontSize: T.footer,
    color: "#ffffff",
    textAlign: "center" as const,
  }

  return (
    <View
      fixed
      style={{
        position: "absolute",
        bottom: 18,
        left: PAGE.paddingX,
        right: PAGE.paddingX,
        backgroundColor: accent,
        paddingVertical: 5,
        paddingHorizontal: 10,
      }}
    >
      <Text style={line}>
        {employer}
        {legal}
      </Text>
      {contact.length ? <Text style={line}>{contact}</Text> : null}
      <Text
        style={{ ...line, position: "absolute", right: 8, bottom: 6 }}
        render={({ pageNumber, totalPages }) =>
          totalPages > 1 ? `${pageNumber}/${totalPages}` : ""
        }
      />
    </View>
  )
}
