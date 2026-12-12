import type { ReactNode } from "react";

export function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-primary-200 bg-surface-card px-6 py-14 text-center">
      <span
        aria-hidden="true"
        className="mb-1 flex h-16 w-16 items-center justify-center rounded-xl bg-primary-50 ring-1 ring-primary-100"
      >
        <svg
          viewBox="0 0 48 48"
          className="h-9 w-9 text-primary-500"
          fill="none"
        >
          <path
            d="M8 22 24 9l16 13v17a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V22Z"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinejoin="round"
          />
          <path
            d="M19 41V29h10v12"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinejoin="round"
          />
          <path
            d="M30 9h8v8"
            stroke="#C4A35A"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <h2 className="font-display text-lg font-semibold tracking-tight text-ink-900">
        {title}
      </h2>
      {body && <p className="max-w-md text-[15px] text-ink-600">{body}</p>}
      {action}
    </div>
  );
}
