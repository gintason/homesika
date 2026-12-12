import { useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router";

import { strings } from "../i18n";
import { OfflineBanner } from "./Banner";
import { cx } from "./cx";
import { Icon, type IconName } from "./Icon";
import { Logo } from "./Logo";

export interface NavItem {
  to: string;
  label: string;
  icon?: IconName;
  /** Items with the same section are grouped under its heading, in order of first appearance. */
  section?: string;
  /** A short count shown after the label, e.g. "3". */
  badge?: string;
  /** What the badge means, for screen readers, e.g. "3 need a person". */
  badgeLabel?: string;
}

export interface OrgOption {
  id: string;
  name: string;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "H";
}

function OrgSwitcher({
  orgs,
  currentOrgId,
  onSwitch,
  id,
}: {
  orgs: OrgOption[];
  currentOrgId: string;
  /** Called with an org id, or "__new" when "Create another organization" is chosen. */
  onSwitch: (id: string) => void;
  id: string;
}) {
  const current = orgs.find((o) => o.id === currentOrgId);
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-2 block px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-primary-200"
      >
        {strings.orgs.switcher}
      </label>
      <div className="relative">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md bg-gradient-to-br from-gold-300 to-gold-500 font-display text-xs font-bold text-primary-900"
        >
          {initials(current?.name ?? "")}
        </span>
        <select
          id={id}
          value={currentOrgId}
          onChange={(e) => onSwitch(e.target.value)}
          className="block h-12 w-full cursor-pointer appearance-none truncate rounded-lg border border-white/10 bg-white/[0.06] pl-12 pr-9 text-sm font-semibold text-white transition-colors hover:bg-white/10 focus:border-sky-300"
        >
          {orgs.map((o) => (
            <option key={o.id} value={o.id} className="text-ink-900">
              {o.name}
            </option>
          ))}
          <option value="__new" className="text-ink-900">
            + {strings.orgs.createNew}
          </option>
        </select>
        <Icon
          name="chevronDown"
          className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-primary-200"
        />
      </div>
    </div>
  );
}

function groupBySection(
  items: NavItem[],
): Array<{ section?: string; items: NavItem[] }> {
  const groups: Array<{ section?: string; items: NavItem[] }> = [];
  for (const item of items) {
    const group = groups.find((g) => g.section === item.section);
    if (group) group.items.push(item);
    else groups.push({ section: item.section, items: [item] });
  }
  return groups;
}

