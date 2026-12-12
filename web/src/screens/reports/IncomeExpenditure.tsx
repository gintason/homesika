import { useState } from "react";

import {
  Banner,
  Button,
  Card,
  PageHeader,
  Select,
  StatCard,
  TextField,
} from "../../components";
import { fmt, strings } from "../../i18n";
import { apiBlob, errorText } from "../../lib/api";
import { currentMonth } from "../../lib/dates";
import { saveBlob } from "../../lib/download";
import { formatMoney, isPositive } from "../../lib/money";
import { useOrg } from "../../lib/org";
import { useOrgQuery } from "../../lib/queries";
import type {
  Estate,
  IncomeExpenditure as Report,
  Paginated,
  Property,
} from "../../lib/types";
import { QueryState } from "../shared";

const t = strings.incomeExpenditure;
type Kind = "month" | "quarter" | "year";

function lastMonth(): string {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function IncomeExpenditure() {
  const { org } = useOrg();
  const year = new Date().getFullYear();
  const [kind, setKind] = useState<Kind>("month");
  const [month, setMonth] = useState(lastMonth());
  const [quarter, setQuarter] = useState(
    `${year}-Q${Math.floor(new Date().getMonth() / 3) || 1}`,
  );
  const [yr, setYr] = useState(String(year));
  const [scope, setScope] = useState("");
  const period = kind === "month" ? month : kind === "quarter" ? quarter : yr;
  const valid = kind === "month" ? /^\d{4}-\d{2}$/.test(month) : true;
  const estates = useOrgQuery<Paginated<Estate>>("/estates/");
  const properties = useOrgQuery<Property[]>("/properties/");
  const [scopeKind, scopeId] = scope.split(":");
  const query = {
    period,
    ...(scopeKind === "estate" ? { estate: scopeId } : {}),
    ...(scopeKind === "property" ? { property: scopeId } : {}),
  };
  const q = useOrgQuery<Report>("/income-expenditure/", query, {
    enabled: valid,
  });
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const estateProps = new Set(
    (estates.data?.results ?? []).map((e) => e.property),
  );
  const scopes = [
    ...(estates.data?.results ?? []).map((e) => ({
      value: `estate:${e.id}`,
      label: fmt(t.estatePrefix, { name: e.name }),
    })),
    ...(properties.data ?? [])
      .filter((p) => !estateProps.has(p.id))
      .map((p) => ({
        value: `property:${p.id}`,
        label: fmt(t.propertyPrefix, { name: p.name }),
      })),
  ];
  const years = [year, year - 1, year - 2].map(String);
  const quarters = years.flatMap((y) => [4, 3, 2, 1].map((n) => `${y}-Q${n}`));

  const downloadCsv = async () => {
    setDownloading(true);
    setDownloadError(null);
    try {
      const { blob, filename } = await apiBlob(
        `/orgs/${org.id}/income-expenditure/`,
        { query: { ...query, export: "csv" } },
      );
      saveBlob(blob, filename ?? `income-expenditure-${period}.csv`);
    } catch (err) {
      setDownloadError(errorText(err));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <>
      <PageHeader
        title={t.title}
        description={t.intro}
        actions={
          <Button
            variant="secondary"
            onClick={() => void downloadCsv()}
            loading={downloading}
            disabled={!valid}
          >
            {t.downloadCsv}
          </Button>
        }
      />
      <fieldset className="mb-6 grid gap-4 sm:grid-cols-3 lg:max-w-3xl">
        <legend className="sr-only">{strings.common.filters}</legend>
        <Select
          label={t.periodKind}
          value={kind}
          onChange={(e) => setKind(e.target.value as Kind)}
          options={(["month", "quarter", "year"] as const).map((k) => ({
            value: k,
            label: t.kinds[k],
          }))}
        />
        {kind === "month" && (
          <TextField
            label={t.month}
            type="month"
            value={month}
            max={currentMonth()}
            onChange={(e) => setMonth(e.target.value)}
          />
        )}
        {kind === "quarter" && (
          <Select
            label={t.quarter}
            value={quarter}
            onChange={(e) => setQuarter(e.target.value)}
            options={quarters.map((x) => ({
              value: x,
              label: x.replace("-", " "),
            }))}
          />
        )}
        {kind === "year" && (
          <Select
            label={t.year}
            value={yr}
            onChange={(e) => setYr(e.target.value)}
            options={years.map((y) => ({ value: y, label: y }))}
          />
        )}
        <Select
          label={t.scope}
          value={scope}
          onChange={(e) => setScope(e.target.value)}
          placeholder={t.everything}
          options={scopes}
        />
      </fieldset>
      {downloadError && (
        <Banner tone="error" className="mb-4">
          {downloadError}
        </Banner>
      )}
      <QueryState {...q} isLoading={q.isLoading || q.isPending}>
        {(r) => <ReportView r={r} />}
      </QueryState>
    </>
  );
}

function ReportView({ r }: { r: Report }) {
  const ccy = r.currency;
  const surplus = !r.surplus.startsWith("-");
  const quiet = !isPositive(r.total_income) && !isPositive(r.total_expenditure);
  return (
    <div className="space-y-6">
      <h2 className="font-display text-xl font-semibold text-ink-900">
        {r.scope ?? r.organization} · {r.period.label}
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard
          label={t.totalIncome}
          value={formatMoney(r.total_income, ccy)}
          tone="success"
          detail={fmt(t.previous, {
            amount: formatMoney(r.previous.total_income, ccy),
          })}
        />
        <StatCard
          label={t.totalExpenditure}
          value={formatMoney(r.total_expenditure, ccy)}
          detail={fmt(t.previous, {
            amount: formatMoney(r.previous.total_expenditure, ccy),
          })}
        />
        <StatCard
          label={surplus ? t.surplus : t.deficit}
          value={formatMoney(surplus ? r.surplus : r.surplus.slice(1), ccy)}
          tone={surplus ? "default" : "danger"}
          detail={
            r.collection_rate !== null
              ? fmt(t.collectionRate, { rate: r.collection_rate })
              : undefined
          }
        />
      </div>
      {quiet ? (
        <Card>
          <p className="text-ink-700">{t.nothing}</p>
        </Card>
      ) : (
        <>
          <Card title={t.commentary} className="space-y-3">
            <p className="text-ink-900">{r.commentary.summary}</p>
            <Points title={t.highlights} items={r.commentary.highlights} />
            <Points title={t.watch} items={r.commentary.watch} />
            <p className="text-xs text-ink-600">
              {r.commentary.written_by === "ai" ? t.byAi : t.byTemplate}
            </p>
          </Card>
          <div className="grid gap-6 lg:grid-cols-2">
            <Lines
              caption={t.income}
              rows={r.income}
              total={r.total_income}
              totalLabel={t.totalIncome}
              ccy={ccy}
            />
            <Lines
              caption={t.expenditure}
              rows={r.expenditure}
              total={r.total_expenditure}
              totalLabel={t.totalExpenditure}
              ccy={ccy}
            />
          </div>
          <p className="text-ink-700">
            {t.owed}: <strong>{formatMoney(r.outstanding_at_end, ccy)}</strong>
          </p>
        </>
      )}
    </div>
  );
}

function Points({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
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

function Lines({
  caption,
  rows,
  total,
  totalLabel,
  ccy,
}: {
  caption: string;
  rows: Record<string, string>;
  total: string;
  totalLabel: string;
  ccy: string;
}) {
  const entries = Object.entries(rows);
  return (
    <Card>
      <table className="w-full text-left">
        <caption className="mb-2 text-left font-display text-lg font-semibold text-ink-900">
          {caption}
        </caption>
        <tbody>
          {entries.length === 0 ? (
            <tr>
              <td className="py-1 text-ink-600">{t.none}</td>
            </tr>
          ) : (
            entries.map(([k, v]) => (
              <tr key={k} className="border-b border-surface-line">
                <th scope="row" className="py-2 font-normal text-ink-800">
                  {k}
                </th>
                <td className="py-2 text-right tabular-nums">
                  {formatMoney(v, ccy)}
                </td>
              </tr>
            ))
          )}
          <tr>
            <th scope="row" className="pt-2 font-semibold text-ink-900">
              {totalLabel}
            </th>
            <td className="pt-2 text-right font-semibold tabular-nums">
              {formatMoney(total, ccy)}
            </td>
          </tr>
        </tbody>
      </table>
    </Card>
  );
}
