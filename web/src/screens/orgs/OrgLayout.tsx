import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Outlet, useNavigate, useParams } from "react-router";

import {
  AppShell,
  Banner,
  EmptyState,
  ButtonLink,
  LoadingBlock,
  type IconName,
  type NavItem,
} from "../../components";
import { fmt, strings } from "../../i18n";
import { api, errorText } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { lastOrg, makeOrgContext, OrgContext, useMyOrgs } from "../../lib/org";
import type { Capability } from "../../lib/permissions";
import { orgKey } from "../../lib/queries";
import type { Conversation, Paginated } from "../../lib/types";
import { AssistantPanel } from "../assistant/AssistantPanel";

const S = strings.nav.sections;

const NAV: Array<{
  path: string;
  label: string;
  cap: Capability;
  icon: IconName;
  section: string;
}> = [
  {
    path: "dashboard",
    label: strings.nav.dashboard,
    cap: "org.view",
    icon: "dashboard",
    section: S.overview,
  },
  {
    path: "inbox",
    label: strings.nav.inbox,
    cap: "inbox.view",
    icon: "inbox",
    section: S.overview,
  },
  {
    path: "properties",
    label: strings.nav.properties,
    cap: "property.view",
    icon: "building",
    section: S.rentals,
  },
  {
    path: "tenants",
    label: strings.nav.tenants,
    cap: "tenant.view",
    icon: "users",
    section: S.rentals,
  },
  {
    path: "leases",
    label: strings.nav.leases,
    cap: "tenant.view",
    icon: "lease",
    section: S.rentals,
  },
  {
    path: "renewals",
    label: strings.nav.renewals,
    cap: "tenant.view",
    icon: "renew",
    section: S.rentals,
  },
  {
    path: "repairs",
    label: strings.nav.repairs,
    cap: "maintenance.view",
    icon: "wrench",
    section: S.rentals,
  },
  {
    path: "charges",
    label: strings.nav.charges,
    cap: "tenant.view",
    icon: "receipt",
    section: S.money,
  },
  {
    path: "arrears",
    label: strings.nav.arrears,
    cap: "tenant.view",
    icon: "clock",
    section: S.money,
  },
  {
    path: "payments",
    label: strings.nav.payments,
    cap: "payment.view",
    icon: "wallet",
    section: S.money,
  },
  {
    path: "payment-links",
    label: strings.nav.paymentLinks,
    cap: "payment.view",
    icon: "link",
    section: S.money,
  },
  {
    path: "expenses",
    label: strings.nav.expenses,
    cap: "expense.view",
    icon: "expense",
    section: S.money,
  },
  {
    path: "estates",
    label: strings.nav.estates,
    cap: "estate.view",
    icon: "estate",
    section: S.estates,
  },
  {
    path: "security",
    label: strings.nav.security,
    cap: "security.view",
    icon: "shield",
    section: S.estates,
  },
  {
    path: "gate",
    label: strings.nav.gate,
    cap: "gate.verify",
    icon: "gate",
    section: S.estates,
  },
  {
    path: "listings",
    label: strings.nav.listings,
    cap: "listing.view",
    icon: "tag",
    section: S.lettings,
  },
  {
    path: "leads",
    label: strings.nav.leads,
    cap: "listing.view",
    icon: "target",
    section: S.lettings,
  },
  {
    path: "viewings",
    label: strings.nav.viewings,
    cap: "listing.view",
    icon: "calendar",
    section: S.lettings,
  },
  {
    path: "statement",
    label: strings.nav.statement,
    cap: "report.view",
    icon: "report",
    section: S.reports,
  },
  {
    path: "income-expenditure",
    label: strings.nav.incomeExpenditure,
    cap: "report.view",
    icon: "scale",
    section: S.reports,
  },
  {
    path: "analytics",
    label: strings.nav.analytics,
    cap: "report.view",
    icon: "chart",
    section: S.reports,
  },
  {
    path: "settings",
    label: strings.nav.settings,
    cap: "org.view",
    icon: "settings",
    section: S.account,
  },
];

const ESCALATED_POLL_MS = 60_000;

/** Conversations with an open escalation, for the Inbox nav badge ("20+" past one page). */
function useEscalatedCount(
  orgId: string,
  enabled: boolean,
): string | undefined {
  const q = useQuery({
    queryKey: orgKey(orgId, "/conversations/", "escalated-count"),
    queryFn: ({ signal }) =>
      api<Paginated<Conversation>>(`/orgs/${orgId}/conversations/`, {
        query: { escalated: 1, page_size: 20 },
        signal,
      }),
    enabled,
    refetchInterval: ESCALATED_POLL_MS,
  });
  if (!q.data) return undefined;
  const n = q.data.results.length;
  if (n === 0) return undefined;
  return q.data.next ? `${n}+` : String(n);
}

/** Resolves /orgs/:orgId against my organizations and provides OrgContext + the app shell. */
export function OrgLayout() {
  const { orgId = "" } = useParams();
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const { data: orgs, error, isLoading, refetch } = useMyOrgs();

  const ctx = useMemo(() => {
    const org = orgs?.find((o) => o.id === orgId);
    return org && orgs ? makeOrgContext(org, orgs) : null;
  }, [orgs, orgId]);

  useEffect(() => {
    if (ctx) lastOrg.set(ctx.org.id);
  }, [ctx]);

  const [assistantOpen, setAssistantOpen] = useState(false);
  const escalated = useEscalatedCount(orgId, Boolean(ctx?.can("inbox.view")));

  if (isLoading) {
    return (
      <div className="mx-auto max-w-[1120px] px-5 py-8">
        <LoadingBlock />
      </div>
    );
  }
  if (error || !orgs) {
    return (
      <div className="mx-auto max-w-md px-5 py-16">
        <Banner
          tone="error"
          title={strings.errors.loadFailed}
          onRetry={() => void refetch()}
        >
          {errorText(error)}
        </Banner>
      </div>
    );
  }
  if (!ctx) {
    return (
      <div className="mx-auto max-w-xl px-5 py-16">
        <EmptyState
          title={strings.errors.notFound}
          body={strings.orgs.notFound}
          action={<ButtonLink to="/">{strings.notFound.home}</ButtonLink>}
        />
      </div>
    );
  }

  const nav: NavItem[] = NAV.filter((n) => ctx.can(n.cap)).map((n) => ({
    to: `${ctx.base}/${n.path}`,
    label: n.label,
    icon: n.icon,
    section: n.section,
    ...(n.path === "inbox" && escalated
      ? {
          badge: escalated,
          badgeLabel: fmt(strings.nav.inboxCount, { count: escalated }),
        }
      : {}),
  }));

  return (
    <OrgContext.Provider value={ctx}>
      <AppShell
        nav={nav}
        orgs={orgs.map((o) => ({ id: o.id, name: o.name }))}
        currentOrgId={ctx.org.id}
        createOrgHref="/orgs/new"
        onSwitchOrg={(idOrHref) =>
          navigate(
            idOrHref.startsWith("/") ? idOrHref : `/orgs/${idOrHref}/dashboard`,
          )
        }
        userName={user ? `${user.first_name} ${user.last_name}`.trim() : ""}
        onSignOut={() => {
          void signOut().then(() => navigate("/signin", { replace: true }));
        }}
        onOpenAssistant={() => setAssistantOpen(true)}
      >
        <Outlet />
      </AppShell>
      <AssistantPanel
        open={assistantOpen}
        onClose={() => setAssistantOpen(false)}
      />
    </OrgContext.Provider>
  );
}
