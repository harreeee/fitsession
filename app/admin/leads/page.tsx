"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { businessDate, businessInputToIso, businessMonthRange, toBusinessInputValue } from "@/lib/businessTime";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { LEAD_SOURCES, LEAD_STAGES, LEAD_STATUSES, leadMonth, leadStage, sourceKey, statusKey, type Lead, type LeadSource, type LeadStage, type LeadStatus } from "@/lib/leads";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { fetchStaffDirectory, type StaffEntry } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";

const field = "mt-1 min-h-12 w-full rounded-xl border border-white/15 bg-black px-3 text-base text-white outline-none focus:border-yellow-400 disabled:opacity-50";
const button = "min-h-11 rounded-xl border border-white/20 px-4 text-sm font-semibold disabled:opacity-40";
const primary = "min-h-11 rounded-xl bg-yellow-400 px-4 text-sm font-bold text-black disabled:opacity-40";
type Draft = { full_name: string; phone: string; email: string; source_type: LeadSource; source_detail: string; status: LeadStatus; demo_at: string; assigned_trainer_id: string; notes: string; demo_result_note: string };
const EMPTY: Draft = { full_name: "", phone: "", email: "", source_type: "walk_in", source_detail: "", status: "new", demo_at: "", assigned_trainer_id: "", notes: "", demo_result_note: "" };
type Panel = { id: string; kind: "edit" | "demo" | "result" } | null;

