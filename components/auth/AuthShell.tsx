"use client";

import { useState } from "react";
import LanguageToggle from "@/components/LanguageToggle";
import { MARK, WORD } from "@/lib/celebrate";
import { useI18n } from "@/lib/i18n";

/** Yellow field with the FxA mark, joined to the black panel that holds the form.
 *  The mark is cut from the same black as the panel: on a phone it stands on the
 *  panel, on a wide screen the stem of the A runs into it. */
export default function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col bg-fxa-ink text-white lg:grid lg:grid-cols-[57fr_43fr]">
      <section className="relative flex flex-col bg-fxa-accent px-5 pt-[max(16px,env(safe-area-inset-top))] text-fxa-ink lg:min-h-dvh lg:justify-between lg:py-10 lg:pl-10 lg:pr-0">
        <div className="flex items-start justify-between gap-4 lg:order-last lg:pr-10">
          <p lang="en" className="fxa-display text-[27px] !leading-[1.1] lg:text-[clamp(36px,3.6vw,56px)]">
            {/* Brand slogan: stays in English in both languages. */}
            Your work,
            <br />
            your balance
          </p>
          <div className="shrink-0 lg:hidden">
            <LanguageToggle inline />
          </div>
        </div>

        {/* The 1px overlap hides the seam between the mark and the panel. */}
        <div className="-mb-px mt-6 w-[min(100%,42dvh)] sm:mx-auto lg:-mr-px lg:mb-0 lg:mt-0 lg:w-[min(100%,125dvh)] lg:self-end">
          <svg viewBox="0 0 444 217" role="img" aria-label="FxA Fitness" className="block w-full">
            {MARK.map((stroke) => (
              <path key={stroke.d} d={stroke.d} fill="currentColor" />
            ))}
          </svg>
          <svg viewBox="544 0 857 137" aria-hidden="true" className="mt-[7%] hidden w-[40%] lg:block">
            <path d={WORD} fill="currentColor" />
          </svg>
        </div>
      </section>

      <section className="relative flex flex-1 flex-col px-5 pb-[max(20px,env(safe-area-inset-bottom))] pt-8 lg:px-14 lg:py-10">
        <div className="hidden justify-end lg:flex">
          <LanguageToggle inline />
        </div>
        <div className="mx-auto w-full max-w-[400px] lg:my-auto">{children}</div>
        <p className="mx-auto mt-10 w-full max-w-[400px] text-xs text-zinc-400 lg:mt-0">
          © 2026 FxA Fitness. Designed by HarryDang.
        </p>
      </section>
    </main>
  );
}

export function AuthTitle({ children }: { children: React.ReactNode }) {
  return <h1 className="fxa-display text-[44px] lg:text-[52px]">{children}</h1>;
}

const INPUT =
  "h-[52px] w-full rounded-lg border border-zinc-600 bg-fxa-surface px-4 text-base text-white outline-none placeholder:text-zinc-500 focus:border-fxa-accent focus-visible:outline-none focus:ring-1 focus:ring-fxa-accent";

export function AuthField({
  label,
  hint,
  type = "text",
  ...input
}: { label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const { t } = useI18n();
  const [shown, setShown] = useState(false);
  const secret = type === "password";
  const id = `auth-${input.name}`;

  return (
    <div className="mt-5">
      <label htmlFor={id} className="mb-2 block text-sm font-bold text-zinc-200">
        {label}
      </label>
      <div className="relative">
        <input
          {...input}
          id={id}
          type={secret && shown ? "text" : type}
          aria-describedby={hint ? `${id}-hint` : undefined}
          className={`${INPUT} ${secret ? "pr-20" : ""}`}
        />
        {secret ? (
          <button
            type="button"
            onClick={() => setShown(!shown)}
            aria-label={t(shown ? "auth.hidePassword" : "auth.showPassword")}
            className="absolute inset-y-1 right-1 min-w-16 rounded-md px-3 text-sm font-bold text-zinc-300 hover:text-white"
          >
            {t(shown ? "auth.hide" : "auth.show")}
          </button>
        ) : null}
      </div>
      {hint ? (
        <p id={`${id}-hint`} className="mt-2 text-sm text-zinc-400">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function AuthError({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="mt-5 border-l-4 border-red-500 py-1 pl-3 text-[15px] leading-6 text-red-200">
      {children}
    </p>
  );
}

export function AuthSubmit({ busy, children }: { busy: boolean; children: React.ReactNode }) {
  return (
    <button
      type="submit"
      disabled={busy}
      className="mt-6 h-14 w-full rounded-lg bg-fxa-accent text-base font-black text-fxa-ink transition-colors hover:bg-yellow-300 focus-visible:!outline-white disabled:opacity-60"
    >
      {children}
    </button>
  );
}
