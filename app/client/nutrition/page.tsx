"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import PlanLink from "@/components/mealplan/PlanLink";
import MealDiary from "@/components/meals/MealDiary";
import LoadFailed from "@/components/ui/LoadFailed";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { supabase } from "@/lib/supabaseClient";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { useI18n } from "@/lib/i18n";
import { isMissingGoalSchema, loadGoals, nutritionGoalOn, type NutritionGoal } from "@/lib/goals";
import { clientMeals } from "@/lib/mealStore";
import { today } from "@/lib/meals";

// Client nutrition: log meals with food details or a photo, see coach feedback, edit, copy.
export default function ClientNutritionPage() {
  const router = useRouter();
  const { t } = useI18n();
  const [ids, setIds] = useState<{ clientId: string; hasCoach: boolean } | null>(null);
  const [goals, setGoals] = useState<NutritionGoal[]>([]);
  const [goalsFailed, setGoalsFailed] = useState("");
  // From a coach's note: straight to that day. From "Quick log": the form is open.
  const [first] = useState(() => {
    const query = typeof window === "undefined" ? new URLSearchParams() : new URLSearchParams(window.location.search);
    const wanted = query.get("day");
    return { day: wanted && /^\d{4}-\d{2}-\d{2}$/.test(wanted) && wanted <= today() ? wanted : undefined, form: query.has("new") };
  });
  const [error, setError] = useState("");

  async function readGoals(clientId: string) {
    const loaded = await loadGoals(clientId);
    // Said, because "no goal" and "the goal could not be read" are not the same.
    setGoalsFailed(loaded.error && !isMissingGoalSchema(loaded.error) ? loaded.error.message : "");
    if (!loaded.error) setGoals(loaded.nutrition);
  }
  useEffect(() => {
    let alive = true;
    void (async () => {
      const { user, role } = await getCurrentUserRole();
      if (!alive) return;
      if (!user) return router.push("/client/login");
      if (role !== "client") return router.push("/client");
      const { data } = await supabase.from("clients").select("id, assigned_nutrition_coach_id").eq("profile_id", user.id).maybeSingle();
      if (!alive) return;
      const client = data as { id: string; assigned_nutrition_coach_id: string | null } | null;
      if (!client?.id) return setError(t("client.noAccount"));
      setIds({ clientId: client.id, hasCoach: Boolean(client.assigned_nutrition_coach_id) });
      const query = new URLSearchParams(window.location.search);
      if (query.has("new") || query.has("day")) window.history.replaceState(null, "", window.location.pathname);
      await readGoals(client.id);
    })();
    return () => {
      alive = false;
    };
  }, [router, t]);
  const store = useMemo(() => (ids ? clientMeals(ids.clientId) : null), [ids]);

  return (
    <div className="space-y-4">
      <PageTitle eyebrow={t("nav.nutrition")} title={t("meal.pageTitle")} subtitle={t("meal.pageSubtitle")} />
      {error ? <LoadFailed detail={error} /> : !store || !ids ? <PageSkeleton /> : (
        <>
          {goalsFailed ? <LoadFailed detail={goalsFailed} onRetry={() => readGoals(ids.clientId)} /> : null}
          <MealDiary
            store={store}
            targetOn={(day) => nutritionGoalOn(goals, day)}
            first={first}
            targetLink={<Link href="/client/goals" className="mt-1 inline-flex min-h-11 items-center text-sm font-bold text-yellow-300">{t("goal.myGoals")} →</Link>}
            links={
              <>
                <PlanLink clientId={ids.clientId} />
                {ids.hasCoach ? <Link href="/client/chat" className="flex min-h-11 items-center gap-2 text-sm font-semibold text-yellow-300">{t("chat.title")} <span aria-hidden="true">→</span></Link> : null}
                <Link href="/client/library" prefetch className="flex min-h-12 items-center justify-between rounded-2xl border border-yellow-400/40 px-4 text-sm font-bold text-yellow-200">
                  {t("library.openFromNutrition")} <span aria-hidden="true">→</span>
                </Link>
              </>
            }
          />
        </>
      )}
    </div>
  );
}
