"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import LanguageToggle from "@/components/LanguageToggle";
import ClientEmail from "@/components/ClientEmail";
import TrainerNav from "@/components/TrainerNav";
import ChatThread from "@/components/chat/ChatThread";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import type { InboxRow } from "@/lib/chat";
import { useI18n } from "@/lib/i18n";
import { fetchClientNames } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";
import { useCoachingAccess } from "@/lib/useCoachingAccess";

export default function StaffChatPage() {
  const access = useCoachingAccess();
  const router = useRouter();
  const { t } = useI18n();
  const { clientId } = useParams<{ clientId: string }>();
  const [name, setName] = useState("");
  // "ask": this coach is the client's PT and has not joined yet.
  const [state, setState] = useState<"loading" | "open" | "ask">("loading");
  const [meal] = useState(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("meal")));
  const [mine, setMine] = useState(false);

  useEffect(() => {
    if (!access.ready) return;
    void fetchClientNames([clientId]).then((names) => setName(names.get(clientId) || ""));
    void Promise.all([supabase.rpc("chat_inbox"), supabase.from("clients").select("assigned_trainer_id, assigned_nutrition_coach_id").eq("id", clientId).maybeSingle()]).then(([inbox, client]) => {
      const row = ((inbox.data || []) as InboxRow[]).find((r) => r.client_id === clientId);
      const own = client.data as { assigned_trainer_id: string | null; assigned_nutrition_coach_id: string | null } | null;
      setMine(own?.assigned_trainer_id === access.userId && own?.assigned_nutrition_coach_id !== access.userId);
      setState(row && !row.joined ? "ask" : "open");
    });
  }, [access.ready, access.userId, clientId]);

  async function setJoined(joined: boolean) {
    const { error } = await supabase.rpc("chat_set_joined", { p_client_id: clientId, p_joined: joined });
    if (error) return;
    if (joined) setState("open");
    else router.push("/coaching/chat");
  }

  return (
    <main className="min-h-screen bg-black px-3 pb-28 pt-5 text-white md:p-5">
      <div className="mx-auto max-w-xl md:max-w-3xl">
        {access.role === "admin" || access.role === "manager" ? null : <TrainerNav active="Today" />}
        <div className="flex items-center justify-between"><Link href="/coaching/chat" className="inline-flex min-h-11 items-center text-sm font-semibold text-yellow-300">← {t("chat.all")}</Link><LanguageToggle inline /></div>
        <PageTitle title={name || t("common.client")} />
        <div className="-mt-4 mb-3"><ClientEmail id={clientId} className="text-zinc-300" /></div>
        {!access.ready || !access.userId || state === "loading" ? <PageSkeleton /> : state === "ask" ? (
          <section className="rounded-2xl border border-white/20 bg-[#121212] p-5">
            <p className="text-base leading-7 text-zinc-100">{t("chat.joinHint", { name: name || t("common.client") })}</p>
            <button type="button" onClick={() => void setJoined(true)} className="mt-4 min-h-12 w-full rounded-xl bg-yellow-400 text-base font-bold text-black sm:w-auto sm:px-8">{t("chat.join")}</button>
          </section>
        ) : <ChatThread clientId={clientId} userId={access.userId} viewer="staff" replyToMeal={meal} onLeave={mine && access.role !== "admin" ? () => void setJoined(false) : undefined} />}
      </div>
    </main>
  );
}
