"use client";

import ClientEmail from "@/components/ClientEmail";
import { useCallback, useEffect, useState } from "react";
import { REASONS, type MissingEvaluation, type Reason } from "@/lib/checkin";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

const input = "mt-1 w-full rounded-2xl border border-white/15 bg-black px-4 py-3 text-base leading-6 text-white outline-none focus:border-yellow-400";

/** The coach's own rating of the sessions they recorded. Pending until done; charges nothing. */
export default function SessionEvaluations({ refresh = 0 }: { refresh?: number }) {
  const { t, date } = useI18n();
  const [rows, setRows] = useState<MissingEvaluation[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("missing_evaluations");
    if (error) return;
    const list = (data || []) as MissingEvaluation[];
    setRows(list);
    // The session just saved is the newest one: open it straight away.
    setOpenId((id) => (id && list.some((r) => r.id === id) ? id : list[0] && Date.now() - Date.parse(list[0].recorded_at) < 10 * 60000 ? list[0].id : null));
  }, []);
  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load, refresh]);

  if (!rows.length) return null;
  return (
    <section aria-label={t("eval.title")} className="mb-5 mt-5 rounded-3xl border border-white/15 bg-[#141414] p-4">
      <h2 className="text-lg font-semibold text-white">{t("eval.title")}</h2>
      <p className="mt-0.5 text-sm text-zinc-400">{t("eval.private")}</p>
      <ul className="mt-2 divide-y divide-white/10">
        {rows.slice(0, 20).map((row) => (
          <li key={row.id} className="py-3">
            <button type="button" aria-expanded={openId === row.id} onClick={() => setOpenId(openId === row.id ? null : row.id)} className="flex min-h-12 w-full items-center justify-between gap-3 text-left">
              <span className="min-w-0">
                <span className="block truncate font-semibold text-white">{row.client_name}</span>
                <ClientEmail id={row.client_id} />
                <span className="block truncate text-sm text-zinc-400">{date(row.recorded_at, { weekday: "short", day: "numeric", month: "short" })}{row.session_topic ? ` · ${row.session_topic}` : ""}</span>
              </span>
              <span className="shrink-0 text-sm font-bold text-yellow-300">{t(openId === row.id ? "eval.later" : "eval.rate")}</span>
            </button>
            {openId === row.id ? <Form id={row.id} onSaved={() => { setOpenId(null); void load(); }} /> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Form({ id, onSaved }: { id: string; onSaved: () => void }) {
  const { t } = useI18n();
  const [rating, setRating] = useState(0);
  const [reasons, setReasons] = useState<Reason[]>([]);
  const [why, setWhy] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const low = rating > 0 && rating < 4;
  const ready = rating > 0 && (!low || (reasons.length > 0 && why.trim()));

  async function save() {
    setBusy(true);
    setMessage("");
    const { error } = await supabase.rpc("save_session_evaluation", { p_session_id: id, p_rating: rating, p_reasons: low ? reasons : [], p_explanation: low ? why : null, p_next: next });
    setBusy(false);
    if (error) return setMessage(error.message);
    onSaved();
  }

  return (
    <div className="pt-2">
      <p id={`q-${id}`} className="text-base text-white">{t("eval.question")}</p>
      <div role="radiogroup" aria-labelledby={`q-${id}`} className="mt-3 grid grid-cols-5 gap-2">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} · ${t(`eval.r${n}` as MessageKey)}`} onClick={() => setRating(n)}
            className={`min-h-14 rounded-2xl text-xl font-black ${rating === n ? "bg-yellow-400 text-black" : "border border-white/20 text-white"}`}>{n}</button>
        ))}
      </div>
      <p className="mt-2 min-h-5 text-sm font-semibold text-yellow-300">{rating ? t(`eval.r${rating}` as MessageKey) : ""}</p>
      {low ? (
        <>
          <p className="mt-3 text-sm font-semibold text-white">{t("eval.why")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {REASONS.map((r) => {
              const on = reasons.includes(r);
              return <button key={r} type="button" aria-pressed={on} onClick={() => setReasons(on ? reasons.filter((x) => x !== r) : [...reasons, r])} className={`min-h-11 rounded-full px-4 text-sm font-semibold ${on ? "bg-white text-black" : "border border-white/20 text-zinc-200"}`}>{t(`eval.reason.${r}` as MessageKey)}</button>;
            })}
          </div>
          {reasons.includes("pain") ? <p role="status" className="mt-3 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-3 text-sm text-rose-100">{t("eval.painHint")}</p> : null}
          <label className="mt-4 block text-sm font-semibold text-white">{t("eval.explain")}<textarea value={why} maxLength={2000} onChange={(e) => setWhy(e.target.value)} className={`${input} min-h-24`} /></label>
        </>
      ) : null}
      {rating ? <label className="mt-4 block text-sm font-semibold text-white">{t("eval.next")}<textarea value={next} maxLength={2000} onChange={(e) => setNext(e.target.value)} className={`${input} min-h-20`} /></label> : null}
      {message ? <p role="alert" className="mt-3 text-sm text-rose-200">{message}</p> : null}
      <button type="button" disabled={!ready || busy} onClick={save} className="mt-4 min-h-12 w-full rounded-2xl bg-yellow-400 text-sm font-black text-black disabled:opacity-40">{t(busy ? "common.saving" : "eval.save")}</button>
    </div>
  );
}
