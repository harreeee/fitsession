"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/lib/i18n";
import { loadShares } from "@/lib/documents";

/** On the client home, only while a sent document is unopened. */
export default function NewDocuments({ clientId }: { clientId: string }) {
  const { t } = useI18n();
  const [count, setCount] = useState(0);

  useEffect(() => {
    let alive = true;
    void loadShares({ clientId, unopened: true }).then(({ data }) => { if (alive) setCount(data.length); });
    return () => {
      alive = false;
    };
  }, [clientId]);

  if (!count) return null;
  return (
    <Link href="/client/library" className="flex min-h-14 items-center justify-between gap-3 rounded-2xl bg-yellow-400 px-4 py-3 font-bold text-black">
      {t(count === 1 ? "library.newOne" : "library.newMany", { count })}
      <span aria-hidden="true">→</span>
    </Link>
  );
}
