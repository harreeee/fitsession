"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import ClientEmail from "@/components/ClientEmail";
import LanguageToggle from "@/components/LanguageToggle";
import TrainerNav from "@/components/TrainerNav";
import ClientTabs from "@/components/goals/ClientTabs";
import PlanEditor from "@/components/mealplan/PlanEditor";
import PlanView from "@/components/mealplan/PlanView";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { businessDate } from "@/lib/businessTime";
import { plainText } from "@/lib/clientCards";
import { loadFoods, type Food } from "@/lib/foods";
import { loadGoals, splitGoals } from "@/lib/goals";
import { useI18n } from "@/lib/i18n";
import { fromContent, isMissingPlans, loadMealPlans, loadPlansToCopy, newDays, type EditDay, type MealPlan } from "@/lib/mealPlans";
import { fetchClientNames, fetchStaffNames } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";
import { useCoachingAccess } from "@/lib/useCoachingAccess";

type Start = { days: EditDay[]; note: string; startsOn: string; version: string | null };
const outline = "min-h-12 rounded-xl border border-white/25 px-4 text-base font-bold";
const main = "min-h-14 w-full rounded-2xl bg-yellow-400 px-4 text-base font-bold text-black";

// One client's meal plan. Their nutrition coach and admins write and send it; other staff read it.
export default function StaffMealPlanPage() {
  const access = useCoachingAccess();
  const { t, date } = useI18n();
  const { clientId } = useParams<{ clientId: string }>();
  const [client, setClient] = useState<{ name: string; hasApp: boolean; canWrite: boolean } | null>(null);
  const [plans, setPlans] = useState<MealPlan[] | null>(null);
  const [foods, setFoods] = useState<Food[]>([]);
  const [goalKcal, setGoalKcal] = useState<number | null>(null);
  const [staff, setStaff] = useState<Map<string, string>>(new Map());
  const [start, setStart] = useState<Start | null>(null);
  const [copying, setCopying] = useState<{ plans: MealPlan[]; names: Map<string, string> } | null>(null);
  const [search, setSearch] = useState("");
  const [opened, setOpened] = useState<string | null>(null);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await loadMealPlans(clientId);
    if (error) { setPlans([]); return setMessage(isMissingPlans(error) ? t("mealPlan.missing") : error.message); }
    setPlans(data);
    setStaff(await fetchStaffNames(data.map((plan) => plan.sent_by)));
  }, [clientId, t]);

  useEffect(() => {
    if (!access.ready) return;
    let alive = true;
    void Promise.all([fetchClientNames([clientId]), supabase.from("clients").select("profile_id, assigned_nutrition_coach_id").eq("id", clientId).maybeSingle(), loadGoals(clientId)]).then(([names, row, goals]) => {
      if (!alive) return;
      const data = row.data as { profile_id: string | null; assigned_nutrition_coach_id: string | null } | null;
      setClient({ name: names.get(clientId) || t("common.client"), hasApp: Boolean(data?.profile_id), canWrite: access.role === "admin" || (access.role === "nutrition_coach" && data?.assigned_nutrition_coach_id === access.userId) });
      setGoalKcal(splitGoals(goals.nutrition).current?.kcal ?? null);
    });
    void loadFoods().then(({ data }) => { if (alive) setFoods(data); });
    void Promise.resolve().then(load);
    return () => { alive = false; };
  }, [access.ready, access.role, access.userId, clientId, load, t]);

  const draft = plans?.find((plan) => plan.status === "draft");
  const current = plans?.find((plan) => plan.status === "current");
  const past = plans?.filter((plan) => plan.status === "past") ?? [];
  const edit = (next: Start) => { setMessage(""); setCopying(null); setStart(next); window.scrollTo({ top: 0 }); };
  /** Starting from anything but the draft replaces it when saved. */
  const mayReplace = () => !draft || window.confirm(t("mealPlan.replaceDraftAsk"));
  const begin = (days: EditDay[], note = "") => { if (mayReplace()) edit({ days, note, startsOn: businessDate(), version: draft?.updated_at ?? null }); };

  async function openCopies() {
    const others = await loadPlansToCopy(clientId);
    setSearch("");
    setCopying({ plans: [...(plans || []).filter((plan) => plan.status !== "draft"), ...others], names: await fetchClientNames(others.map((plan) => plan.client_id)) });
  }
  async function act(name: "end_meal_plan" | "discard_meal_plan_draft", ask: string) {
    if (!window.confirm(ask)) return;
    const { error } = await supabase.rpc(name, { p_client_id: clientId });
    setMessage(error ? error.message : "");
    void load();
  }

  const adminSide = access.role === "admin" || access.role === "manager";
  const sentLine = (plan: MealPlan) => t("mealPlan.sentBy", { name: staff.get(plan.sent_by || "") || "FxA", date: date(plan.sent_at, { day: "numeric", month: "short", year: "numeric" }) });

  return (
    <main className="min-h-screen bg-black px-3 pb-28 pt-5 text-white md:p-5">
      <div className="mx-auto max-w-xl md:max-w-3xl">
        {adminSide ? null : <TrainerNav active="Clients" />}
        <ClientTabs clientId={clientId} active="nutrition" adminSide={adminSide} />
        <PageTitle eyebrow={t("mealPlan.title")} title={client?.name || t("common.client")} action={<LanguageToggle inline />} />
        <div className="-mt-4 mb-4"><ClientEmail id={clientId} className="text-zinc-300" /></div>
        {!access.ready || !client || !plans ? <PageSkeleton /> : start ? (
          <PlanEditor key={start.version ?? "new"} clientId={clientId} clientName={client.name} hasApp={client.hasApp} foods={foods} goalKcal={goalKcal} initial={start}
            onClose={() => { setStart(null); void load(); }} onChanged={() => void load()}
            onSent={() => { setStart(null); setMessage(t("mealPlan.sent", { name: client.name })); window.scrollTo({ top: 0 }); void load(); }} />
        ) : (
          <div className="space-y-4">
            <Link href={`/coaching/meals?client=${clientId}`} className="inline-flex min-h-11 items-center text-base font-semibold text-yellow-300">{t("goal.seeMeals")} →</Link>
            {message ? <p role="status" className="rounded-2xl border border-yellow-400/40 bg-yellow-400/10 p-4 text-base text-yellow-50">{message}</p> : null}
            {client.canWrite && draft ? (
              <section className="rounded-2xl border border-white/20 bg-[#121212] p-4">
                <h2 className="text-lg font-bold">{t("mealPlan.hasDraft")}</h2>
                <p className="mt-1 text-base text-zinc-300">{t("mealPlan.hasDraftHint")}</p>
                <button type="button" disabled={!foods.length} onClick={() => edit({ days: fromContent(draft.content, foods), note: draft.note || "", startsOn: draft.starts_on, version: draft.updated_at })} className={`mt-3 ${main} disabled:opacity-50`}>{t("mealPlan.continueDraft")}</button>
                <button type="button" onClick={() => void act("discard_meal_plan_draft", t("mealPlan.discardAsk"))} className="mt-1 min-h-11 text-base font-bold text-rose-200">{t("mealPlan.discard")}</button>
              </section>
            ) : null}
            {client.canWrite && !draft && !current ? <button type="button" onClick={() => begin(newDays())} className={main}>{t("mealPlan.create")}</button> : null}
            {client.canWrite ? (
              <div className="flex flex-wrap gap-2">
                {current ? <button type="button" disabled={!foods.length} onClick={() => begin(fromContent(current.content, foods), current.note || "")} className={draft ? outline : `${main} disabled:opacity-50`}>{t("mealPlan.editNew")}</button> : null}
                {current ? <button type="button" onClick={() => begin(newDays())} className={outline}>{t("mealPlan.createBlank")}</button> : null}
                <button type="button" disabled={!foods.length} onClick={() => void openCopies()} className={outline}>{t("mealPlan.copyFrom")}</button>
              </div>
            ) : <p className="text-base text-zinc-300">{t("mealPlan.readOnly")}</p>}

            {copying ? (
              <section className="rounded-2xl border border-white/20 bg-[#121212] p-4">
                <div className="flex items-center justify-between"><h2 className="text-lg font-bold">{t("mealPlan.copyFrom")}</h2><button type="button" onClick={() => setCopying(null)} className="min-h-11 text-base font-bold text-zinc-200">{t("common.close")}</button></div>
                <p className="text-sm leading-6 text-zinc-300">{t("mealPlan.copyHint")}</p>
                <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t("picker.search")} placeholder={t("picker.search")} className="mt-2 min-h-12 w-full rounded-xl border border-white/20 bg-black px-3 text-base outline-none focus:border-yellow-400" />
                <ul className="mt-2 divide-y divide-white/10">
                  {copying.plans.filter((plan) => plainText(copying.names.get(plan.client_id) || client.name).includes(plainText(search))).map((plan) => {
                    const own = plan.client_id === clientId;
                    return <li key={plan.id}><button type="button" onClick={() => begin(fromContent(plan.content, foods), own ? plan.note || "" : "")} className="min-h-14 w-full py-2 text-left"><b className="block text-base">{own ? client.name : copying.names.get(plan.client_id) || "—"}</b><span className="text-sm text-zinc-300">{t("mealPlan.copyLine", { meals: plan.content.days[0].meals.length, date: date(plan.sent_at, { day: "numeric", month: "short", year: "numeric" }) })}</span></button></li>;
                  })}
                  {copying.plans.length ? null : <li className="py-3 text-base text-zinc-300">{t("mealPlan.nothingToCopy")}</li>}
                </ul>
              </section>
            ) : null}

            {current ? (
              <section>
                <div className="mb-3 border-t border-white/10 pt-4">
                  <h2 className="text-xl font-bold">{t("mealPlan.inUse")}</h2>
                  <p className="mt-1 text-base text-zinc-300">{sentLine(current)} · {t("mealPlan.from", { date: date(`${current.starts_on}T12:00:00`, { day: "numeric", month: "short" }) })}</p>
                  <p className={`text-base font-semibold ${current.seen_at ? "text-emerald-200" : "text-amber-100"}`}>{current.seen_at ? t("mealPlan.seen", { date: date(current.seen_at, { day: "numeric", month: "short" }) }) : t(client.hasApp ? "mealPlan.notSeen" : "mealPlan.noApp")}</p>
                </div>
                <PlanView key={current.id} content={current.content} note={current.note} />
                {client.canWrite ? <button type="button" onClick={() => void act("end_meal_plan", t("mealPlan.endAsk", { name: client.name }))} className="mt-4 min-h-12 text-base font-bold text-rose-200">{t("mealPlan.end")}</button> : null}
              </section>
            ) : <p className="rounded-2xl border border-white/15 p-4 text-base text-zinc-200">{t("mealPlan.none")}</p>}

            {past.length ? (
              <section>
                <h2 className="border-t border-white/10 pt-4 text-lg font-bold">{t("mealPlan.past")}</h2>
                <ul className="divide-y divide-white/10">
                  {past.map((plan) => (
                    <li key={plan.id}>
                      <button type="button" aria-expanded={opened === plan.id} onClick={() => setOpened(opened === plan.id ? null : plan.id)} className="min-h-14 w-full text-left text-base font-semibold text-yellow-200">{sentLine(plan)}</button>
                      {opened === plan.id ? <div className="pb-4"><PlanView content={plan.content} note={plan.note} /></div> : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        )}
      </div>
    </main>
  );
}
