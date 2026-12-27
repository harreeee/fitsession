"use client";

import { useI18n } from "@/lib/i18n";

/** Saved in Vietnamese, as in every existing record, and shown in the reader's language. */
export const GENDERS = [["Nam", "gender.male"], ["Nữ", "gender.female"], ["Khác", "gender.other"]] as const;

export default function GenderSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useI18n();
  return (
    <select value={value} onChange={(event) => onChange(event.target.value)} className="w-full rounded-2xl border border-yellow-500/30 bg-white px-4 py-3 text-sm text-black outline-none focus:border-yellow-400">
      <option value="">{t("gender.unset")}</option>
      {GENDERS.map(([saved, label]) => <option key={saved} value={saved}>{t(label)}</option>)}
      {/* Something typed before this was a list stays until it is changed. */}
      {value && !GENDERS.some(([saved]) => saved === value) ? <option value={value}>{value}</option> : null}
    </select>
  );
}
