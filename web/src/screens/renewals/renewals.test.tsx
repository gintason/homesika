import { fireEvent, screen, waitFor, within } from "@testing-library/react";

import type { RenewalRow } from "../../lib/types";
import { mockFetch } from "../../test/fetch";
import { ORG_ID, renderOrgScreen } from "../../test/render";
import { Renewals } from "./Renewals";

const BASE = `/api/v1/orgs/${ORG_ID}`;
const row = (o: Partial<RenewalRow> = {}): RenewalRow => ({
  lease: "le1",
  tenant: "te1",
  tenant_name: "Amina Bello",
  tenant_phone: "+2348031110001",
  unit: "A1",
  property: "Palm Court",
  end_date: "2026-11-14",
  days_left: 30,
  rent_amount: "1200000.00",
  rent_frequency: "annual",
  currency: "NGN",
  owed: "0.00",
  days_overdue: 0,
  charges_due_12m: 1,
  paid_on_time_12m: 1,
  paid_late_or_unpaid_12m: 0,
  suggestion: "ready",
  last_notice_at: null,
  ...o,
});

describe("Renewals", () => {
  it("lists leases ending soon with rule-based suggestions; the manager edits and sends the AI draft", async () => {
    const DRAFT =
      "Hello Amina, your lease for A1, Palm Court ends on 14 November 2026. We'd be glad to renew at NGN 1,320,000.00 per year.";
    const m = mockFetch({
      [`GET ${BASE}/renewals/`]: {
        body: [
          row(),
          row({
            lease: "le2",
            tenant_name: "Chidi Okafor",
            owed: "600000.00",
            days_overdue: 150,
            suggestion: "review",
            charges_due_12m: 7,
            paid_on_time_12m: 0,
          }),
        ],
      },
      [`POST ${BASE}/leases/le1/renewal-draft/`]: {
        body: { message: DRAFT, written_by: "ai" },
      },
      [`POST ${BASE}/leases/le1/renewal-notices/`]: {
        status: 201,
        body: { id: "n1" },
      },
    });
    renderOrgScreen(<Renewals />, { path: "renewals", url: "renewals" });
    const table = await screen.findByRole("table", { name: "Renewals" });
    expect(within(table).getByText("Ready to renew")).toBeInTheDocument();
    expect(within(table).getByText("Review first")).toBeInTheDocument();
    expect(within(table).getByText("₦600,000.00")).toBeInTheDocument();
    expect(within(table).getByText("0 of 7 paid on time")).toBeInTheDocument();
    expect(m.find("GET", `${BASE}/renewals/`)[0]!.search.get("days")).toBe(
      "90",
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Write renewal notice: Amina Bello" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Renewal notice to Amina Bello",
    });
    const send = within(dialog).getByRole("button", { name: "Send to tenant" });
    expect(send).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Renewal rent per period/), {
      target: { value: "1320000" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Draft with AI" }),
    );
    const box = within(dialog).getByLabelText(/^Message/);
    await waitFor(() => expect(box).toHaveValue(DRAFT));
    expect(
      m.find("POST", `${BASE}/leases/le1/renewal-draft/`)[0]!.body,
    ).toEqual({ proposed_rent: "1320000.00" });
    expect(
      within(dialog).getByText(/Drafted by AI. Check the dates/),
    ).toBeInTheDocument();
    fireEvent.change(box, { target: { value: `${DRAFT} Thank you.` } });
    fireEvent.click(send);
    await waitFor(() =>
      expect(
        m.find("POST", `${BASE}/leases/le1/renewal-notices/`),
      ).toHaveLength(1),
    );
    expect(
      m.find("POST", `${BASE}/leases/le1/renewal-notices/`)[0]!.body,
    ).toEqual({
      message: `${DRAFT} Thank you.`,
      proposed_rent: "1320000.00",
      drafted_by_ai: true,
    });
  });

  it("an agent sees renewals but can't send notices", async () => {
    mockFetch({ [`GET ${BASE}/renewals/`]: { body: [row()] } });
    renderOrgScreen(<Renewals />, {
      path: "renewals",
      url: "renewals",
      role: "agent",
    });
    expect(await screen.findByText("Amina Bello")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Write renewal notice/ }),
    ).toBeNull();
  });
});
