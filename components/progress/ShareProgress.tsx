"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addDays, businessDate } from "@/lib/businessTime";
import { finished, within, type Period, type review, type trend } from "@/lib/analytics";
import { prepareCelebrations } from "@/lib/celebrate";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { liftNumber, showLift, unitName, useLiftUnit } from "@/lib/liftUnit";
import { cars, drawShare, LOOKS, type Look, type ShareSlide } from "@/lib/shareCard";
import { inLanguage, type WorkoutSession } from "@/lib/workouts";

type Props = { sessions: WorkoutSession[]; period: Period; data: ReturnType<typeof review>; bars: ReturnType<typeof trend>; today: string };

/** The progress of the period on screen as full-screen pictures, to capture or to share. */
export default function ShareProgress(props: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (!props.data.now.workouts) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="mt-3 flex min-h-12 w-full items-center justify-center rounded-xl bg-yellow-400 px-4 text-base font-bold text-black">{t("share.open")}</button>
      {open ? <Studio {...props} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function useSlides({ sessions, period, data, bars, today }: Props): ShareSlide[] {
  const { t, lang, date } = useI18n();
  const unit = useLiftUnit();
  return useMemo(() => {
    const locale = lang === "vi" ? "vi-VN" : "en-CA", at = (day: string) => `${day}T12:00:00Z`;
    const count = (n: number) => n.toLocaleString(locale), lift = (kg: number) => `${count(Math.round(liftNumber(kg, unit)))} ${unitName(unit)}`;
    const short = (day: string) => date(at(day), { day: "numeric", month: "short" });
    const month = period.kind === "month", named = date(at(period.from), { month: "long", year: "numeric" });
    const when = month ? named.charAt(0).toLocaleUpperCase(locale) + named.slice(1) : `${short(period.from)} – ${short(period.to)}`;
    const { now, records } = data;
    const trained = new Set(finished(within(sessions, period.from, data.until)).map((s) => businessDate(s.performed_at)));
    const days = [];
    for (let day = period.from; day <= period.to; day = addDays(day, 1)) days.push({ trained: trained.has(day), ahead: day > today });
    const pad = (new Date(at(period.from)).getUTCDay() + 6) % 7;
    const slides: ShareSlide[] = [{
      kind: "days", when, title: t(now.workouts === 1 ? "share.workout" : "share.workouts", { count: now.workouts }),
      weekdays: Array.from({ length: 7 }, (_, i) => t(`share.day${i + 1}` as MessageKey)), days: [...Array(pad).fill(null), ...days],
      facts: [now.volume ? { value: lift(now.volume), label: t("share.lifted") } : null, now.sets ? { value: count(now.sets), label: t("share.sets") } : null, !now.volume && !now.sets ? { value: count(now.days), label: t("share.days") } : null].filter((f) => f !== null),
    }];
    if (now.volume) slides.push({
      kind: "load", when, title: lift(now.volume), note: cars(now.volume) ? t("share.cars", { count: cars(now.volume) }) : "",
      bars: bars.map((b) => ({ label: month ? date(at(b.from), { month: "numeric" }) : `${Number(b.from.slice(8))}/${Number(b.from.slice(5, 7))}`, value: b.volume })),
      facts: [{ value: count(now.workouts), label: t("share.count") }, { value: count(now.reps), label: t("share.reps") }],
    });
    if (records.length) slides.push({
      kind: "records", when, title: t(records.length === 1 ? "share.record" : "share.records", { count: records.length }), facts: [],
      records: records.slice(0, 3).map((r) => ({ name: inLanguage(lang, r.name, r.name_en), to: `${showLift(r.to.kg, unit)} × ${r.to.reps}`, from: t("share.before", { value: `${showLift(r.from.kg, unit)} × ${r.from.reps}` }) })),
    });
    return slides;
  }, [sessions, period, data, bars, today, unit, lang, date, t]);
}

function Studio({ onClose, ...props }: Props & { onClose: () => void }) {
  const { t } = useI18n();
  const slides = useSlides(props);
  const dialog = useRef<HTMLDialogElement>(null), canvas = useRef<HTMLCanvasElement>(null), picker = useRef<HTMLInputElement>(null), start = useRef<number | null>(null);
  const [index, setIndex] = useState(0);
  const [look, setLook] = useState<Look>("yellow");
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  /** Nothing but the picture: ready for a screen capture. */
  const [bare, setBare] = useState(false);
  const [screen, setScreen] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState("");
  const slide = slides[Math.min(index, slides.length - 1)];

  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    let alive = true;
    void prepareCelebrations().then(() => { if (alive) setReady(true); });
    return () => { alive = false; el?.close(); };
  }, []);
  const paint = useCallback(() => {
    const el = canvas.current, ctx = el?.getContext("2d");
    if (!el || !ctx || !ready) return;
    const { w, h } = screen, scale = Math.min(3, window.devicePixelRatio || 1);
    el.width = Math.round(w * scale);
    el.height = Math.round(h * scale);
    drawShare(ctx, el.width, el.height, slide, look, photo);
  }, [slide, look, photo, ready, screen]);
  useEffect(() => { paint(); }, [paint]);
  useEffect(() => { const fit = () => setScreen({ w: window.innerWidth, h: window.innerHeight }); window.addEventListener("resize", fit); return () => window.removeEventListener("resize", fit); }, []);

  const turn = (by: number) => setIndex((i) => Math.min(slides.length - 1, Math.max(0, i + by)));
  async function choose(file: File | undefined) {
    if (!file) return;
    try { setPhoto(await createImageBitmap(file, { imageOrientation: "from-image" })); setLook("photo"); setMessage(""); } catch { setMessage(t("share.badPhoto")); }
  }
  async function send() {
    // Stories are 1080 x 1920 whatever the phone.
    const el = document.createElement("canvas");
    el.width = 1080;
    el.height = 1920;
    drawShare(el.getContext("2d")!, el.width, el.height, slide, look, photo);
    const blob = await new Promise<Blob | null>((done) => el.toBlob(done, "image/png"));
    if (!blob) return setMessage(t("share.failed"));
    const file = new File([blob], `fxa-${props.period.from}-${slide.kind}.png`, { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) { if ((e as Error).name === "AbortError") return; }
    }
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    setMessage(t("share.saved"));
  }

  const spoken = [slide.title, slide.when, ...slide.facts.map((f) => `${f.value} ${f.label}`), ...(slide.kind === "records" ? slide.records.map((r) => `${r.name} ${r.to}`) : [])].join(", ");
  const swatch: Record<Look, string> = { yellow: "bg-yellow-400", black: "bg-black", photo: "bg-zinc-700" };
  return (
    <dialog ref={dialog} aria-label={t("share.open")} onCancel={(e) => { e.preventDefault(); if (bare) setBare(false); else onClose(); }} className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-[#26262a] p-0 text-white">
      <div className="flex h-full flex-col">
        <div className={bare ? "h-full w-full" : "flex min-h-0 flex-1 items-center justify-center pt-[max(12px,env(safe-area-inset-top))]"}>
          <button
            type="button" aria-label={`${spoken}. ${t(bare ? "share.showButtons" : "share.fullScreen")}`}
            onPointerDown={(e) => { start.current = e.clientX; }}
            onClick={(e) => { const moved = start.current === null || !e.detail ? 0 : e.clientX - start.current; start.current = null; if (Math.abs(moved) > 40) turn(moved < 0 ? 1 : -1); else { setMessage(""); setBare(!bare); } }}
            className={`touch-pan-y select-none overflow-hidden outline-offset-4 focus-visible:outline-2 focus-visible:outline-white ${bare ? "block h-full w-full" : "h-full rounded-2xl"}`} style={bare ? undefined : { aspectRatio: `${screen.w} / ${screen.h}` }}
          >
            <canvas ref={canvas} className="pointer-events-none block h-full w-full" />
          </button>
        </div>
        <div hidden={bare} className="mx-auto w-full max-w-md px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-3">
          <div className="flex items-center justify-between gap-3">
            <button type="button" aria-label={t("share.previous")} disabled={index === 0} onClick={() => turn(-1)} className="h-12 w-12 rounded-xl border border-white/25 text-xl disabled:opacity-30">‹</button>
            <p aria-live="polite" className="text-center text-sm leading-5 text-zinc-200">{message || t("share.hint")}</p>
            <button type="button" aria-label={t("share.next")} disabled={index >= slides.length - 1} onClick={() => turn(1)} className="h-12 w-12 rounded-xl border border-white/25 text-xl disabled:opacity-30">›</button>
          </div>
          <div role="group" aria-label={t("share.background")} className="mt-3 grid grid-cols-3 gap-2">
            {LOOKS.map((l) => <button key={l} type="button" aria-pressed={look === l} onClick={() => (l === "photo" && (!photo || look === "photo") ? picker.current?.click() : setLook(l))} className={`flex min-h-12 items-center justify-center gap-2 rounded-xl border text-base font-semibold ${look === l ? "border-white bg-white/15" : "border-white/25 text-zinc-200"}`}><span aria-hidden="true" className={`h-4 w-4 rounded-full border border-white/50 ${swatch[l]}`} />{t(`share.look.${l}` as MessageKey)}</button>)}
          </div>
          <input ref={picker} type="file" accept="image/*" hidden onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; }} />
          <div className="mt-2 grid grid-cols-[auto_1fr] gap-2">
            <button type="button" onClick={onClose} className="min-h-12 rounded-xl border border-white/25 px-5 text-base font-semibold">{t("share.close")}</button>
            <button type="button" disabled={!ready} onClick={() => void send()} className="min-h-12 rounded-xl bg-yellow-400 text-base font-bold text-black disabled:opacity-50">{t("share.send")}</button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