function NavList({
  items,
  onNavigate,
}: {
  items: NavItem[];
  onNavigate?: () => void;
}) {
  return (
    <div className="space-y-5">
      {groupBySection(items).map((group, gi) => (
        <div key={group.section ?? `g${gi}`}>
          {group.section && (
            <p className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-primary-300">
              {group.section}
            </p>
          )}
          <ul className="space-y-0.5">
            {group.items.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    cx(
                      "group relative flex min-h-[40px] items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors duration-fast",
                      isActive
                        ? "bg-white/[0.12] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]"
                        : "text-primary-100 hover:bg-white/[0.06] hover:text-white",
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive && (
                        <span
                          aria-hidden="true"
                          className="absolute -left-4 top-2 bottom-2 w-1 rounded-r-full bg-gold-400"
                        />
                      )}
                      {item.icon && (
                        <Icon
                          name={item.icon}
                          className={cx(
                            "h-[18px] w-[18px]",
                            isActive
                              ? "text-sky-300"
                              : "text-primary-300 group-hover:text-sky-200",
                          )}
                        />
                      )}
                      <span className="truncate">{item.label}</span>
                      {item.badge && (
                        <>
                          <span
                            aria-hidden="true"
                            className="ml-auto rounded-pill bg-gold-400 px-2 py-[1px] text-[11px] font-bold text-primary-900"
                          >
                            {item.badge}
                          </span>
                          <span className="sr-only">
                            , {item.badgeLabel ?? item.badge}
                          </span>
                        </>
                      )}
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/**
 * Staff layout. Wide screens: a navy sidebar (org switcher, grouped navigation, account) beside a
 * light work area with a slim top bar. Phones: a navy top bar with a Menu button that opens the same
 * navigation as a full-height panel.
 */
export function AppShell({
  nav,
  orgs,
  currentOrgId,
  onSwitchOrg,
  createOrgHref,
  userName,
  onSignOut,
  onOpenAssistant,
  children,
}: {
  nav: NavItem[];
  orgs: OrgOption[];
  currentOrgId: string;
  /** Called with the chosen org id, or with createOrgHref when "create another" is chosen. */
  onSwitchOrg: (idOrHref: string) => void;
  createOrgHref: string;
  userName: string;
  onSignOut: () => void;
  /** Shows an "Ask Homesika" button that opens the assistant panel. */
  onOpenAssistant?: () => void;
  children: ReactNode;
}) {
  const location = useLocation();
  // The menu belongs to the page it was opened on, so it closes by itself after any navigation.
  const [menuPath, setMenuPath] = useState<string | null>(null);
  const menuOpen = menuPath === location.pathname;
  const setMenuOpen = (open: boolean) =>
    setMenuPath(open ? location.pathname : null);
  const currentOrg = orgs.find((o) => o.id === currentOrgId);

  const account = (
    <div className="flex items-center gap-3 rounded-lg px-2 py-2">
      <span
        aria-hidden="true"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-sky-300 font-display text-xs font-bold text-primary-900"
      >
        {initials(userName)}
      </span>
      <p className="min-w-0 flex-1 truncate text-sm font-medium text-white">
        {userName}
      </p>
      <button
        type="button"
        onClick={onSignOut}
        className="flex h-9 items-center gap-1.5 rounded-md px-2 text-xs font-semibold text-primary-100 hover:bg-white/10 hover:text-white"
      >
        <Icon name="logout" className="h-4 w-4" />
        {strings.auth.signOut}
      </button>
    </div>
  );

  const sidebar = (idSuffix: string, onNavigate?: () => void) => (
    <div className="flex min-h-full flex-col gap-5 px-4 pb-4 pt-2 [&>*]:shrink-0">
      <OrgSwitcher
        id={`org-switcher-${idSuffix}`}
        orgs={orgs}
        currentOrgId={currentOrgId}
        onSwitch={(id) => onSwitchOrg(id === "__new" ? createOrgHref : id)}
      />
      {onOpenAssistant && (
        <button
          type="button"
          onClick={() => {
            onNavigate?.();
            onOpenAssistant();
          }}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-sky-600 to-primary-500 px-3 text-sm font-semibold text-white shadow-md transition hover:brightness-110"
        >
          <Icon name="sparkles" className="h-[18px] w-[18px]" />
          {strings.assistant.open}
        </button>
      )}
      <nav aria-label={strings.nav.main}>
        <NavList items={nav} onNavigate={onNavigate} />
      </nav>
      <div className="mt-auto border-t border-white/10 pt-3">{account}</div>
    </div>
  );

  return (
    <div className="min-h-screen bg-surface-background lg:flex">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-white focus:px-4 focus:py-3"
      >
        {strings.app.skipToContent}
      </a>

      {/* Desktop sidebar */}
      <aside className="hidden w-[264px] shrink-0 bg-gradient-to-b from-primary-800 to-primary-900 lg:block">
        <div className="sticky top-0 flex h-screen flex-col">
          <div className="flex h-16 items-center px-5">
            <Logo inverse />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-color:rgba(255,255,255,0.15)_transparent] [scrollbar-width:thin]">
            {sidebar("desktop")}
          </div>
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex h-16 items-center justify-between bg-primary-800 px-4 lg:hidden">
        <Logo inverse />
        <button
          type="button"
          aria-expanded={menuOpen}
          aria-controls="mobile-menu"
          onClick={() => setMenuOpen(!menuOpen)}
          className="flex min-h-touch min-w-touch items-center gap-2 rounded-md px-3 text-sm font-semibold text-white hover:bg-white/10"
        >
          <Icon name={menuOpen ? "close" : "menu"} />
          {menuOpen ? strings.nav.closeMenu : strings.nav.menu}
        </button>
      </header>
      {menuOpen && (
        <div
          id="mobile-menu"
          className="fixed inset-x-0 bottom-0 top-16 z-30 overflow-y-auto bg-gradient-to-b from-primary-800 to-primary-900 pt-4 lg:hidden"
        >
          {sidebar("mobile", () => setMenuOpen(false))}
        </div>
      )}

      <div className="min-w-0 flex-1">
        {/* Desktop top bar: where you are */}
        <div className="sticky top-0 z-20 hidden h-16 items-center justify-between border-b border-surface-line bg-white/85 px-8 backdrop-blur lg:flex">
          <p className="flex items-center gap-2 text-sm text-ink-600">
            <Icon name="building" className="h-4 w-4 text-primary-400" />
            <span className="font-semibold text-ink-900">
              {currentOrg?.name}
            </span>
          </p>
        </div>
        <div className="mx-auto max-w-[1200px] space-y-4 px-5 py-6 md:px-8 md:py-8">
          <OfflineBanner />
          <main id="main" tabIndex={-1} className="focus:outline-none">
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