/** Leads by what has to happen next: contact, demo, result, follow-up. All times are Toronto time. */
export default function LeadsPage() {
  const router = useRouter();
  const { t, date, time } = useI18n();
  const [role, setRole] = useState("");
  const [leads, setLeads] = useState<Lead[]>([]);
  const [staff, setStaff] = useState<StaffEntry[]>([]);
  const [now, setNow] = useState(0);
  const [stage, setStage] = useState<LeadStage | null>(null);
  const [search, setSearch] = useState("");
  const [source, setSource] = useState("");
  const [adding, setAdding] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    const [leadRes, staffRes] = await Promise.all([
      supabase.from("leads").select("id, full_name, email, phone, source_type, source_detail, status, demo_at, assigned_trainer_id, notes, demo_result_note, converted_client_id, converted_at, created_at").order("created_at", { ascending: false }).limit(1000),
      fetchStaffDirectory(["trainer", "nutrition_coach", "deactivated"]),
    ]);
    if (leadRes.error) setMessage(leadRes.error.message);
    setLeads((leadRes.data || []) as Lead[]);
    setStaff(staffRes.data || []);
    setNow(Date.now());
  }, []);

  useEffect(() => {
    void getCurrentUserRole().then(async ({ user, role: current }) => {
      if (!user) return router.push("/login");
      if (!current || !["admin", "manager", "marketing_manager"].includes(current)) return router.push("/");
      await load();
      setRole(current);
    });
  }, [router, load]);

  if (!role) return <main className="min-h-screen bg-black px-4 pt-6"><div className="mx-auto max-w-4xl"><PageSkeleton /></div></main>;

  const manage = role === "admin" || role === "manager";
  const groups = Object.fromEntries(LEAD_STAGES.map((s) => [s, leads.filter((l) => leadStage(l, now) === s)])) as Record<LeadStage, Lead[]>;
  // Opens on the most pressing step that has someone in it.
  const current = stage || (["result", "contact", "demo", "follow"] as const).find((s) => groups[s].length) || "contact";
  const query = search.trim().toLowerCase();
  const matches = (l: Lead) => (!source || l.source_type === source) && (!query || [l.full_name, l.phone, l.email, l.source_detail, l.notes].join(" ").toLowerCase().includes(query));
  // A search looks through every step.
  const shown = (query ? leads : groups[current]).filter(matches).sort((a, b) => (current === "demo" && !query ? Date.parse(a.demo_at!) - Date.parse(b.demo_at!) : Date.parse(b.demo_at || b.created_at) - Date.parse(a.demo_at || a.created_at)));
  const month = businessMonthRange(businessDate().slice(0, 7));
  const figures = leadMonth(leads, month.startIso, month.endIso, now);
  const staffName = (id: string | null) => staff.find((s) => s.id === id)?.full_name || t("leads.unassigned");

  async function save(id: string | null, change: Record<string, unknown>) {
    setBusy(true);
    setMessage("");
    const { error } = id
      ? await supabase.from("leads").update(change).eq("id", id).select("id").single()
      : await supabase.from("leads").insert({ ...change, created_by: (await supabase.auth.getUser()).data.user?.id || null });
    setBusy(false);
    if (error) return setMessage(error.code === "PGRST116" ? t("leads.changed") : error.message);
    setPanel(null);
    setAdding(false);
    setMessage(t("leads.saved"));
    await load();
  }

  function saveForm(id: string | null, draft: Draft) {
    if (!draft.full_name.trim()) return setMessage(t("leads.needName"));
    const demo = draft.demo_at ? businessInputToIso(draft.demo_at) : null;
    if (draft.demo_at && !demo) return setMessage(t("leads.badTime"));
    const text = (value: string) => value.trim() || null;
    void save(id, {
      full_name: draft.full_name.trim(), phone: text(draft.phone), email: text(draft.email), source_type: draft.source_type, source_detail: text(draft.source_detail),
      // A new lead with a demo time is a booked demo.
      status: !id && demo ? "demo_booked" : draft.status,
      demo_at: demo, assigned_trainer_id: draft.assigned_trainer_id || null, notes: text(draft.notes), demo_result_note: text(draft.demo_result_note),
    });
  }

  async function convert(lead: Lead) {
    if (!window.confirm(t("leads.confirmConvert", { name: lead.full_name }))) return;
    setBusy(true);
    const { data, error } = await supabase.rpc("convert_lead_to_client", { p_lead_id: lead.id });
    setBusy(false);
    if (error) return setMessage(error.message);
    if (typeof data === "string") router.push(`/admin/clients/${data}`);
    else void load();
  }

  async function remove(lead: Lead) {
    if (!window.confirm(t("leads.confirmDelete", { name: lead.full_name }))) return;
    const { error } = await supabase.from("leads").delete().eq("id", lead.id).select("id").single();
    if (error) return setMessage(error.message);
    setPanel(null);
    void load();
  }

  return (
    <main className="min-h-screen bg-black px-3 pb-28 pt-5 text-white md:p-6">
      <div className="mx-auto max-w-4xl">
        {manage ? <Link href="/admin" className="mb-3 inline-flex min-h-11 items-center text-sm font-semibold text-yellow-300">← Admin</Link> : (
          <div className="mb-3 flex justify-between">
            <Link href="/work" className="inline-flex min-h-11 items-center text-sm font-semibold text-yellow-300">{t("staff.work")} →</Link>
            <button type="button" onClick={() => void supabase.auth.signOut().then(() => router.replace("/login"))} className="min-h-11 text-sm text-zinc-300">{t("common.logout")}</button>
          </div>
        )}
        <PageTitle title={t("leads.title")} subtitle={t("leads.subtitle")} action={<button type="button" onClick={() => { setMessage(""); setAdding(!adding); }} className={primary}>{t(adding ? "common.cancel" : "leads.add")}</button>} />
        {message ? <p role="status" className="mb-4 rounded-2xl border border-yellow-400/30 bg-yellow-400/10 p-3 text-sm text-yellow-100">{message}</p> : null}
        {adding ? <LeadForm key="new" first={EMPTY} staff={staff} manage={manage} busy={busy} onSave={(draft) => saveForm(null, draft)} onCancel={() => setAdding(false)} /> : null}

        <section aria-label={t("leads.month")} className="mb-5 rounded-3xl border border-white/10 bg-[#121212] p-4">
          <h2 className="text-sm font-semibold text-zinc-300">{t("leads.month")}</h2>
          <dl className="mt-2 grid grid-cols-2 gap-4 sm:grid-cols-4">
            {([["leads.newMonth", figures.added], ["leads.demosMonth", figures.demos], ["leads.showRate", figures.showRate === null ? "–" : `${figures.showRate}%`], ["leads.wonMonth", figures.won]] as const).map(([label, value]) => (
              <div key={label} className="flex flex-col-reverse"><dt className="text-sm text-zinc-300">{t(label)}</dt><dd className="text-2xl font-semibold tabular-nums">{value}</dd></div>
            ))}
          </dl>
        </section>

        <nav aria-label={t("leads.title")} className="flex flex-wrap gap-x-1 border-b border-white/10">
          {LEAD_STAGES.map((s) => (
            <button key={s} type="button" aria-pressed={current === s && !query} onClick={() => { setStage(s); setSearch(""); setPanel(null); }} className={`min-h-12 shrink-0 border-b-[3px] px-3 text-sm font-bold ${current === s && !query ? "border-yellow-400 text-yellow-300" : "border-transparent text-zinc-300"}`}>
              {t(`leads.stage.${s}`)} <span className="tabular-nums text-zinc-400">{groups[s].length}</span>
            </button>
          ))}
        </nav>
        {query ? null : <p className="mt-3 text-sm text-zinc-300">{t(`leads.hint.${current}`)}</p>}
        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_220px]">
          <input type="search" aria-label={t("leads.search")} placeholder={t("leads.search")} value={search} onChange={(e) => setSearch(e.target.value)} className={`${field} mt-0`} />
          <select aria-label={t("leads.source")} value={source} onChange={(e) => setSource(e.target.value)} className={`${field} mt-0`}>
            <option value="">{t("leads.allSources")}</option>
            {LEAD_SOURCES.map((s) => <option key={s} value={s}>{t(sourceKey(s))}</option>)}
          </select>
        </div>

        {shown.length ? (
          <ul className="mt-4 space-y-3">
            {shown.map((lead) => {
              const at = leadStage(lead, now);
              // Marketing cannot change a lead that already became a client.
              const editable = manage || at !== "won";
              const open = panel?.id === lead.id ? panel.kind : null;
              const toggle = (kind: NonNullable<Panel>["kind"]) => { setMessage(""); setPanel(open === kind ? null : { id: lead.id, kind }); };
              return (
                <li key={lead.id} className="rounded-3xl border border-white/10 bg-[#121212] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-lg font-semibold">{lead.full_name}</h3>
                      <p className="text-sm text-zinc-400">{[t(sourceKey(lead.source_type)), lead.source_detail, t("leads.since", { date: date(lead.created_at, { day: "numeric", month: "short" }) })].filter(Boolean).join(" · ")}</p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold text-zinc-200">{t(statusKey(lead.status))}</span>
                  </div>
                  {lead.demo_at ? <p className={`mt-2 text-base font-semibold ${at === "result" ? "text-amber-200" : at === "demo" ? "text-yellow-300" : "text-zinc-200"}`}>Demo {date(lead.demo_at, { weekday: "short", day: "numeric", month: "short" })}, {time(lead.demo_at)}</p> : null}
                  <p className="mt-1 text-sm text-zinc-300">{t("leads.coach")}: {staffName(lead.assigned_trainer_id)}</p>
                  {lead.notes ? <p className="mt-2 whitespace-pre-wrap text-sm leading-6">{lead.notes}</p> : null}
                  {lead.demo_result_note ? <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-zinc-200"><b>{t("leads.result")}:</b> {lead.demo_result_note}</p> : null}

                  <div className="mt-3 flex flex-wrap gap-2">
                    {lead.phone && at !== "won" && at !== "lost" ? <a href={`tel:${lead.phone}`} className={`${button} inline-flex items-center`}>{t("leads.call")} {lead.phone}</a> : null}
                    {editable && lead.status === "new" ? <button type="button" disabled={busy} onClick={() => save(lead.id, { status: "contacted" })} className={button}>{t("leads.contacted")}</button> : null}
                    {at === "result" ? <button type="button" onClick={() => toggle("result")} className={primary}>{t("leads.result")}</button> : null}
                    {editable && ["contact", "demo", "follow"].includes(at) ? <button type="button" onClick={() => toggle("demo")} className={at === "contact" ? primary : button}>{t(at === "demo" ? "leads.rebook" : "leads.bookDemo")}</button> : null}
                    {lead.converted_client_id ? (manage ? <Link href={`/admin/clients/${lead.converted_client_id}`} className={`${button} inline-flex items-center`}>{t("leads.openClient")}</Link> : null)
                      : manage && at !== "lost" ? <button type="button" disabled={busy} onClick={() => convert(lead)} className={at === "follow" ? primary : button}>{t("leads.convert")}</button> : null}
                    {editable && ["contact", "result", "follow"].includes(at) ? <button type="button" disabled={busy} onClick={() => save(lead.id, { status: "lost" })} className={`${button} text-zinc-300`}>{t("leads.markLost")}</button> : null}
                    {editable ? <button type="button" onClick={() => toggle("edit")} className={`${button} text-zinc-300`}>{t("leads.edit")}</button> : null}
                  </div>

                  {open === "demo" ? <DemoForm lead={lead} staff={staff} busy={busy} onError={setMessage} onSave={(change) => save(lead.id, change)} /> : null}
                  {open === "result" ? <ResultForm busy={busy} first={lead.demo_result_note || ""} onSave={(status, note) => save(lead.id, { status, demo_result_note: note.trim() || null })} /> : null}
                  {open === "edit" ? (
                    <LeadForm first={{ ...EMPTY, ...Object.fromEntries(Object.entries(lead).filter(([key, value]) => key in EMPTY && value !== null)), demo_at: toBusinessInputValue(lead.demo_at) } as Draft} staff={staff} manage={manage} busy={busy} existing
                      onSave={(draft) => saveForm(lead.id, draft)} onCancel={() => setPanel(null)} onDelete={role === "admin" && at !== "won" && !lead.converted_client_id ? () => remove(lead) : undefined} />
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : <p className="mt-4 rounded-3xl border border-white/10 p-8 text-center text-sm text-zinc-300">{t("leads.none")}</p>}
      </div>
    </main>
  );
}

function StaffSelect({ value, staff, onChange }: { value: string; staff: StaffEntry[]; onChange: (id: string) => void }) {
  const { t } = useI18n();
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={field}>
      <option value="">{t("leads.unassigned")}</option>
      {staff.filter((s) => s.role !== "deactivated" || s.id === value).map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
    </select>
  );
}

function DemoForm({ lead, staff, busy, onSave, onError }: { lead: Lead; staff: StaffEntry[]; busy: boolean; onSave: (change: Record<string, unknown>) => void; onError: (text: string) => void }) {
  const { t } = useI18n();
  const [at, setAt] = useState(toBusinessInputValue(lead.demo_at));
  const [coach, setCoach] = useState(lead.assigned_trainer_id || "");
  return (
    <form className="mt-4 grid gap-3 border-t border-white/10 pt-4 sm:grid-cols-2" onSubmit={(e) => {
      e.preventDefault();
      if (!at) return onError(t("leads.needDemo"));
      const iso = businessInputToIso(at);
      if (!iso) return onError(t("leads.badTime"));
      onSave({ demo_at: iso, assigned_trainer_id: coach || null, status: "demo_booked" });
    }}>
      <label className="text-sm text-zinc-300">{t("leads.demoAt")}<input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className={field} /></label>
      <label className="text-sm text-zinc-300">{t("leads.coach")}<StaffSelect value={coach} staff={staff} onChange={setCoach} /></label>
      <button type="submit" disabled={busy} className={`${primary} sm:col-span-2`}>{t("leads.saveDemo")}</button>
    </form>
  );
}

function ResultForm({ first, busy, onSave }: { first: string; busy: boolean; onSave: (status: LeadStatus, note: string) => void }) {
  const { t } = useI18n();
  const [note, setNote] = useState(first);
  const [status, setStatus] = useState<LeadStatus | "">("");
  return (
    <div className="mt-4 border-t border-white/10 pt-4">
      <div role="radiogroup" aria-label={t("leads.result")} className="grid grid-cols-2 gap-2">
        {(["demo_completed", "no_show"] as const).map((s) => <button key={s} type="button" role="radio" aria-checked={status === s} onClick={() => setStatus(s)} className={`min-h-12 rounded-xl text-sm font-bold ${status === s ? "bg-white text-black" : "border border-white/20"}`}>{t(s === "no_show" ? "leads.noShow" : "leads.came")}</button>)}
      </div>
      <label className="mt-3 block text-sm text-zinc-300">{t("leads.notes")}<textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} className={`${field} py-2`} /></label>
      <button type="button" disabled={!status || busy} onClick={() => status && onSave(status, note)} className={`${primary} mt-3 w-full`}>{t("leads.saveResult")}</button>
    </div>
  );
}

function LeadForm({ first, staff, manage, busy, existing = false, onSave, onCancel, onDelete }: { first: Draft; staff: StaffEntry[]; manage: boolean; busy: boolean; existing?: boolean; onSave: (draft: Draft) => void; onCancel: () => void; onDelete?: () => void }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(first);
  const set = (change: Partial<Draft>) => setDraft({ ...draft, ...change });
  const input = (key: "full_name" | "phone" | "email" | "source_detail", label: MessageKey, type = "text") => <label className="text-sm text-zinc-300">{t(label)}<input type={type} value={draft[key]} onChange={(e) => set({ [key]: e.target.value })} className={field} /></label>;
  return (
    <form className={existing ? "mt-4 border-t border-white/10 pt-4" : "mb-5 rounded-3xl border border-yellow-400/40 bg-[#121212] p-4"} onSubmit={(e) => { e.preventDefault(); onSave(draft); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        {input("full_name", "leads.name")}
        {input("phone", "leads.phone", "tel")}
        {input("email", "leads.email", "email")}
        <label className="text-sm text-zinc-300">{t("leads.source")}<select value={draft.source_type} onChange={(e) => set({ source_type: e.target.value as LeadSource })} className={field}>{LEAD_SOURCES.map((s) => <option key={s} value={s}>{t(sourceKey(s))}</option>)}</select></label>
        {input("source_detail", "leads.sourceDetail")}
        <label className="text-sm text-zinc-300">{t("leads.demoAt")}<input type="datetime-local" value={draft.demo_at} onChange={(e) => set({ demo_at: e.target.value })} className={field} /></label>
        <label className="text-sm text-zinc-300">{t("leads.coach")}<StaffSelect value={draft.assigned_trainer_id} staff={staff} onChange={(id) => set({ assigned_trainer_id: id })} /></label>
        {/* "Converted" is set by creating the client profile, never by hand. */}
        {existing ? <label className="text-sm text-zinc-300">{t("leads.status")}<select value={draft.status} disabled={draft.status === "converted"} onChange={(e) => set({ status: e.target.value as LeadStatus })} className={field}>{LEAD_STATUSES.filter((s) => s !== "converted" || draft.status === "converted").map((s) => <option key={s} value={s}>{t(statusKey(s))}</option>)}</select></label> : null}
        <label className="text-sm text-zinc-300 sm:col-span-2">{t("leads.notes")}<textarea rows={2} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} className={`${field} py-2`} /></label>
        {existing ? <label className="text-sm text-zinc-300 sm:col-span-2">{t("leads.result")}<textarea rows={2} value={draft.demo_result_note} onChange={(e) => set({ demo_result_note: e.target.value })} className={`${field} py-2`} /></label> : null}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={`${primary} flex-1`}>{t(busy ? "common.saving" : "common.save")}</button>
        <button type="button" onClick={onCancel} className={button}>{t("common.cancel")}</button>
        {manage && onDelete ? <button type="button" disabled={busy} onClick={onDelete} className={`${button} text-rose-300`}>{t("leads.delete")}</button> : null}
      </div>
    </form>
  );
}
