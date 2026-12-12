import { useState } from "react";

import {
  Badge,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  LoadingBlock,
  TextArea,
  useToast,
  type BadgeTone,
} from "../../components";
import { fmt, strings } from "../../i18n";
import { api } from "../../lib/api";
import { formatDateTime } from "../../lib/dates";
import { useOrg } from "../../lib/org";
import { formatPhone } from "../../lib/phone";
import { useInvalidateOrg, useOrgQuery } from "../../lib/queries";
import type {
  Paginated,
  ReportUrgency,
  SecurityDigest,
  SecurityReport,
} from "../../lib/types";
import { actionError } from "../shared";

const t = strings.security;
const r = t.reports;
const POLL_MS = 15_000;
// Emergency red stays with the panic button: the most urgent report uses the ordinary danger tone.
const URGENCY_TONE: Record<ReportUrgency, BadgeTone> = {
  critical: "danger",
  high: "warning",
  medium: "info",
  low: "neutral",
};
const RANK: Record<ReportUrgency, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

/** Residents' non-emergency reports for the desk, most urgent first. */
export function ReportsSection({ estateId }: { estateId: string }) {
  const q = useOrgQuery<Paginated<SecurityReport>>(
    "/security-reports/",
    { status: "open", estate: estateId },
    { refetchInterval: POLL_MS },
  );
  const rows = [...(q.data?.results ?? [])].sort(
    (a, b) =>
      RANK[a.urgency] - RANK[b.urgency] ||
      b.created_at.localeCompare(a.created_at),
  );
  return (
    <section aria-labelledby="reports-heading" className="mt-8">
      <h2
        id="reports-heading"
        className="font-display text-lg font-semibold text-ink-900"
      >
        {r.title}
      </h2>
      <p className="mb-3 text-ink-600">{r.intro}</p>
      {q.error ? (
        <Banner
          tone="error"
          title={strings.errors.loadFailed}
          onRetry={() => void q.refetch()}
        />
      ) : q.isLoading ? (
        <LoadingBlock />
      ) : rows.length === 0 ? (
        <Card>
          <p className="text-ink-700">{r.none}</p>
        </Card>
      ) : (
        <ul className="space-y-3" aria-label={r.title}>
          {rows.map((x) => (
            <li key={x.id}>
              <ReportCard report={x} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ReportCard({ report }: { report: SecurityReport }) {
  return (
    <Card as="article">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h3 className="flex flex-wrap items-center gap-2 font-display text-base font-semibold text-ink-900">
            <span>{r.categories[report.category]}</span>
            <Badge tone={URGENCY_TONE[report.urgency]}>
              {r.urgency[report.urgency]}
            </Badge>
            {report.status === "acknowledged" && (
              <Badge tone="info">{r.statuses.acknowledged}</Badge>
            )}
          </h3>
          {report.danger_now && (
            <p className="font-semibold text-danger-700">{r.dangerNow}</p>
          )}
          {report.summary && (
            <p className="text-ink-900">
              {report.summary}{" "}
              <span className="text-xs text-ink-600">({r.readByAi})</span>
            </p>
          )}
          {report.recommended_action && (
            <p className="text-ink-800">
              {fmt(r.suggested, { action: report.recommended_action })}
            </p>
          )}
          <details className="text-ink-700">
            <summary className="cursor-pointer text-sm font-semibold">
              {r.theirWords}
            </summary>
            <p className="mt-1 whitespace-pre-wrap">{report.description}</p>
          </details>
          {report.where && (
            <p className="text-sm text-ink-700">
              {fmt(r.where, { where: report.where })}
            </p>
          )}
          <p className="text-sm text-ink-600">
            {fmt(r.from, {
              name: report.reporter_name || "—",
              phone: formatPhone(report.reporter_phone),
            })}
            {report.house ? ` · ${fmt(r.house, { house: report.house })}` : ""}{" "}
            · {formatDateTime(report.created_at)}
          </p>
        </div>
        <ReportActions report={report} />
      </div>
    </Card>
  );
}

type Act = "acknowledge" | "resolve" | "dismiss";

function ReportActions({ report }: { report: SecurityReport }) {
  const { org, can } = useOrg();
  const toast = useToast();
  const invalidate = useInvalidateOrg();
  const [act, setAct] = useState<Exclude<Act, "acknowledge"> | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!can("security.respond")) return null;

  const post = async (kind: Act, body: object = {}) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/orgs/${org.id}/security-reports/${report.id}/${kind}/`, {
        method: "POST",
        body,
      });
      await invalidate();
      toast.show(r.done);
      setAct(null);
    } catch (err) {
      const msg = actionError(err);
      setError(msg);
      if (kind === "acknowledge") toast.show(msg);
    } finally {
      setBusy(false);
    }
  };
  const open = (k: Exclude<Act, "acknowledge">) => {
    setNote("");
    setError(null);
    setAct(k);
  };
  const label = { resolve: r.resolve, dismiss: r.dismiss };
  return (
    <div className="flex flex-wrap gap-2">
      {report.status === "open" && (
        <Button onClick={() => void post("acknowledge")} loading={busy && !act}>
          {r.seen}
        </Button>
      )}
      <Button variant="secondary" onClick={() => open("resolve")}>
        {r.resolve}
      </Button>
      <Button variant="secondary" onClick={() => open("dismiss")}>
        {r.dismiss}
      </Button>
      <ConfirmDialog
        open={act !== null}
        onClose={() => setAct(null)}
        onConfirm={() => void (act && post(act, { note: note.trim() }))}
        title={act ? label[act] : ""}
        confirmLabel={act ? label[act] : ""}
        loading={busy}
        error={error}
        confirmDisabled={!note.trim()}
      >
        <TextArea
          label={r.note}
          hint={r.noteHint}
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </ConfirmDialog>
    </div>
  );
}

/** The week's security summary: counts from records; AI text only when every number in it checks out. */
export function DigestCard({ estateId }: { estateId: string }) {
  const q = useOrgQuery<SecurityDigest>("/alerts/digest/", {
    estate: estateId,
  });
  const d = q.data;
  if (!d || (d.facts.alerts === 0 && d.facts.reports === 0)) return null;
  const dg = t.digest;
  return (
    <Card title={dg.title} className="mt-8 space-y-3">
      <p className="text-ink-900">{d.summary}</p>
      <p className="text-sm text-ink-700">
        {fmt(dg.counts, {
          alerts: d.facts.alerts,
          falseAlarms: d.facts.false_alarms,
          reports: d.facts.reports,
          urgent: d.facts.reports_urgent,
        })}
      </p>
      {d.patterns.length > 0 && <List title={dg.patterns} items={d.patterns} />}
      {d.suggestions.length > 0 && (
        <List title={dg.suggestions} items={d.suggestions} />
      )}
      <p className="text-xs text-ink-600">
        {d.written_by === "ai" ? dg.byAi : dg.byTemplate}
      </p>
    </Card>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-ink-900">{title}</h3>
      <ul className="list-disc pl-5 text-ink-800">
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </div>
  );
}
