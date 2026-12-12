import { strings } from "../i18n";
import { cx } from "./cx";

/** The house mark (cut from brand/homesika-logo.jpg) with the wordmark. */
export function Logo({
  className,
  withName = true,
  inverse = false,
}: {
  className?: string;
  withName?: boolean;
  inverse?: boolean;
}) {
  return (
    <span className={cx("inline-flex items-center gap-2.5", className)}>
      <img
        src="/homesika-mark.png"
        alt={withName ? "" : strings.app.name}
        width={36}
        height={36}
        className="h-9 w-9 rounded-lg bg-white object-contain p-0.5 shadow-sm"
      />
      {withName && (
        <span className="leading-tight">
          <span
            className={cx(
              "block font-display text-lg font-bold tracking-tight",
              inverse ? "text-white" : "text-primary-800",
            )}
          >
            {strings.app.name}
          </span>
          <span
            className={cx(
              "block text-[10px] font-medium uppercase tracking-[0.12em]",
              inverse ? "text-gold-300" : "text-gold-600",
            )}
          >
            {strings.app.brandLine}
          </span>
        </span>
      )}
    </span>
  );
}
