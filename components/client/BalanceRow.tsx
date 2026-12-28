"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { formatMoney } from "@/lib/money";
import { supabase } from "@/lib/supabaseClient";

/** What is left to settle for the client's packages. One quiet line of the profile. */
export default function BalanceRow({ clientId }: { clientId: string }) {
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
    <div className="flex min-h-14 items-center justify-between gap-4 py-3">
      <span className="text-base text-zinc-300">{t("balance.title")}</span>
      <span className="text-right text-base tabular-nums text-white">{balance > 0 ? formatMoney(balance, "CAD") : t("balance.clear")}</span>
    </div>
  );
}
