"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

/** On the admin home page: how many expired accounts wait for a decision. */
export default function LockRequestsAlert() {
  const { t } = useI18n();
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    void supabase.rpc("package_lock_requests").then(({ data }) => { if (alive) setCount((data as unknown[] | null)?.length ?? 0); });
    return () => { alive = false; };
  }, []);
  if (!count) return null;
  return (
    <Link href="/admin/review?tab=packages" className="mb-6 flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-rose-300/50 bg-rose-400/10 px-4 py-3 text-base font-bold text-rose-100">
      {t("lock.alert", { count })} <span aria-hidden="true">→</span>
    </Link>
  );
}
