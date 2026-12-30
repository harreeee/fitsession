"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { CHAT_BUCKET, CHAT_PAGE, chatPhotoUrls, loadThread, mergeItems, uploadChatPhoto, type ChatItem, type ChatKind, type ChatThreadData } from "@/lib/chat";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { PhotoError, preparePhoto, type PreparedPhoto } from "@/lib/photoUpload";
import { supabase } from "@/lib/supabaseClient";

const KINDS: ChatKind[] = ["all", "meal", "transform"];
const REFRESH = 8000;

/** One client's group chat: messages, logged meal photos and transform photos, each open to replies. */
export default function ChatThread({ clientId, userId, viewer, replyToMeal, onLeave, startText }: { clientId: string; userId: string; viewer: "client" | "staff"; replyToMeal?: string | null; onLeave?: () => void; startText?: string }) {
  const { t, date, time } = useI18n();
  const [kind, setKind] = useState<ChatKind>("all");
  const [data, setData] = useState<Omit<ChatThreadData, "items"> | null>(null);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [more, setMore] = useState(false);
  const [photos, setPhotos] = useState<ReadonlyMap<string, string>>(new Map());
  const [reply, setReply] = useState<ChatItem | null>(null);
  const [text, setText] = useState(startText || "");
  const [photo, setPhoto] = useState<PreparedPhoto | null>(null);
  const [photoKind, setPhotoKind] = useState<"transform" | "other">("transform");
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [closed, setClosed] = useState(false);
  const [zoom, setZoom] = useState<{ url: string; alt: string } | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const known = useRef<ReadonlyMap<string, string>>(new Map());
  const draft = useRef<{ id: string; path?: string } | null>(null);
  const picked = useRef<"transform" | "other">("transform");
  const file = useRef<HTMLInputElement>(null);
  const wanted = useRef(replyToMeal);

  const addPhotos = useCallback(async (list: ChatItem[]) => {
    const urls = await chatPhotoUrls(list, known.current);
    if (!urls.size) return;
    known.current = new Map([...known.current, ...urls]);
    setPhotos(known.current);
  }, []);
  // Follow the conversation until the reader scrolls up; photos that finish loading keep it there.
  const follow = useRef(true);
  const toEnd = () => { follow.current = true; window.setTimeout(() => window.scrollTo(0, document.documentElement.scrollHeight), 60); };
  useEffect(() => {
    const watch = () => { follow.current = window.innerHeight + window.scrollY > document.documentElement.scrollHeight - 260; };
    window.addEventListener("wheel", watch, { passive: true });
    window.addEventListener("touchmove", watch, { passive: true });
    return () => { window.removeEventListener("wheel", watch); window.removeEventListener("touchmove", watch); };
  }, []);

  useEffect(() => {
    let alive = true;
    let first = true;
    const load = async () => {
      if (!first && document.visibilityState !== "visible") return;
      try {
        const thread = await loadThread(clientId, kind);
        if (!alive) return;
        // New content scrolls into view only for someone already at the bottom.
        const atEnd = first || window.innerHeight + window.scrollY > document.documentElement.scrollHeight - 260;
        const start = first;
        first = false;
        setData({ client: thread.client, coaches: thread.coaches });
        setItems((current) => mergeItems(start ? [] : current, thread.items));
        if (start) setMore(thread.items.length === CHAT_PAGE);
        const meal = wanted.current && thread.items.find((item) => item.id === wanted.current);
        if (meal) { setReply(meal); wanted.current = null; }
        if (atEnd) toEnd();
        void addPhotos(thread.items);
        void supabase.rpc("chat_mark_read", { p_client_id: clientId }).then(() => undefined);
      } catch (error) {
        if (!alive) return;
        if (/CHAT_CLOSED|ACCOUNT_PAUSED/.test(String((error as Error)?.message))) setClosed(true);
        else if (first) setMessage(t("chat.loadFailed"));
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), REFRESH);
    const wake = () => void load();
    document.addEventListener("visibilitychange", wake);
    return () => { alive = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", wake); };
  }, [clientId, kind, addPhotos, t]);

  async function older() {
    const last = items[items.length - 1];
    if (!last) return;
    const height = document.documentElement.scrollHeight;
    follow.current = false;
    try {
      const thread = await loadThread(clientId, kind, last.at);
      setItems((current) => mergeItems(current, thread.items));
      setMore(thread.items.length === CHAT_PAGE);
      void addPhotos(thread.items);
      requestAnimationFrame(() => window.scrollBy(0, document.documentElement.scrollHeight - height));
    } catch { setMessage(t("chat.loadFailed")); }
  }

  async function choosePhoto(chosen: File | undefined) {
    if (!chosen) return;
    setMenu(false);
    setMessage(t("meal.photoPreparing"));
    try {
      setPhoto(await preparePhoto(chosen));
      setPhotoKind(picked.current);
      draft.current = null;
      setMessage("");
    } catch (error) { setMessage(t(error instanceof PhotoError && error.reason === "type" ? "meal.photoType" : "meal.photoUnreadable")); }
  }

  async function send() {
    if (busy || (!text.trim() && !photo)) return;
    setBusy(true);
    setMessage("");
    // The same id is used again after a failed attempt, so a message is never stored twice.
    draft.current ??= { id: crypto.randomUUID() };
    try {
      if (photo && !draft.current.path) draft.current.path = await uploadChatPhoto(clientId, userId, photo.blob);
      const { error } = await supabase.rpc("chat_send", {
        p_id: draft.current.id, p_client_id: clientId, p_body: text, p_photo_path: draft.current.path ?? null, p_photo_kind: draft.current.path ? photoKind : null,
        p_reply_to: reply?.type === "message" ? reply.id : null, p_reply_meal: reply?.type === "meal" ? reply.id : null,
      });
      if (error) throw error;
      draft.current = null;
      setText("");
      setPhoto(null);
      setReply(null);
      const thread = await loadThread(clientId, kind);
      setItems((current) => mergeItems(current, thread.items));
      void addPhotos(thread.items);
      toEnd();
    } catch (error) {
      const reason = String((error as Error)?.message);
      setMessage(t(/CHAT_NO_COACH/.test(reason) ? "chat.noCoach" : /CHAT_PAUSED/.test(reason) ? "chat.paused" : /CHAT_SLOW/.test(reason) ? "chat.slow" : "chat.sendFailed"));
    }
    setBusy(false);
  }

  async function remove(item: ChatItem) {
    if (!window.confirm(t("chat.deleteAsk"))) return;
    const { data: path, error } = await supabase.rpc("chat_delete", { p_id: item.id });
    if (error) return setMessage(t("chat.sendFailed"));
    if (path) await supabase.storage.from(CHAT_BUCKET).remove([String(path)]);
    setItems((current) => current.map((row) => (row.id === item.id ? { ...row, deleted: true, body: null, photo_path: null } : row)));
  }

  const label = (item: Pick<ChatItem, "type" | "meal_type" | "photo_kind">) =>
    item.type === "meal" ? t("chat.mealPhoto", { meal: t(`meal.type.${item.meal_type}` as MessageKey) }) : item.photo_kind === "transform" ? t("chat.transform") : t("chat.photo");
  const who = (item: ChatItem) => (item.mine ? t("chat.you") : item.sender_name || t("chat.studio"));
  const startReply = (item: ChatItem) => { setReply(item); draft.current = null; field.current?.focus(); };
  const picture = (path: string | null, alt: string, className: string) => {
    const url = path ? photos.get(path) : null;
    if (!path) return null;
    // eslint-disable-next-line @next/next/no-img-element -- short-lived private link
    return url ? <img src={url} alt={alt} onLoad={() => { if (follow.current) window.scrollTo(0, document.documentElement.scrollHeight); }} className={className} /> : <span className={`${className} flex items-center justify-center bg-white/10 text-sm text-zinc-300`}>…</span>;
  };

  if (closed) return <p className="rounded-2xl border border-white/20 p-5 text-base text-zinc-200">{t("chat.closed")}</p>;
  const shown = [...items].reverse();
  const canSend = data && !data.client.paused && (viewer === "staff" || data.coaches.length > 0);
  const dayOf = (item: ChatItem) => date(item.at, { weekday: "short", day: "numeric", month: "short" });

  return (
    <div className="flex min-h-[60vh] flex-col">
      {data ? (
        <p className="text-sm leading-6 text-zinc-300">
          {t("chat.members")}: {[viewer === "staff" ? data.client.name : t("chat.you"), ...data.coaches.map((c) => `${c.full_name || "—"} (${c.part === "pt" ? "PT" : "Nutrition Coach"})`), t("chat.studio")].join(", ")}.
          {onLeave ? <button type="button" onClick={onLeave} className="ml-2 min-h-11 font-semibold text-yellow-300">{t("chat.leave")}</button> : null}
        </p>
      ) : null}
      <div role="tablist" className="my-3 grid grid-cols-3 gap-1 rounded-2xl bg-white/[0.08] p-1">
        {KINDS.map((key) => <button key={key} type="button" role="tab" aria-selected={kind === key} onClick={() => setKind(key)} className={`min-h-11 rounded-xl text-sm font-bold ${kind === key ? "bg-yellow-400 text-black" : "text-zinc-200"}`}>{t(`chat.tab.${key}` as MessageKey)}</button>)}
      </div>

      {more ? <button type="button" onClick={older} className="mx-auto min-h-11 px-4 text-sm font-semibold text-yellow-300">{t("chat.older")}</button> : null}
      {data && !shown.length ? <p className="my-10 text-center text-base text-zinc-300">{t(kind === "all" ? "chat.empty" : "chat.emptyPhotos")}</p> : null}
      <ol aria-live="polite" className="flex-1 space-y-3 pb-3">
        {shown.map((item, index) => {
          const day = dayOf(item);
          const newDay = index === 0 || day !== dayOf(shown[index - 1]);
          return (
            <li key={item.id}>
              {newDay ? <p className="my-3 text-center text-sm text-zinc-400">{day}</p> : null}
              <div className={`flex flex-col ${item.mine ? "items-end" : "items-start"}`}>
                <p className="mb-1 px-1 text-sm text-zinc-300">{who(item)}{item.sender_role === "admin" && !item.mine ? ` · ${t("chat.studio")}` : item.sender_role === "trainer" || data?.coaches.some((c) => c.part === "pt" && c.id === item.sender_id) ? ` · ${t(item.reply?.type === "meal" ? "chat.ptComment" : "chat.pt")}` : ""} · {time(item.at)}</p>
                <div className={`max-w-[86%] overflow-hidden rounded-2xl ${item.deleted ? "border border-white/20" : item.mine ? "bg-[#4a3a10]" : "bg-[#262626]"}`}>
                  {item.reply ? (
                    <div className="flex items-center gap-3 border-l-4 border-yellow-400 bg-black/30 p-2 pr-3">
                      {picture(item.reply.photo_path, "", "h-14 w-14 shrink-0 rounded-lg object-cover")}
                      <span className="min-w-0 text-sm">
                        <span className="block font-semibold text-yellow-200">{item.reply.type === "meal" ? label({ type: "meal", meal_type: item.reply.meal_type, photo_kind: null }) : item.reply.photo_kind ? label({ type: "message", meal_type: null, photo_kind: item.reply.photo_kind as "transform" | "other" }) : item.reply.name || t("chat.studio")}</span>
                        {item.reply.type === "message" && item.reply.deleted ? <span className="text-zinc-300">{t("chat.deleted")}</span> : item.reply.body ? <span className="line-clamp-2 break-words text-zinc-200">{item.reply.body}</span> : null}
                      </span>
                    </div>
                  ) : null}
                  {item.photo_path ? (
                    <button type="button" onClick={() => { const url = photos.get(item.photo_path!); if (url) setZoom({ url, alt: label(item) }); }} className="block w-full text-left">
                      {picture(item.photo_path, label(item), "max-h-80 min-h-32 w-full min-w-52 object-cover")}
                      <span className="block px-3 pt-2 text-sm font-bold text-yellow-200">{label(item)}</span>
                    </button>
                  ) : null}
                  {item.deleted ? <p className="px-3 py-2 text-base italic text-zinc-300">{t("chat.deleted")}</p> : item.body ? <p className="whitespace-pre-wrap break-words px-3 py-2 text-base leading-6 text-white">{item.body}</p> : null}
                </div>
                {item.deleted ? null : (
                  <div className="flex gap-4 px-1">
                    {canSend ? <button type="button" onClick={() => startReply(item)} aria-label={`${t("chat.reply")}: ${item.body || label(item)}`} className="min-h-11 text-sm font-semibold text-yellow-300">{t("chat.reply")}</button> : null}
                    {item.mine && item.type === "message" ? <button type="button" onClick={() => void remove(item)} className="min-h-11 text-sm text-zinc-300">{t("chat.delete")}</button> : null}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {data && !canSend ? <p className="rounded-2xl border border-amber-300/40 bg-amber-300/10 p-4 text-base text-amber-50">{t(data.client.paused ? "chat.paused" : "chat.noCoach")}</p> : null}
      {canSend ? (
        <div className={`sticky z-20 -mx-1 rounded-2xl border border-white/20 bg-[#161616] p-2 shadow-2xl ${viewer === "client" ? "bottom-[calc(88px+env(safe-area-inset-bottom))]" : "bottom-[calc(84px+env(safe-area-inset-bottom))] md:bottom-4"}`}>
          {reply ? (
            <div className="mb-2 flex items-center gap-3 rounded-xl border-l-4 border-yellow-400 bg-black/40 p-2">
              {picture(reply.photo_path, "", "h-12 w-12 shrink-0 rounded-lg object-cover")}
              <p className="min-w-0 flex-1 text-sm"><b className="block text-yellow-200">{t("chat.replyTo", { name: reply.photo_path ? label(reply) : who(reply) })}</b>{reply.body ? <span className="line-clamp-1 text-zinc-200">{reply.body}</span> : null}</p>
              <button type="button" onClick={() => setReply(null)} aria-label={t("common.cancel")} className="h-11 w-11 shrink-0 text-xl text-zinc-200">×</button>
            </div>
          ) : null}
          {photo ? (
            <div className="mb-2 flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element -- local preview */}
              <img src={photo.previewUrl} alt={t(photoKind === "transform" ? "chat.transform" : "chat.photo")} className="h-20 w-20 rounded-xl object-cover" />
              <p className="flex-1 text-base font-semibold">{t(photoKind === "transform" ? "chat.transform" : "chat.photo")}</p>
              <button type="button" onClick={() => { setPhoto(null); draft.current = null; }} aria-label={t("common.cancel")} className="h-11 w-11 text-xl text-zinc-200">×</button>
            </div>
          ) : null}
          {menu ? (
            <div className="mb-2 grid gap-2 sm:grid-cols-3">
              {viewer === "client" ? <Link href="/client/nutrition" className="flex min-h-12 items-center rounded-xl border border-white/20 px-3 text-base font-semibold">{t("chat.sendMeal")}</Link> : null}
              {(viewer === "client" ? ["transform", "other"] as const : ["other"] as const).map((key) => (
                <button key={key} type="button" onClick={() => { picked.current = key; file.current?.click(); }} className="min-h-12 rounded-xl border border-white/20 px-3 text-left text-base font-semibold">{t(key === "transform" ? "chat.sendTransform" : "chat.sendPhoto")}</button>
              ))}
            </div>
          ) : null}
          {message ? <p role="alert" className="px-2 pb-2 text-sm text-amber-100">{message}</p> : null}
          <div className="flex items-end gap-2">
            <button type="button" aria-expanded={menu} aria-label={t("chat.addPhoto")} onClick={() => setMenu(!menu)} className="h-12 w-12 shrink-0 rounded-xl border border-white/20 text-2xl leading-none text-yellow-300">+</button>
            <input ref={file} type="file" accept="image/*,.heic,.heif" className="hidden" onChange={(e) => { void choosePhoto(e.target.files?.[0]); e.target.value = ""; }} />
            <textarea ref={field} rows={Math.min(5, Math.max(1, text.split("\n").length))} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} aria-label={t("chat.write")} placeholder={t("chat.write")} className="min-h-12 flex-1 resize-none rounded-xl border border-white/20 bg-black px-3 py-3 text-base text-white outline-none focus:border-yellow-400" />
            <button type="button" disabled={busy || (!text.trim() && !photo)} onClick={() => void send()} className="min-h-12 shrink-0 rounded-xl bg-yellow-400 px-4 text-base font-bold text-black disabled:opacity-40">{busy ? "…" : t("chat.send")}</button>
          </div>
        </div>
      ) : message ? <p role="alert" className="text-sm text-amber-100">{message}</p> : null}

      {zoom ? (
        <div role="dialog" aria-modal="true" aria-label={zoom.alt} onKeyDown={(e) => { if (e.key === "Escape") setZoom(null); }} className="fixed inset-0 z-[200] flex items-center justify-center bg-black/95 p-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- short-lived private link */}
          <img src={zoom.url} alt={zoom.alt} className="max-h-full max-w-full object-contain" />
          <button type="button" autoFocus onClick={() => setZoom(null)} className="absolute right-3 top-[max(12px,env(safe-area-inset-top))] min-h-12 rounded-xl bg-white px-5 text-base font-bold text-black">{t("common.close")}</button>
        </div>
      ) : null}
    </div>
  );
}
