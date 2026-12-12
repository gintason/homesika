import type { ReactNode } from "react";

import { Icon, Logo, OfflineBanner, type IconName } from "../../components";
import { strings } from "../../i18n";

const POINTS: Array<{ icon: IconName; text: string }> = [
  { icon: "wallet", text: strings.auth.brandPoint1 },
  { icon: "estate", text: strings.auth.brandPoint2 },
  { icon: "sparkles", text: strings.auth.brandPoint3 },
];

/** Sign-in, sign-up and PIN screens: the form on the right, the brand panel on the left (wide screens). */
export function AuthLayout({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-surface-background lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      {/* Brand panel */}
      <aside className="relative hidden overflow-hidden bg-gradient-to-br from-primary-700 via-primary-800 to-primary-900 p-12 text-white lg:flex lg:flex-col">
        <div
          aria-hidden="true"
          className="absolute -right-[96px] -top-[96px] h-[360px] w-[360px] rounded-full bg-sky-400/20 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="absolute -bottom-[128px] -left-[64px] h-[320px] w-[320px] rounded-full bg-gold-400/15 blur-3xl"
        />
        <Logo inverse className="relative" />
        <div className="relative mt-auto max-w-md">
          <span
            aria-hidden="true"
            className="mb-6 block h-1 w-12 rounded-full bg-gradient-to-r from-gold-300 to-gold-500"
          />
          <p className="font-display text-3xl font-bold leading-tight tracking-tight">
            {strings.auth.brandHeadline}
          </p>
          <ul className="mt-8 space-y-4">
            {POINTS.map((p) => (
              <li
                key={p.text}
                className="flex items-start gap-3 text-[15px] text-primary-100"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10 text-sky-200">
                  <Icon name={p.icon} className="h-[18px] w-[18px]" />
                </span>
                <span className="pt-1.5">{p.text}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative mt-12 text-xs text-primary-300">
          © {new Date().getFullYear()} {strings.app.name}
        </p>
      </aside>

      {/* Form */}
      <div className="flex min-h-screen flex-col">
        <header className="bg-primary-800 px-5 py-3 lg:hidden">
          <Logo inverse />
        </header>
        <main className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center space-y-4 px-5 py-10">
          <OfflineBanner />
          <div className="rounded-xl border border-surface-line bg-surface-card p-6 shadow-md sm:p-8">
            <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
              {title}
            </h1>
            {intro && <p className="mt-2 text-[15px] text-ink-600">{intro}</p>}
            <div className="mt-6">{children}</div>
          </div>
          <p className="text-center text-sm text-ink-600">
            {strings.app.tagline}
          </p>
        </main>
      </div>
    </div>
  );
}
