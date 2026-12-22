import { addMonths, businessDate } from "../lib/businessTime";

type Props = {
  /** Which field these shortcuts fill. */
  kind: "start" | "expiry";
  /** Current start date (YYYY-MM-DD); expiry shortcuts count from it, or from today when empty. */
  startDate: string;
  onPick: (value: string) => void;
  disabled?: boolean;
};

const buttonClass =
  "rounded-lg border border-yellow-500/30 px-2.5 py-1 text-[11px] font-semibold text-yellow-300 transition hover:bg-yellow-400 hover:text-black disabled:opacity-50";

/** One-tap date shortcuts based on the current Toronto date (real time), not the device clock. */
export default function DateQuickPicks({ kind, startDate, onPick, disabled }: Props) {
  const today = businessDate();

  if (kind === "start") {
    return (
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" disabled={disabled} onClick={() => onPick(today)} className={buttonClass}>
          Today
        </button>
      </div>
    );
  }

  const base = startDate || today;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {[1, 3, 6, 12].map((months) => (
        <button
          key={months}
          type="button"
          disabled={disabled}
          onClick={() => onPick(addMonths(base, months))}
          className={buttonClass}
        >
          +{months} {months === 1 ? "month" : "months"}
        </button>
      ))}
    </div>
  );
}
