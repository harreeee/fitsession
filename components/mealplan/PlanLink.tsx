"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

/** The client's way to their meal plan. On the home page only while a new one is unread. */
export default function PlanLink({ clientId, onlyNew }: { clientId: string; onlyNew?: boolean }) {
  const { t } = useI18n();
  const [plan, setPlan] = useState<{ seen_at: string | null } | null>(null);
  useEffect(() => {
    let alive = true;
    void supabase.from("meal_plans").select("seen_at").eq("client_id", clientId).eq("status", "current").maybeSingle().then(({ data }) => { if (alive) setPlan(data as { seen_at: string | null } | null); });
    return () => { alive = false; };
  }, [clientId]);
  if (!plan || (onlyNew && plan.seen_at)) return null;
  return (
    <Link href="/client/nutrition/plan" prefetch className="flex min-h-14 items-center justify-between gap-3 rounded-2xl bg-yellow-400 px-4 text-base font-bold text-black">
      {t(plan.seen_at ? "mealPlan.mine" : "mealPlan.newForYou")} <span aria-hidden="true">→</span>
    </Link>
  );
}
