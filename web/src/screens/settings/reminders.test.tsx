import { fireEvent, screen, waitFor, within } from "@testing-library/react";

import type { Lease } from "../../lib/types";
import { mockFetch } from "../../test/fetch";
import { ORG_ID, renderOrgScreen } from "../../test/render";
import { AddBill } from "../leases/AddBill";
import { ReminderPreviewButton } from "./ReminderPreview";

const BASE = `/api/v1/orgs/${ORG_ID}`;

describe("Bill reminders", () => {
  it("previews a sample reminder in standard and AI wording, and switches language", async () => {
    const m = mockFetch({
      [`GET ${BASE}/reminder-preview/`]: (req) => ({
        body: {
          sample: true,
          stage: req.search.get("stage"),
          language: req.search.get("language"),
          template:
            "Hi Ada, your rent and electricity bill of NGN 185,000.00 were due on 05 Dec and are now overdue.",
          ai:
            req.search.get("language") === "pcm"
              ? null
              : "Hi Ada, a gentle reminder... Pay: https://homesika.com/pay/HSK-SAMPLE",
        },
      }),
    });
    renderOrgScreen(<ReminderPreviewButton />, {
      path: "settings",
      url: "settings",
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview a reminder" }));

    expect(await screen.findByText(/a gentle reminder/)).toBeInTheDocument();
    expect(screen.getByText(/made-up tenant "Ada"/)).toBeInTheDocument();
    expect(m.calls[0]?.search.get("stage")).toBe("late_7");

    fireEvent.change(screen.getByLabelText("Language"), {
      target: { value: "pcm" },
    });
    expect(
      await screen.findByText(/AI wording isn't available right now/),
    ).toBeInTheDocument();
    expect(m.calls.at(-1)?.search.get("language")).toBe("pcm");
  });

  it("adds an electricity bill to a lease", async () => {
    const m = mockFetch({
      [`POST ${BASE}/charges/`]: { status: 201, body: {} },
    });
    renderOrgScreen(<AddBill lease={{ id: "le1" } as Lease} />, {
      path: "leases/le1",
      url: "leases/le1",
    });
    fireEvent.click(screen.getByRole("button", { name: "Add a bill" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a bill" }));
    expect(await screen.findByText(/Enter an amount/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Amount/), {
      target: { value: "15,000" },
    });
    fireEvent.change(screen.getByLabelText(/Due/), {
      target: { value: "2026-12-20" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a bill" }));
    await waitFor(() =>
      expect(m.find("POST", `${BASE}/charges/`)).toHaveLength(1),
    );
    const post = m.find("POST", `${BASE}/charges/`)[0]!;
    expect(post.body).toEqual({
      lease: "le1",
      kind: "electricity",
      description: "",
      amount: "15000.00",
      due_date: "2026-12-20",
    });
    expect(post.headers["Idempotency-Key"]).toBeTruthy();
  });
});
