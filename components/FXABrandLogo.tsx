import { MARK, TAGLINE, WORD, WORD_UNDER } from "@/lib/brand";

/**
 * The official FxA logo in one colour, on any background. Set its height (or width) only; the
 * proportions are fixed. `wide` is for headers, `stacked` for cards, `mark` for small squares.
 */
export default function FXABrandLogo({ className = "h-8", variant = "wide" }: { className?: string; variant?: "wide" | "stacked" | "mark" }) {
  const box = { wide: "0 0 1400.4 217.1", stacked: "0 0 444 311", mark: "0 0 444 217.1" }[variant];
  return (
    <svg role="img" aria-label="FxA Fitness" viewBox={box} fill="currentColor" className={`block shrink-0 text-fxa-accent ${className}`}>
      {MARK.map((stroke) => <path key={stroke.d} d={stroke.d} />)}
      {variant === "wide" ? <path fillRule="evenodd" d={WORD + TAGLINE} /> : null}
      {variant === "stacked" ? <path fillRule="evenodd" transform={WORD_UNDER} d={WORD} /> : null}
    </svg>
  );
}
