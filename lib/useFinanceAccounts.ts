"use client";

import { useEffect, useState } from "react";
import { supabase } from "./supabaseClient";

export type MoneyAccount = { id: string; name: string; account_type: string | null };

/** Active CAD finance accounts that can receive client payments. */
export function useCadAccounts(enabled = true) {
  const [accounts, setAccounts] = useState<MoneyAccount[]>([]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    supabase
      .from("finance_accounts")
      .select("id, name, account_type")
      .eq("is_active", true)
      .eq("currency", "CAD")
      .order("name")
      .then(({ data }) => {
        if (!cancelled) setAccounts((data || []) as MoneyAccount[]);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return accounts;
}
