"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ChatThread from "@/components/chat/ChatThread";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

export default function ClientChatPage() {
  const router = useRouter();
  const { t } = useI18n();
  const [ids, setIds] = useState<{ clientId: string; userId: string } | null>(null);
  const [error, setError] = useState("");
  // Opened from a meal of the plan: the message starts with that meal.
  const [about] = useState(() => (typeof window === "undefined" ? "" : (new URLSearchParams(window.location.search).get("ask") || "").slice(0, 100)));

  useEffect(() => {
    let alive = true;
    void (async () => {
      const { user, role } = await getCurrentUserRole();
      if (!alive) return;
      if (!user || role !== "client") return router.push("/login");
      const { data } = await supabase.from("clients").select("id").eq("profile_id", user.id).maybeSingle();
      if (!alive) return;
      if (!data) return setError(t("client.noAccount"));
      setIds({ clientId: (data as { id: string }).id, userId: user.id });
    })();
    return () => { alive = false; };
  }, [router, t]);

  return (
    <div>
      <Link href="/client/coach" className="-mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-yellow-300">← {t("nav.coach")}</Link>
      <PageTitle title={t("chat.title")} />
      {error ? <p className="text-base text-rose-200">{error}</p> : ids ? <ChatThread {...ids} viewer="client" startText={about ? `${t("mealPlan.askStart", { meal: about })} ` : ""} /> : <PageSkeleton />}
    </div>
  );
}
