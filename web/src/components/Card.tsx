import type { HTMLAttributes, ReactNode } from "react";

import { cx } from "./cx";
import { Icon, type IconName } from "./Icon";

export function Card({
  title,
  actions,
  children,
  className,
  as: As = "section",
  ...rest
}: Omit<HTMLAttributes<HTMLElement>, "title"> & {
  title?: ReactNode;
  actions?: ReactNode;
  as?: "section" | "div" | "article";
}) {
  return (
    <As
      className={cx(
        "rounded-xl border border-surface-line bg-surface-card p-5 shadow-sm md:p-6",
        className,
      )}
      {...rest}
    >
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {title && (
            <h2 className="font-display text-base font-semibold tracking-tight text-ink-900">
              {title}
            </h2>
          )}
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </As>
  );
}

/** A key number, e.g. "Overdue rent: ₦450,000". */
export function StatCard({
  label,
  value,
  detail,
  tone = "default",
  icon,
  children,
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  tone?: "default" | "danger" | "success";
  icon?: IconName;
  children?: ReactNode;
}) {
  return (
    <div className="relative overflow-hidden rounded-xl border border-surface-line bg-surface-card p-5 shadow-sm">
      <span
        aria-hidden="true"
        className={cx(
          "absolute inset-x-0 top-0 h-1",
          tone === "danger"
            ? "bg-danger-500"
            : tone === "success"
              ? "bg-success-500"
              : "bg-gradient-to-r from-primary-500 to-sky-400",
        )}
      />
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-[0.06em] text-ink-600">
          {label}
        </p>
        {icon && (
          <span
            aria-hidden="true"
            className={cx(
              "flex h-9 w-9 items-center justify-center rounded-lg",
              tone === "danger"
                ? "bg-danger-50 text-danger-700"
                : tone === "success"
                  ? "bg-success-50 text-success-700"
                  : "bg-primary-50 text-primary-600",
            )}
          >
            <Icon name={icon} className="h-[18px] w-[18px]" />
          </span>
        )}
      </div>
      <p
        className={cx(
          "mt-2 font-display text-[28px] font-bold leading-9 tracking-tight",
          tone === "danger"
            ? "text-danger-700"
            : tone === "success"
              ? "text-success-700"
              : "text-ink-900",
        )}
      >
        {value}
      </p>
      {detail && <p className="mt-1 text-sm text-ink-600">{detail}</p>}
      {children}
    </div>
  );
}

/** Label/value pairs (details of a lease, payment, tenant...). */
export function DescriptionList({
  items,
}: {
  items: Array<{ label: string; value: ReactNode } | false | null>;
}) {
  return (
    <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
      {items.filter(Boolean).map((item) => {
        const { label, value } = item as { label: string; value: ReactNode };
        return (
          <div key={label}>
            <dt className="text-xs font-semibold uppercase tracking-[0.06em] text-ink-600">
              {label}
            </dt>
            <dd className="mt-1 break-words text-[15px] text-ink-900">
              {value === "" || value == null ? "—" : value}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
