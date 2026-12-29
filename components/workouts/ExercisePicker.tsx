"use client";

import { useEffect, useState } from "react";
import { plainText } from "@/lib/clientCards";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";
import { libraryName, type Exercise } from "@/lib/workouts";

let cache: Exercise[] | null = null;

/** Search the exercise library and take one. */
export default function ExercisePicker({ onPick, onClose }: { onPick: (exercise: Exercise) => void; onClose: () => void }) {
  const { t, lang } = useI18n();
  const [list, setList] = useState<Exercise[]>(cache || []);
  const [search, setSearch] = useState("");
  useEffect(() => {
    if (cache) return;
    let alive = true;
    void supabase.from("workout_exercises").select("id, name, name_en, category, equipment, video_url, is_active").eq("is_active", true).order("name").then(({ data }) => {
      if (!data) return;
      cache = data as Exercise[];
      if (alive) setList(cache);
    });
    return () => { alive = false; };
  }, []);
  const query = plainText(search.trim());
  const shown = (query ? list.filter((x) => plainText(`${x.name} ${x.name_en || ""}`).includes(query)) : list).slice(0, 60);
  return (
    <div className="mt-2 rounded-xl border border-white/20 bg-[#141414] p-2">
      <div className="flex gap-2">
        <input type="search" autoFocus value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t("live.searchExercise")} placeholder={t("live.searchExercise")} className="min-h-12 w-full rounded-lg border border-white/20 bg-black px-3 text-base text-white outline-none focus:border-yellow-400" />
        <button type="button" onClick={onClose} className="min-h-12 shrink-0 px-3 text-sm text-zinc-300">{t("common.cancel")}</button>
      </div>
      <ul className="mt-2 max-h-72 overflow-y-auto overscroll-contain">
        {shown.map((x) => <li key={x.id}><button type="button" onClick={() => onPick(x)} className="min-h-12 w-full rounded-lg px-2 py-2 text-left text-base text-white hover:bg-white/10">{libraryName(x, lang)}</button></li>)}
      </ul>
      {list.length && !shown.length ? <p className="px-2 py-4 text-sm text-zinc-300">{t("live.noExercise")}</p> : null}
    </div>
  );
}
