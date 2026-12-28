"use client";

import { useId, useRef, useState } from "react";
import ClientAvatar from "@/components/ClientAvatar";
import { plainText, useClientEmails, useSessionsLeft } from "@/lib/clientCards";
import { useI18n } from "@/lib/i18n";

type Client = { id: string; full_name: string };

/** Choose one client by photo, name or email. Used instead of a plain list, which cannot show photos. */
export default function ClientPicker({ clients, value, onChange, label, hideLabel, disabled, showLeft }: { clients: Client[]; value: string; onChange: (id: string) => void; label: string; hideLabel?: boolean; disabled?: boolean; showLeft?: boolean }) {
  const { t } = useI18n();
  const emailOf = useClientEmails(clients.map((c) => c.id));
  const left = useSessionsLeft(clients.map((c) => c.id), Boolean(showLeft));
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const uid = useId();
  const chosen = clients.find((c) => c.id === value);
  const query = plainText(search.trim());
  const shown = query ? clients.filter((c) => plainText(`${c.full_name} ${emailOf(c.id)}`).includes(query)) : clients;

  function close() {
    setOpen(false);
    setSearch("");
    trigger.current?.focus();
  }
  const row = (c: Client) => (
    <>
      <ClientAvatar id={c.id} name={c.full_name} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-semibold text-white">{c.full_name}</span>
        {emailOf(c.id) ? <span className="block truncate text-sm font-normal text-zinc-300">{emailOf(c.id)}</span> : null}
      </span>
      {left.has(c.id) ? <span className={`shrink-0 text-sm font-semibold ${left.get(c.id) ? "text-zinc-200" : "text-rose-200"}`}>{t("picker.left", { count: left.get(c.id)! })}</span> : null}
    </>
  );

  return (
    <div className="min-w-0 flex-1" onKeyDown={(e) => {
      if (!open) return;
      if (e.key === "Escape") { e.stopPropagation(); close(); }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const items = [...(list.current?.querySelectorAll("button") || [])];
      const at = items.indexOf(document.activeElement as HTMLButtonElement);
      e.preventDefault();
      items[Math.min(items.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
    }}>
      <span id={`${uid}-label`} className={hideLabel ? "sr-only" : "mb-1 block text-sm font-semibold text-zinc-200"}>{label}</span>
      <button ref={trigger} type="button" disabled={disabled} aria-expanded={open} aria-controls={`${uid}-panel`} aria-labelledby={`${uid}-label ${uid}-value`} onClick={() => (open ? close() : setOpen(true))}
        className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-white/20 bg-black px-3 py-2 text-left disabled:opacity-50">
        <span id={`${uid}-value`} className="flex min-w-0 flex-1 items-center gap-3">{chosen ? row(chosen) : <span className="text-base text-zinc-300">{t("checkin.chooseClient")}</span>}</span>
        <span aria-hidden="true" className="text-zinc-400">{open ? "▴" : "▾"}</span>
      </button>
      {open ? (
        <div id={`${uid}-panel`} className="mt-2 rounded-xl border border-white/20 bg-[#141414] p-2">
          <input type="search" autoFocus value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (shown.length === 1) { onChange(shown[0].id); close(); } } }}
            aria-label={t("picker.search")} placeholder={t("picker.search")} className="min-h-12 w-full rounded-lg border border-white/20 bg-black px-3 text-base text-white outline-none focus:border-yellow-400" />
          <ul ref={list} className="mt-2 max-h-72 overflow-y-auto overscroll-contain">
            {shown.map((c) => (
              <li key={c.id}>
                <button type="button" aria-pressed={c.id === value} onClick={() => { onChange(c.id); close(); }} className={`flex min-h-14 w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-white/10 focus:bg-white/10 ${c.id === value ? "bg-yellow-400/15" : ""}`}>{row(c)}</button>
              </li>
            ))}
          </ul>
          {shown.length ? null : <p className="px-2 py-4 text-sm text-zinc-300">{t("picker.none")}</p>}
        </div>
      ) : null}
    </div>
  );
}
