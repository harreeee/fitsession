"use client";

const PATHS = {
  add: "M12 5v14M5 12h14",
  remove: "M5 12h14",
  swap: "M7 4 3.5 7.500 7 11M3.500 7.500H17M17 13l3.500 3.500L17 20M20.500 16.500H7",
  edit: "M4 20h4L19 9l-4-4L4 16v4ZM13 7l4 4",
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  copyDown: "M12 4v13M6.500 12 12 17.500 17.500 12M5 21h14",
};

/** A sign instead of words; `label` says it to a screen reader and on hover. */
export default function IconButton({ icon, label, onClick, disabled, active, tone = "plain" }: { icon: keyof typeof PATHS; label: string; onClick: () => void; disabled?: boolean; active?: boolean; tone?: "plain" | "gold" }) {
  return (
    <button type="button" aria-label={label} title={label} aria-expanded={active} disabled={disabled} onClick={onClick}
      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border disabled:opacity-30 ${active ? "border-yellow-400 bg-yellow-400 text-black" : tone === "gold" ? "border-yellow-400/60 text-yellow-300" : "border-white/20 text-zinc-200"}`}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true"><path d={PATHS[icon]} /></svg>
    </button>
  );
}
