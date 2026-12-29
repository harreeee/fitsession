"use client";

import { pausedAccount } from "@/lib/clientStatus";
import PausedAccount from "@/components/client/PausedAccount";
import { UnreadBadge, UnreadChatProvider, useUnreadChat } from "@/components/client/UnreadChat";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { supabase } from "@/lib/supabaseClient";
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import FXABrandLogo from "@/components/FXABrandLogo";
import LanguageToggle from "@/components/LanguageToggle";
import { useI18n, type MessageKey } from "@/lib/i18n";

// Pages that sign people in or run full screen keep their own layout.
const BARE_PATHS = ["/client/login", "/client/activate", "/client/forgot"];

type NavItem = { href: string; label: MessageKey; icon: string; match: (path: string, tab: string | null) => boolean };

const NAV: NavItem[] = [
  { href: "/client", label: "nav.today", icon: "M3.75 10.5 12 3.75l8.25 6.75v8.25a1.5 1.5 0 0 1-1.5 1.5h-13.5a1.5 1.5 0 0 1-1.5-1.5V10.5Z", match: (p, tab) => p === "/client" && tab !== "account" },
  { href: "/client/workouts", label: "nav.training", icon: "M4 9v6M8 7v10M16 7v10M20 9v6M8 12h8", match: (p) => p.startsWith("/client/workouts") || p.startsWith("/client/history") || p.startsWith("/client/book") },
  { href: "/client/nutrition", label: "nav.nutrition", icon: "M7 3v8a2 2 0 0 0 2 2v8M11 3v8M15.5 21V3c2.5 1.5 3.5 4 3.5 7.5S18 15 15.5 15", match: (p) => p.startsWith("/client/nutrition") || p.startsWith("/client/library") },
  { href: "/client/progress", label: "nav.progress", icon: "M4 19h16M6 15l4-5 3 3 5-7", match: (p) => p.startsWith("/client/progress") || p.startsWith("/client/goals") },
  { href: "/client/coach", label: "nav.coach", icon: "M4 5.5h16v11H10l-4.5 3.5V16.500H4zM8 9.5h8M8 12.500h5", match: (p) => p.startsWith("/client/coach") || p.startsWith("/client/chat") || p.startsWith("/client/survey") },
];

