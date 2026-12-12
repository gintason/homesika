import { Link } from "react-router";

import {
  ButtonLink,
  Card,
  Icon,
  PageHeader,
  StatCard,
  type IconName,
} from "../../components";
import { fmt, strings } from "../../i18n";
import { useAuth } from "../../lib/auth";
import { formatMoney } from "../../lib/money";
import { useOrg } from "../../lib/org";
import { useOrgQuery } from "../../lib/queries";
import type {
  Dashboard as DashboardData,
  TenancyBriefing,
} from "../../lib/types";
import { QueryState } from "../shared";

const t = strings.dashboard;

function greeting(hour = new Date().getHours()): string {
  return hour < 12
    ? t.greetingMorning
    : hour < 17
      ? t.greetingAfternoon
      : t.greetingEvening;
}

function ActionTile({
  to,
  icon,
  label,
  hint,
  primary = false,
}: {
  to: string;
  icon: IconName;
  label: string;
  hint: string;
  primary?: boolean;
}) {
  return (
    <Link
      to={to}
      className={
        primary
          ? "group flex items-center gap-4 rounded-xl bg-gradient-to-br from-primary-600 to-primary-800 p-4 text-white shadow-md transition hover:shadow-lg"
          : "group flex items-center gap-4 rounded-xl border border-surface-line bg-surface-card p-4 shadow-sm transition hover:border-primary-200 hover:shadow-md"
      }
    >
      <span
        aria-hidden="true"
        className={
          primary
            ? "flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-white/15 text-white"
            : "flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary-50 text-primary-600"
        }
      >
        <Icon name={icon} />
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={
            primary
              ? "block text-sm font-semibold"
              : "block text-sm font-semibold text-ink-900"
          }
        >
          {label}
        </span>
        <span
          className={
            primary
              ? "block text-xs text-primary-100"
              : "block text-xs text-ink-600"
          }
        >
          {hint}
        </span>
      </span>
      <Icon
        name="arrowRight"
        className={
          primary
            ? "h-4 w-4 text-primary-100 transition group-hover:translate-x-0.5"
            : "h-4 w-4 text-ink-400 transition group-hover:translate-x-0.5 group-hover:text-primary-600"
        }
      />
    </Link>
  );
}

export function Dashboard() {
  const { org, base, can } = useOrg();
  const { user } = useAuth();
  const q = useOrgQuery<DashboardData>("/dashboard/");
  const name = user?.first_name?.trim();
  return (
    <>
      <PageHeader
        title={name ? `${greeting()}, ${name}` : t.title}
        description={fmt(t.subtitle, { org: org.name })}
        actions={
          can("payment.record") ? (
            <ButtonLink to={`${base}/payments/new`}>
              <Icon name="plus" className="h-4 w-4" />
              {t.recordPayment}
            </ButtonLink>
          ) : undefined
        }
      />
      <QueryState {...q}>
        {(d) => {
          const rate =
            d.units > 0 ? Math.round((d.occupied_units / d.units) * 100) : 0;
          return (
            <div className="space-y-8">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <StatCard
                  icon="clock"
                  label={t.overdue}
                  value={formatMoney(d.overdue_amount, d.currency)}
                  tone={d.overdue_charges > 0 ? "danger" : "default"}
                  detail={fmt(t.overdueCharges, { count: d.overdue_charges })}
                >
                  {can("tenant.view") && (
                    <Link
                      to={`${base}/arrears`}
                      className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-primary-600 hover:text-primary-800"
                    >
                      {t.seeArrears}
                      <Icon name="arrowRight" className="h-4 w-4" />
                    </Link>
                  )}
                </StatCard>
                <StatCard
                  icon="calendar"
                  label={t.dueSoon}
                  value={formatMoney(d.due_next_30_days, d.currency)}
                  detail={t.dueSoonHint}
                />
                <StatCard
                  icon="building"
                  label={t.occupancy}
                  value={fmt(t.occupancyValue, {
                    occupied: d.occupied_units,
                    total: d.units,
                  })}
                  detail={
                    d.units > 0 ? fmt(t.occupancyRate, { rate }) : t.noUnits
                  }
                >
                  {d.units > 0 && (
                    <div
                      className="mt-3 h-2 overflow-hidden rounded-full bg-surface-muted"
                      role="progressbar"
                      aria-label={t.occupancy}
                      aria-valuenow={rate}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-primary-500 to-sky-400"
                        style={{ width: `${rate}%` }}
                      />
                    </div>
                  )}
                </StatCard>
              </div>

              {d.units === 0 && can("property.manage") && <GettingStarted />}
              {can("payment.view") && d.units > 0 && <Briefing />}

              <section aria-labelledby="quick-actions">
                <h2
                  id="quick-actions"
                  className="mb-3 font-display text-base font-semibold tracking-tight text-ink-900"
                >
                  {t.quickActions}
                </h2>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {can("payment.record") && (
                    <ActionTile
                      primary
                      to={`${base}/payments/new`}
                      icon="wallet"
                      label={t.recordPayment}
                      hint={t.recordPaymentHint}
                    />
                  )}
                  {can("payment.link") && (
                    <ActionTile
                      to={`${base}/payment-links/new`}
                      icon="send"
                      label={t.sendLink}
                      hint={t.sendLinkHint}
                    />
                  )}
                  {can("property.manage") && (
                    <ActionTile
                      to={`${base}/properties/new`}
                      icon="building"
                      label={t.addProperty}
                      hint={t.addPropertyHint}
                    />
                  )}
                  {can("tenant.manage") && (
                    <ActionTile
                      to={`${base}/tenants/new`}
                      icon="users"
                      label={t.addTenant}
                      hint={t.addTenantHint}
                    />
                  )}
                </div>
              </section>
            </div>
          );
        }}
      </QueryState>
    </>
  );
}

