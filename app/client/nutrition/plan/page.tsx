"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import PlanView from "@/components/mealplan/PlanView";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { useI18n } from "@/lib/i18n";
import { isMissingPlans, loadMealPlans, type MealPlan } from "@/lib/mealPlans";
import { fetchStaffNames } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";

// The client's own meal plan, exactly as the coach sent it, and the earlier ones.
export default function ClientMealPlanPage() {
  const router = useRouter();
  const { t, date } = useI18n();
  const [plans, setPlans] = useState<MealPlan[] | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [opened, setOpened] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    void (async () => {
      const { user, role } = await getCurrentUserRole();
      if (!alive) return;
      if (!user || role !== "client") return router.push("/client/login");
      const { data: client } = await supabase.from("clients").select("id").eq("profile_id", user.id).maybeSingle();
      if (!alive) return;
      if (!client) return setError(t("client.noAccount"));
      const { data, error: loadError } = await loadMealPlans((client as { id: string }).id);
      if (!alive) return;
      if (loadError && !isMissingPlans(loadError)) return setError(t("mealPlan.loadFailed"));
      setPlans(data);
      const current = data.find((plan) => plan.status === "current");
      // A query is only sent once it is awaited.
      if (current && !current.seen_at) void supabase.rpc("mark_meal_plan_seen", { p_id: current.id }).then(() => undefined);
      const staff = await fetchStaffNames(data.map((plan) => plan.sent_by));
      if (alive) setNames(staff);
    })();
    return () => { alive = false; };
  }, [router, t]);

  const current = plans?.find((plan) => plan.status === "current");
  const past = plans?.filter((plan) => plan.status === "past") ?? [];
  const long = { day: "numeric", month: "long", year: "numeric" } as const;
  return (
    <div>
      <Link href="/client/nutrition" className="inline-flex min-h-11 items-center text-base font-semibold text-yellow-300">← {t("nav.nutrition")}</Link>
      <PageTitle title={t("mealPlan.mine")} />
      {error ? <p role="alert" className="text-base text-rose-200">{error}</p> : !plans ? <PageSkeleton /> : (
        <>
          {current ? (
            <>
              <p className="-mt-3 mb-4 text-base text-zinc-300">{[names.get(current.sent_by || ""), t("mealPlan.from", { date: date(`${current.starts_on}T12:00:00`, long) })].filter(Boolean).join(" · ")}</p>
              <PlanView content={current.content} note={current.note} askHref="/client/chat" />
            </>
          ) : <p className="rounded-2xl border border-white/15 p-5 text-base leading-7 text-zinc-200">{t("mealPlan.clientNone")}</p>}
          {past.length ? (
            <section className="mt-6">
              <h2 className="text-lg font-bold">{t("mealPlan.past")}</h2>
              <ul className="divide-y divide-white/10">
                {past.map((plan) => (
                  <li key={plan.id}>
                    <button type="button" aria-expanded={opened === plan.id} onClick={() => setOpened(opened === plan.id ? null : plan.id)} className="min-h-14 w-full text-left text-base font-semibold text-yellow-200">{t("mealPlan.from", { date: date(`${plan.starts_on}T12:00:00`, long) })}</button>
                    {opened === plan.id ? <div className="pb-4"><PlanView content={plan.content} note={plan.note} /></div> : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
