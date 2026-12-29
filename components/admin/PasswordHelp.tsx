"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

/** On the admin home page: clients and staff who forgot their password and wait for a code. */
export default function PasswordHelp() {
  const { t, date, time } = useI18n();
  const [rows, setRows] = useState<{ profile_id: string; client_id: string | null; full_name: string; email: string; requested_at: string }[]>([]);
  useEffect(() => {
    let alive = true;
    void supabase.rpc("password_help_list").then(({ data }) => { if (alive && data) setRows(data); });
    return () => { alive = false; };
  }, []);
  if (!rows.length) return null;
  return (
    <section aria-label={t("access.waiting")} className="mb-6 rounded-2xl border border-amber-300/50 bg-amber-300/10 p-4">
      <h2 className="text-base font-bold text-amber-100">{t("access.waiting")}</h2>
      {rows.map((row) => (
        <Link key={row.profile_id} href={row.client_id ? `/admin/clients/${row.client_id}#access` : `/admin/trainers?reset=${row.profile_id}`} className="mt-2 flex min-h-14 items-center justify-between gap-3 border-t border-white/10 pt-2">
          <span className="min-w-0"><span className="block truncate text-base font-semibold text-white">{row.full_name}</span><span className="block truncate text-sm text-zinc-200">{row.email} · {date(row.requested_at, { day: "numeric", month: "short" })} {time(row.requested_at)}</span></span>
          <span className="shrink-0 text-sm font-bold text-yellow-300">{t("access.help")} →</span>
        </Link>
      ))}
    </section>
  );
}
