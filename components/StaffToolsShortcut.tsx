"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

const OWN_LINK = ["/admin", "/trainer/scan", "/work", "/nutrition", "/staff"];

export default function StaffToolsShortcut() {
  const pathname = usePathname();
  const { t } = useI18n();
  const [show, setShow] = useState(false);

  useEffect(() => {
    let active = true;

    void supabase.auth.getUser().then(async ({ data }) => {
      if (!active || !data.user) return;
      const { data: profile } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", data.user.id)
        .maybeSingle();

      if (!active) return;
      setShow(
        ["admin", "manager", "trainer", "nutrition_coach"].includes(
          String(profile?.role || ""),
        ),
      );
    });

    return () => {
      active = false;
    };
  }, []);

  if (!show) return null;

  // These screens carry their own link to Staff Tools; floating here it covered their buttons.
  if (OWN_LINK.includes(pathname)) return null;
  // On phones it would cover names and tabs of the coaching screens; Home in the bottom bar has it.
  const place = pathname.startsWith("/coaching") || pathname === "/trainer/today" || pathname === "/trainer/my-fitness" ? "hidden md:block " : "";

  return (
    <Link
      href="/staff"
      className={`${place}fixed right-4 top-4 z-[110] rounded-xl border border-yellow-400/40 bg-black/85 px-3 py-2 text-xs font-bold uppercase tracking-wide text-yellow-400 shadow-xl backdrop-blur-md transition hover:bg-yellow-400 hover:text-black`}
    >
      {t("nav.staffTools")}
    </Link>
  );
}
