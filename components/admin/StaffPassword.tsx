"use client";

import { useState } from "react";
import AccountAccess from "@/components/admin/AccountAccess";
import { useI18n } from "@/lib/i18n";

/** Staff who forgot their password: choose the person, then give them a code. Opened with ?reset=<id> from the admin home page. */
export default function StaffPassword({ staff }: { staff: { id: string; name: string; email: string }[] }) {
  const { t } = useI18n();
  const [chosen, setChosen] = useState(() => new URLSearchParams(window.location.search).get("reset") || "");
  const person = staff.find((row) => row.id === chosen);
  return (
    <section className="mb-5 rounded-3xl border border-white/15 bg-[#111] p-4">
      <label className="block text-base font-bold text-white">{t("access.staffTitle")}
        <select value={person ? chosen : ""} onChange={(event) => setChosen(event.target.value)} className="mt-2 min-h-12 w-full rounded-2xl border border-white/20 bg-black px-3 text-base font-normal text-white outline-none focus:border-yellow-400">
          <option value="">{t("access.chooseStaff")}</option>
          {staff.map((row) => <option key={row.id} value={row.id}>{row.name} · {row.email}</option>)}
        </select>
      </label>
      {person ? <AccountAccess key={person.id} staffId={person.id} hasApp /> : null}
    </section>
  );
}
