"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { supabase } from "@/lib/supabaseClient";

type Id = string | null | undefined;
type Card = { email: string; photo: string };
type Cards = ReadonlyMap<string, Card>;

/** One shared lookup for every staff screen: ids asked for in the same moment go out together. */
const NONE: Cards = new Map();
const PHOTO_SECONDS = 6 * 3600;
let cards: Cards = NONE;
const asked = new Set<string>();
let queue = new Set<string>();
let generation = 0;
const listeners = new Set<() => void>();
const tellAll = () => listeners.forEach((tell) => tell());

async function flush() {
  const ids = [...queue];
  const started = generation;
  queue = new Set();
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    const { data, error } = await supabase.rpc("fxa_client_cards", { p_ids: part });
    if (started !== generation) return;
    // Without the function or the right, names simply show alone. Ask again on the next screen.
    if (error) { part.forEach((id) => asked.delete(id)); continue; }
    const rows = (data || []) as { id: string; email: string | null; photo_path: string | null }[];
    cards = new Map([...cards, ...rows.map((row) => [row.id, { email: row.email || "", photo: "" }] as const)]);
    tellAll();
    const withPhoto = rows.filter((row) => row.photo_path);
    if (!withPhoto.length) continue;
    const { data: links } = await supabase.storage.from("profile-photos").createSignedUrls(withPhoto.map((row) => row.photo_path!), PHOTO_SECONDS);
    if (started !== generation) return;
    const urls = new Map((links || []).filter((link) => link.signedUrl && link.path).map((link) => [link.path!, link.signedUrl]));
    cards = new Map([...cards, ...withPhoto.map((row) => [row.id, { email: row.email || "", photo: urls.get(row.photo_path!) || "" }] as const)]);
    tellAll();
  }
}

function ask(ids: string[]) {
  const fresh = ids.filter((id) => !asked.has(id));
  if (!fresh.length) return;
  if (!queue.size) queueMicrotask(() => void flush());
  fresh.forEach((id) => { asked.add(id); queue.add(id); });
}

let owner: string | null = null;
let watching = false;
function subscribe(tell: () => void) {
  listeners.add(tell);
  if (!watching) {
    watching = true;
    // Another person on the same device must never see what the last one looked up.
    supabase.auth.onAuthStateChange((_event, session) => {
      const next = session?.user.id ?? null;
      if (owner && next !== owner) {
        generation += 1;
        cards = NONE;
        asked.clear();
        queue = new Set();
        tellAll();
      }
      owner = next;
    });
  }
  return () => { listeners.delete(tell); };
}

function useCards(ids: Id[]) {
  const key = [...new Set(ids.filter((id): id is string => Boolean(id)))].sort().join(",");
  const known = useSyncExternalStore(subscribe, () => cards, () => NONE);
  useEffect(() => { if (key) ask(key.split(",")); }, [key]);
  return known;
}

/** Email of each client id, "" while unknown. For pickers and search; use <ClientEmail> to show one. */
export function useClientEmails(ids: Id[]) {
  const known = useCards(ids);
  return useCallback((id: Id) => (id && known.get(id)?.email) || "", [known]);
}

/** Link to the client's profile photo, "" when there is none or this person may not see it. */
export function useClientPhoto(id: Id) {
  const known = useCards([id]);
  return (id && known.get(id)?.photo) || "";
}

/** Sessions left per client. Read again on every screen, since a scan changes it; undefined while unknown. */
export function useSessionsLeft(ids: string[], enabled = true, /** Another number reads them again, after a session was deducted. */ refresh = 0) {
  const [left, setLeft] = useState<ReadonlyMap<string, number>>(new Map());
  const key = enabled ? [...new Set(ids)].sort().join(",") : "";
  useEffect(() => {
    if (!key) return;
    let alive = true;
    const all = key.split(",");
    for (let i = 0; i < all.length; i += 500) {
      void supabase.rpc("client_sessions_left", { p_ids: all.slice(i, i + 500) }).then(({ data }) => {
        if (alive && data) setLeft((now) => new Map([...now, ...(data as { id: string; remaining: number }[]).map((row) => [row.id, row.remaining] as const)]));
      });
    }
    return () => { alive = false; };
  }, [key, refresh]);
  return left;
}

/** "Name · email" for places that take plain text. */
export const withEmail = (name: string | null | undefined, email: string | null | undefined) => [name || "—", email].filter(Boolean).join(" · ");

/** Search text without accents, so "nguyen" finds "Nguyễn". */
export const plainText = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d").toLowerCase();
