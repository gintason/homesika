import { fireEvent, screen, waitFor, within } from "@testing-library/react";

import type { IncomeExpenditure as Report } from "../../lib/types";
import { mockFetch } from "../../test/fetch";
import { ORG_ID, renderOrgScreen } from "../../test/render";
import { IncomeExpenditure } from "./IncomeExpenditure";

const BASE = `/api/v1/orgs/${ORG_ID}`;
const REPORT: Report = {
  organization: "Obi Properties",
  scope: "Palm Grove Estate",
  period: { start: "2026-07-01", end: "2026-09-30", label: "Q3 2026" },
  previous_period: { start: "2026-04-01", end: "2026-06-30" },
  currency: "NGN",
  income: { "Security levy": "450000.00", "Service charge": "120000.00" },
  expenditure: { Security: "300000.00", Utilities: "330000.00" },
  total_income: "570000.00",
  total_expenditure: "630000.00",
  surplus: "-60000.00",
  billed_in_period: "600000.00",
  billed_paid_so_far: "570000.00",
  collection_rate: 95,
  outstanding_at_end: "30000.00",
  previous: {
    total_income: "500000.00",
    total_expenditure: "400000.00",
    surplus: "100000.00",
  },
  commentary: {
    summary: "Q3 2026 ended in a deficit of ₦60,000.00.",
    highlights: ["Security levy brought in ₦450,000.00."],
    watch: ["₦30,000.00 is still owed."],
    written_by: "ai",
  },
};

describe("Income & expenditure", () => {
  it("shows the figures, a labelled AI commentary, and filters by period and estate", async () => {
    const m = mockFetch({
      [`GET ${BASE}/estates/`]: {
        body: {
          next: null,
          previous: null,
          results: [
            { id: "es1", name: "Palm Grove Estate", property: "pr-estate" },
          ],
        },
      },
      [`GET ${BASE}/properties/`]: {
        body: [
          { id: "pr-estate", name: "Palm Grove Estate" },
          { id: "pr1", name: "Palm Court" },
        ],
      },
      [`GET ${BASE}/income-expenditure/`]: { body: REPORT },
    });
    renderOrgScreen(<IncomeExpenditure />, {
      path: "income-expenditure",
      url: "income-expenditure",
    });
    expect(
      await screen.findByText("Palm Grove Estate · Q3 2026"),
    ).toBeInTheDocument();
    expect(screen.getByText("Deficit")).toBeInTheDocument();
    expect(screen.getByText("₦60,000.00")).toBeInTheDocument();
    expect(
      screen.getByText("Collected 95% of what fell due in the period"),
    ).toBeInTheDocument();
    const income = screen.getByRole("table", { name: "Income" });
    expect(
      within(income).getByRole("rowheader", { name: "Security levy" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Written by AI from the figures above/),
    ).toBeInTheDocument();
    // Estate property isn't listed twice.
    const scope = screen.getByLabelText("For");
    expect(
      within(scope)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual([
      "All properties and estates",
      "Estate: Palm Grove Estate",
      "Property: Palm Court",
    ]);
    fireEvent.change(screen.getByLabelText("Period"), {
      target: { value: "quarter" },
    });
    fireEvent.change(screen.getByLabelText("Quarter"), {
      target: { value: `${new Date().getFullYear()}-Q1` },
    });
    fireEvent.change(scope, { target: { value: "estate:es1" } });
    await waitFor(() => {
      const last = m.find("GET", `${BASE}/income-expenditure/`).at(-1)!;
      expect(last.search.get("period")).toBe(`${new Date().getFullYear()}-Q1`);
      expect(last.search.get("estate")).toBe("es1");
    });
  });
});
