// @vitest-environment jsdom
import * as React from "react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

import {
  EntityCombobox,
  rankOptions,
  type EntityOption,
} from "@/components/forms/entity-combobox"

/**
 * The register picker behind the employee, client, convention and category
 * fields. What is pinned: the list is filtered and ranked here, not by Base UI
 * (so the limit and the "+ N autres" footer are right), every typed word must
 * match, accents are optional, and a creatable field hands back the typed text
 * as a custom value — the conventions are an aid, never a closed list.
 */

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeAll(() => {
  globalThis.ResizeObserver ??= ResizeObserverStub as never
  Element.prototype.scrollIntoView ??= vi.fn() as never
})

afterEach(cleanup)

const PEOPLE: EntityOption[] = [
  { value: "e-1", label: "Fatou Diop", hint: "MAT-0001", keywords: "Cariste" },
  { value: "e-2", label: "Abdou Touré", hint: "MAT-0002" },
  { value: "e-3", label: "Awa Fall", hint: "MAT-0042" },
  { value: "e-4", label: "Moussa Diallo", hint: "MAT-0043" },
  { value: "e-5", label: "Aminata Diop", hint: "MAT-0044" },
  { value: "e-6", label: "Ibrahima Ndiaye", hint: "MAT-0045" },
  { value: "e-7", label: "Ousmane Diop", hint: "MAT-0046" },
]

function Harness({
  creatable = false,
  limit = 3,
}: {
  creatable?: boolean
  limit?: number
}) {
  const [value, setValue] = React.useState<EntityOption | null>(null)
  return (
    <>
      <EntityCombobox
        id="person"
        aria-label="Personne"
        value={value}
        onChange={setValue}
        options={PEOPLE}
        noun="employés"
        limit={limit}
        creatable={creatable}
        placeholder="Choisir…"
        searchPlaceholder="Nom ou matricule…"
      />
      <output data-testid="value">
        {value ? `${value.value}|${value.label}` : ""}
      </output>
    </>
  )
}

async function openSearch(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("combobox", { name: "Personne" }))
  await screen.findByRole("listbox")
  return screen.getByPlaceholderText("Nom ou matricule…")
}

describe("rankOptions", () => {
  it("puts a name that starts with the query before one that contains it", () => {
    const ranked = rankOptions(PEOPLE, "di").map((option) => option.label)
    // "Diop"/"Diallo" start a word, in the caller's order among equals;
    // "Ndiaye" only contains it, so it comes last.
    expect(ranked).toEqual([
      "Fatou Diop",
      "Moussa Diallo",
      "Aminata Diop",
      "Ousmane Diop",
      "Ibrahima Ndiaye",
    ])
    expect(rankOptions(PEOPLE, "aw").map((option) => option.label)[0]).toBe(
      "Awa Fall"
    )
  })

  it("needs every word, in any order, and ignores accents and case", () => {
    expect(
      rankOptions(PEOPLE, "diop aminata").map((option) => option.value)
    ).toEqual(["e-5"])
    expect(rankOptions(PEOPLE, "TOURE").map((option) => option.value)).toEqual([
      "e-2",
    ])
  })

  it("searches the hint and the keywords too", () => {
    expect(rankOptions(PEOPLE, "0042").map((option) => option.value)).toEqual([
      "e-3",
    ])
    expect(
      rankOptions(PEOPLE, "cariste").map((option) => option.value)
    ).toEqual(["e-1"])
  })
})

describe("EntityCombobox", () => {
  it("shows the first rows and says how many there are to search", async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await openSearch(user)

    expect(screen.getAllByRole("option")).toHaveLength(3)
    expect(
      screen.getByText("Tapez pour rechercher parmi les 7 employés")
    ).toBeTruthy()
  })

  it("limits the matches and counts the rest", async () => {
    const user = userEvent.setup()
    render(<Harness limit={2} />)
    await user.type(await openSearch(user), "diop")

    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2))
    expect(screen.getByText(/\+ 1 autre résultat/)).toBeTruthy()
  })

  it("hands back the picked option", async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.type(await openSearch(user), "0042")
    await user.click(await screen.findByRole("option", { name: /Awa Fall/ }))

    await waitFor(() =>
      expect(screen.getByTestId("value").textContent).toBe("e-3|Awa Fall")
    )
  })

  it("says so when nothing matches", async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.type(await openSearch(user), "zzzz")

    expect(
      await screen.findByText("Aucun résultat pour « zzzz ».")
    ).toBeTruthy()
  })

  it("offers the typed text as a value when the field is creatable", async () => {
    const user = userEvent.setup()
    render(<Harness creatable />)
    await user.type(await openSearch(user), "Agent polyvalent")
    await user.click(await screen.findByRole("option", { name: /Utiliser/ }))

    await waitFor(() =>
      expect(screen.getByTestId("value").textContent).toBe(
        "custom:Agent polyvalent|Agent polyvalent"
      )
    )
  })
})
