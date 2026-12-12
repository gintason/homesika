import { useState } from "react";
import { Link } from "react-router";

import {
  Badge,
  Banner,
  Button,
  DataTable,
  Dialog,
  MoneyInput,
  PageHeader,
  Select,
  TextArea,
  useToast,
  type BadgeTone,
} from "../../components";
import { fmt, strings } from "../../i18n";
import { api } from "../../lib/api";
import { formatDate } from "../../lib/dates";
import { formatMoney, isPositive, parseMoneyInput } from "../../lib/money";
import { useOrg } from "../../lib/org";
import { formatPhone } from "../../lib/phone";
import { useInvalidateOrg, useOrgQuery } from "../../lib/queries";
import type {
  RenewalDraft,
  RenewalRow,
  RenewalSuggestion,
  RentFrequency,
} from "../../lib/types";
import { actionError, linkClass } from "../shared";

const t = strings.renewals;
const TONE: Record<RenewalSuggestion, BadgeTone> = {
  ready: "success",
  talk_first: "warning",
  review: "danger",
};
const WINDOWS = ["30", "90", "180", "365"] as const;

export function Renewals() {
  const { base, can } = useOrg();
  const [days, setDays] = useState<(typeof WINDOWS)[number]>("90");
  const q = useOrgQuery<RenewalRow[]>("/renewals/", { days });
  const [writing, setWriting] = useState<RenewalRow | null>(null);
  return (
    <>
      <PageHeader title={t.title} description={t.intro} />
      <Select
        containerClassName="mb-4 w-full max-w-xs"
        label={t.window}
        value={days}
        options={WINDOWS.map((w) => ({ value: w, label: t.windows[w] }))}
        onChange={(e) => setDays(e.target.value as (typeof WINDOWS)[number])}
      />
      <DataTable
        caption={t.title}
        rows={q.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.lease}
        empty={{ title: t.empty }}
        columns={[
          {
            key: "tenant",
            header: t.tenant,
            cell: (r) => (
              <div>
                <Link to={`${base}/leases/${r.lease}`} className={linkClass}>
                  {r.tenant_name}
                </Link>
                <div className="text-sm text-ink-600">
                  {r.property} · {r.unit} ·{" "}
                  <a href={`tel:${r.tenant_phone}`} className={linkClass}>
                    {formatPhone(r.tenant_phone)}
                  </a>
                </div>
              </div>
            ),
          },
          {
            key: "ends",
            header: t.ends,
            cell: (r) => (
              <div>
                {formatDate(r.end_date)}
                <div className="text-sm text-ink-600">
                  {r.days_left >= 0
                    ? fmt(t.daysLeft, { count: r.days_left })
                    : fmt(t.ended, { count: -r.days_left })}
                </div>
              </div>
            ),
          },
          {
            key: "owes",
            header: t.owes,
            align: "right",
            cell: (r) =>
              isPositive(r.owed) ? (
                <strong>{formatMoney(r.owed, r.currency)}</strong>
              ) : (
                "—"
              ),
          },
          {
            key: "history",
            header: t.history,
            cell: (r) =>
              r.charges_due_12m
                ? fmt(t.historyValue, {
                    onTime: r.paid_on_time_12m,
                    total: r.charges_due_12m,
                  })
                : t.noHistory,
          },
          {
            key: "suggestion",
            header: t.suggestion,
            cell: (r) => (
              <div className="space-y-1">
                <Badge tone={TONE[r.suggestion]}>
                  {t.suggestions[r.suggestion]}
                </Badge>
                <p className="text-xs text-ink-600">
                  {t.suggestionHints[r.suggestion]}
                </p>
                {r.last_notice_at && (
                  <p className="text-xs text-ink-700">
                    {fmt(t.noticeSent, {
                      date: formatDate(r.last_notice_at.slice(0, 10)),
                    })}
                  </p>
                )}
              </div>
            ),
          },
          ...(can("lease.manage")
            ? [
                {
                  key: "actions",
                  header: strings.common.actions,
                  hideHeader: true,
                  cell: (r: RenewalRow) => (
                    <Button
                      variant="ghost"
                      onClick={() => setWriting(r)}
                      aria-label={`${t.draft}: ${r.tenant_name}`}
                    >
                      {t.draft}
                    </Button>
                  ),
                },
              ]
            : []),
        ]}
      />
      {writing && (
        <NoticeDialog row={writing} onClose={() => setWriting(null)} />
      )}
    </>
  );
}

/** The AI drafts; the manager reads, edits and sends. Nothing goes to the tenant without the click. */
function NoticeDialog({
  row,
  onClose,
}: {
  row: RenewalRow;
  onClose: () => void;
}) {
  const { org } = useOrg();
  const toast = useToast();
  const invalidate = useInvalidateOrg();
  const [rent, setRent] = useState("");
  const [message, setMessage] = useState("");
  const [by, setBy] = useState<RenewalDraft["written_by"] | null>(null);
  const [busy, setBusy] = useState<"draft" | "send" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const parsedRent = rent.trim() ? parseMoneyInput(rent) : null;
  const rentInvalid = rent.trim() !== "" && parsedRent === null;

  const draft = async () => {
    setBusy("draft");
    setError(null);
    try {
      const d = await api<RenewalDraft>(
        `/orgs/${org.id}/leases/${row.lease}/renewal-draft/`,
        {
          method: "POST",
          body: { proposed_rent: parsedRent },
        },
      );
      setMessage(d.message);
      setBy(d.written_by);
    } catch (err) {
      setError(actionError(err));
    } finally {
      setBusy(null);
    }
  };
  const send = async () => {
    setBusy("send");
    setError(null);
    try {
      await api(`/orgs/${org.id}/leases/${row.lease}/renewal-notices/`, {
        method: "POST",
        body: {
          message: message.trim(),
          proposed_rent: parsedRent,
          drafted_by_ai: by === "ai",
        },
      });
      await invalidate();
      toast.show(t.sent);
      onClose();
    } catch (err) {
      setError(actionError(err));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={fmt(t.dialogTitle, { name: row.tenant_name })}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {strings.common.cancel}
          </Button>
          <Button
            onClick={() => void send()}
            loading={busy === "send"}
            disabled={message.trim().length < 10 || rentInvalid}
          >
            {t.send}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {error && <Banner tone="error" title={error} />}
        <p className="text-ink-700">
          {formatMoney(row.rent_amount, row.currency)} ·{" "}
          {strings.leases.frequencies[row.rent_frequency as RentFrequency]} ·{" "}
          {t.ends} {formatDate(row.end_date)}
        </p>
        <MoneyInput
          label={t.proposedRent}
          hint={t.proposedRentHint}
          value={rent}
          onChange={setRent}
          error={rentInvalid ? strings.fields.amountInvalid : undefined}
        />
        <Button
          variant="secondary"
          onClick={() => void draft()}
          loading={busy === "draft"}
          disabled={rentInvalid}
        >
          {busy === "draft" ? t.drafting : t.makeDraft}
        </Button>
        <TextArea
          label={t.message}
          hint={t.messageHint}
          rows={6}
          maxLength={640}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        {by && (
          <p className="text-sm text-ink-600">
            {by === "ai" ? t.draftedByAi : t.draftedByTemplate}
          </p>
        )}
      </div>
    </Dialog>
  );
}