function BottomNav() {
  const pathname = usePathname();
  const tab = useSearchParams().get("tab");
  const { t } = useI18n();
  const unread = useUnreadChat();
  return (
    <nav aria-label="Client" className="fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.07] bg-fxa-ink/95 pb-[max(10px,env(safe-area-inset-bottom))] backdrop-blur-xl">
      <div className="mx-auto grid max-w-xl grid-cols-5 gap-1 px-2 pt-2">
        {NAV.map((item) => {
          const active = item.match(pathname, tab);
          return (
            <Link
              key={item.href}
              href={item.href}
              prefetch
              aria-current={active ? "page" : undefined}
              className={`relative flex min-h-[60px] flex-col items-center justify-center gap-1 rounded-2xl text-[11px] font-medium transition-colors ${
                active ? "bg-yellow-400/[0.10] text-yellow-400" : "text-zinc-500 active:text-zinc-300"
              }`}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6" aria-hidden="true">
                <path d={item.icon} />
              </svg>
              {item.href === "/client/coach" && unread ? <span className="absolute right-[calc(50%-24px)] top-1.5"><UnreadBadge count={unread} /><span className="sr-only">{t("chat.openUnread", { count: unread })}</span></span> : null}
              {t(item.label)}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

export const PHOTO_CHANGED = "fxa-client-photo";

/** Own photo, or initials, leading to the account. Loaded once: this frame stays while pages change. */
function ProfileLink() {
  const { t } = useI18n();
  const pathname = usePathname();
  const tab = useSearchParams().get("tab");
  const account = tab === "account" || pathname.startsWith("/client/membership");
  const [me, setMe] = useState<{ name: string; url: string }>({ name: "", url: "" });
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const { user, role } = await getCurrentUserRole();
      if (!user || role !== "client") return;
      const { data } = await supabase.from("profiles").select("full_name, profile_photo_path").eq("id", user.id).maybeSingle();
      const row = data as { full_name: string | null; profile_photo_path: string | null } | null;
      const path = row?.profile_photo_path?.trim();
      const signed = path ? (await supabase.storage.from("profile-photos").createSignedUrl(path, 60 * 60 * 24)).data?.signedUrl : "";
      if (alive) setMe({ name: row?.full_name || "", url: signed ? `${signed}${signed.includes("?") ? "&" : "?"}v=${Date.now()}` : "" });
    };
    void load();
    const again = () => void load();
    window.addEventListener(PHOTO_CHANGED, again);
    return () => { alive = false; window.removeEventListener(PHOTO_CHANGED, again); };
  }, []);
  const initials = me.name.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  return (
    <Link href="/client?tab=account" prefetch aria-label={t("nav.account")} aria-current={account ? "page" : undefined} className="flex h-12 w-12 items-center justify-center">
      <span className={`flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border-2 bg-zinc-800 text-xs font-bold text-white ${account ? "border-yellow-400" : "border-white/25"}`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- short-lived private link */}
        {me.url ? <img src={me.url} alt="" className="h-full w-full object-cover" /> : initials || (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="h-5 w-5" aria-hidden="true"><path d="M12 11.5a3.25 3.25 0 1 0 0-6.5 3.25 3.25 0 0 0 0 6.5ZM5 20c.7-4.1 3.1-6.15 7-6.15S18.3 15.9 19 20" /></svg>
        )}
      </span>
    </Link>
  );
}

/** Header and bottom navigation shared by every signed-in client page, so moving
 *  between pages only swaps the content in the middle. */
export default function ClientChrome({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { t } = useI18n();
  const bare = BARE_PATHS.some((path) => pathname.startsWith(path));
  const [paused, setPaused] = useState<{ since: string | null } | null>(null);
  // A client paused while the app was open. The database has already closed their data.
  useEffect(() => {
    if (bare) return;
    let alive = true;
    void pausedAccount().then((state) => { if (alive) setPaused(state); });
    return () => { alive = false; };
  }, [bare, pathname]);
  if (bare) return <>{children}</>;
  if (paused) return <PausedAccount since={paused.since} />;

  return (
    <UnreadChatProvider enabled>
    <div className="min-h-screen bg-fxa-ink text-white">
      <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-fxa-ink/90 pt-[max(10px,env(safe-area-inset-top))] backdrop-blur-xl">
        <div className="mx-auto flex max-w-xl items-center justify-between px-4 pb-2">
          <Link href="/client" className="flex min-h-12 items-center" aria-label={t("nav.today")}>
            <FXABrandLogo className="h-[18px] min-[350px]:h-[22px] min-[400px]:h-6 sm:h-[30px]" />
          </Link>
          <div className="-mr-1.5 flex items-center">
            <LanguageToggle inline />
            <Link href="/client?qr=1" prefetch aria-label={t("today.showQr")} className="flex h-12 w-12 items-center justify-center text-yellow-300">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" className="h-7 w-7" aria-hidden="true"><path d="M4 4h6v6H4V4Zm10 0h6v6h-6V4ZM4 14h6v6H4v-6Zm10 0h2v2h-2zm4 0h2v2h-2zm-4 4h2v2h-2zm4 0h2v2h-2z" /></svg>
            </Link>
            <Suspense fallback={<span className="h-12 w-12" />}><ProfileLink /></Suspense>
          </div>
        </div>
      </header>
      <div key={pathname} className="fxa-page mx-auto max-w-xl px-4 pb-36 pt-5">{children}</div>
      <Suspense fallback={null}>
        <BottomNav />
      </Suspense>
    </div>
    </UnreadChatProvider>
  );
}