function GettingStarted() {
  const { base } = useOrg();
  const steps: Array<{ label: string; to: string }> = [
    { label: t.stepProperty, to: `${base}/properties/new` },
    { label: t.stepTenant, to: `${base}/tenants/new` },
    { label: t.stepLease, to: `${base}/leases` },
  ];
  return (
    <Card className="border-primary-100 bg-gradient-to-br from-primary-50 to-white">
      <h2 className="font-display text-base font-semibold tracking-tight text-ink-900">
        {t.gettingStarted}
      </h2>
      <ol className="mt-4 grid gap-3 md:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.to}>
            <Link
              to={s.to}
              className="flex h-full items-start gap-3 rounded-lg bg-white p-4 shadow-sm ring-1 ring-surface-line transition hover:ring-primary-200"
            >
              <span
                aria-hidden="true"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gold-400 font-display text-sm font-bold text-primary-900"
              >
                {i + 1}
              </span>
              <span className="text-sm font-medium text-ink-800">
                {s.label}
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** The week's priorities: facts from records; AI text only when every number in it checks out. */
function Briefing() {
  const { base, can } = useOrg();
  const q = useOrgQuery<TenancyBriefing>("/tenancy-briefing/");
  if (!q.data) return null;
  const b = q.data;
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          {t.briefing}
          {b.written_by === "ai" && (
            <span className="inline-flex items-center gap-1 rounded-pill bg-sky-50 px-2 py-0.5 text-xs font-semibold text-sky-700">
              <Icon name="sparkles" className="h-3.5 w-3.5" />
              {t.aiLabel}
            </span>
          )}
        </span>
      }
      className="space-y-3"
    >
      <p className="text-[15px] leading-relaxed text-ink-900">{b.summary}</p>
      {b.priorities.length > 0 && (
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-ink-600">
            {t.priorities}
          </h3>
          <ol className="mt-2 space-y-2">
            {b.priorities.map((p, i) => (
              <li key={p} className="flex gap-3 text-sm text-ink-800">
                <span
                  aria-hidden="true"
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary-50 text-[11px] font-bold text-primary-700"
                >
                  {i + 1}
                </span>
                {p}
              </li>
            ))}
          </ol>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-surface-line pt-3">
        <p className="text-xs text-ink-600">
          {b.written_by === "ai" ? t.briefingByAi : t.briefingByTemplate}
        </p>
        {can("tenant.view") && (
          <Link
            to={`${base}/renewals`}
            className="inline-flex items-center gap-1 text-sm font-semibold text-primary-600 hover:text-primary-800"
          >
            {t.seeRenewals}
            <Icon name="arrowRight" className="h-4 w-4" />
          </Link>
        )}
      </div>
    </Card>
  );
}
