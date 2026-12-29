"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { UnreadBadge, useUnreadChat } from "@/components/client/UnreadChat";
import HomeFeedback from "@/components/feedback/HomeFeedback";
import NewDocuments from "@/components/library/NewDocuments";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import type { MyFeedback } from "@/lib/feedback";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { mealDay } from "@/lib/meals";
import { loadTrainingOverview } from "@/lib/programApi";
import type { ClientProgram } from "@/lib/programs";
import { fetchStaffNames } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";
import { inLanguage } from "@/lib/workouts";

type Note = { id: string; eaten_at: string; meal_type: string; coach_feedback: string; reviewed_at: string | null };
type Hub = {
  clientId: string;
  team: { part: "pt" | "coach"; name: string }[];
  program: ClientProgram | null;
  mealPlan: { seen_at: string | null } | null;
  notes: Note[];
  feedback: MyFeedback | null;
  now: number;
};

const row = "flex min-h-14 items-center justify-between gap-3 py-2";

/** Everything between the client and their coaches. The conversation itself stays at /client/chat. */
export default function ClientCoachPage() {
  const router = useRouter();
  const { t, lang, date } = useI18n();
  const unread = useUnreadChat();
  const [hub, setHub] = useState<Hub | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    void (async () => {
      const { user, role } = await getCurrentUserRole();
      if (!alive) return;
      if (!user) return router.push("/client/login");
      if (role !== "client") return router.push("/client");
      const { data } = await supabase.from("clients").select("id, assigned_trainer_id, assigned_nutrition_coach_id").eq("profile_id", user.id).maybeSingle();
      if (!alive) return;
      const client = data as { id: string; assigned_trainer_id: string | null; assigned_nutrition_coach_id: string | null } | null;
      if (!client) return setError(t("client.noAccount"));
      const ids = [client.assigned_trainer_id, client.assigned_nutrition_coach_id].filter((x): x is string => Boolean(x));
      // Each part stands alone: one that cannot be read is left out, the rest still shows.
      const [names, overview, plan, notes, feedback] = await Promise.all([
        ids.length ? fetchStaffNames(ids) : new Map<string, string>(),
        loadTrainingOverview([client.id]),
        supabase.from("meal_plans").select("seen_at").eq("client_id", client.id).eq("status", "current").maybeSingle(),
        supabase.from("meals").select("id, eaten_at, meal_type, coach_feedback, reviewed_at").eq("client_id", client.id).not("coach_feedback", "is", null).order("reviewed_at", { ascending: false }).limit(3),
        supabase.rpc("my_feedback"),
      ]);
      if (!alive) return;
      const part = (id: string | null, as: "pt" | "coach") => (id ? [{ part: as, name: names.get(id) || "—" }] : []);
      setHub({
        clientId: client.id,
        team: [...part(client.assigned_trainer_id, "pt"), ...part(client.assigned_nutrition_coach_id, "coach")],
        program: overview.data[0]?.program || null,
        mealPlan: plan.error ? null : (plan.data as Hub["mealPlan"]),
        notes: notes.error ? [] : ((notes.data || []) as Note[]).filter((n) => n.coach_feedback?.trim()),
        feedback: feedback.error ? null : (feedback.data as MyFeedback | null),
        now: Date.now(),
      });
    })();
    return () => { alive = false; };
  }, [router, t]);

  return (
    <div>
      <PageTitle title={t("coach.title")} subtitle={t("coach.subtitle")} />
      {error ? <p className="rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-base text-rose-100">{error}</p> : !hub ? <PageSkeleton /> : (
        <div className="space-y-4">
          <section aria-label={t("home.team")} className="rounded-3xl border border-white/10 bg-fxa-surface p-4">
            {hub.team.length ? (
              <ul className="space-y-3">
                {hub.team.map((member) => (
                  <li key={member.part} className="flex items-center gap-3">
                    <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-yellow-400 text-base font-bold text-black">{member.name.split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase()}</span>
                    <span className="min-w-0"><span className="block truncate text-lg font-semibold text-white">{member.name}</span><span className="block text-sm text-zinc-300">{t(member.part === "pt" ? "home.pt" : "home.coach")}</span></span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-base leading-7 text-zinc-200">{t("coach.none")}</p>}
            <Link href="/client/chat" prefetch className="mt-4 flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-yellow-400 px-4 text-base font-bold text-black">
              {t("coach.openChat")}{unread ? <><UnreadBadge count={unread} /><span className="sr-only">{t("chat.openUnread", { count: unread })}</span></> : null}
            </Link>
          </section>

          <NewDocuments clientId={hub.clientId} />
          {hub.feedback ? <HomeFeedback data={hub.feedback} now={hub.now} /> : null}

          <section aria-labelledby="coach-plans" className="rounded-3xl border border-white/10 bg-fxa-surface px-4 py-3">
            <h2 id="coach-plans" className="text-base font-semibold text-white">{t("coach.plans")}</h2>
            <div className="mt-1 divide-y divide-white/[0.07]">
              <Link href="/client/workouts" prefetch className={row}>
                <span className="min-w-0"><span className="block text-sm text-zinc-300">{t("coach.training")}</span><span className="block font-semibold text-white">{hub.program ? inLanguage(lang, hub.program.title, hub.program.title_en) : t("coach.noProgram")}</span></span><span aria-hidden="true" className="text-yellow-300">→</span>
              </Link>
              <Link href={hub.mealPlan ? "/client/nutrition/plan" : "/client/nutrition"} prefetch className={row}>
                <span className="min-w-0"><span className="block text-sm text-zinc-300">{t("coach.nutrition")}</span><span className="block font-semibold text-white">{t(!hub.mealPlan ? "coach.noMealPlan" : hub.mealPlan.seen_at ? "mealPlan.mine" : "mealPlan.newForYou")}</span></span><span aria-hidden="true" className="text-yellow-300">→</span>
              </Link>
              <Link href="/client/library" prefetch className={row}><span className="font-semibold text-white">{t("coach.documents")}</span><span aria-hidden="true" className="text-yellow-300">→</span></Link>
            </div>
          </section>

          {hub.notes.length ? (
            <section aria-labelledby="coach-notes" className="rounded-3xl border border-white/10 bg-fxa-surface px-4 py-3">
              <h2 id="coach-notes" className="text-base font-semibold text-white">{t("coach.mealNotes")}</h2>
              <ul className="mt-1 divide-y divide-white/[0.07]">
                {hub.notes.map((note) => (
                  <li key={note.id}>
                    <Link href={`/client/nutrition?day=${mealDay(note)}`} className="block py-3">
                      <span className="block text-sm text-zinc-300">{t(`meal.type.${note.meal_type}` as MessageKey)} · {date(note.eaten_at, { weekday: "short", day: "numeric", month: "short" })}</span>
                      <span className="mt-0.5 line-clamp-3 block whitespace-pre-line text-base leading-6 text-white">{note.coach_feedback}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
