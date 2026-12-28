"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import { supabase } from "@/lib/supabaseClient";

/** What is left to settle for the client's packages. Only on the account page. */
export default function BalanceCard({ clientId }: { clientId: string }) {
  const { t } = useI18n();
  const [balance, setBalance] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    void supabase.from("client_purchases").select("balance_due, status").eq("client_id", clientId).then(({ data, error }) => {
      if (!alive || error) return;
      const rows = (data || []) as { balance_due: number | null; status: string | null }[];
      setBalance(rows.filter((row) => !["failed", "cancelled"].includes(row.status || "")).reduce((sum, row) => sum + Math.max(Number(row.balance_due || 0), 0), 0));
    });
    return () => { alive = false; };
  }, [clientId]);
  if (balance === null) return null;
  return (
    <section className="rounded-3xl border border-white/10 bg-[#101010] p-4">
      <h2 className="text-base font-semibold text-zinc-200">{t("balance.title")}</h2>
      <p className="mt-1 text-2xl font-bold tabular-nums text-white">{formatMoney(balance, "CAD")}</p>
      <p className="mt-1 text-base leading-7 text-zinc-300">{t(balance > 0 ? "balance.open" : "balance.clear")}</p>
      {balance > 0 ? <Link href="/client/chat" className="inline-flex min-h-11 items-center text-base font-bold text-yellow-300">{t("expiry.contact")} →</Link> : null}
    </section>
  );
}
