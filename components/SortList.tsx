"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useI18n } from "@/lib/i18n";

const ROW = 60;

/** Names in rows of one height: drag the handle to move a row, or use the arrow buttons or arrow keys. */
export default function SortList({ items, onChange }: { items: { id: string; name: string }[]; onChange: (ids: string[]) => void }) {
  const { t } = useI18n();
  const list = useRef<HTMLOListElement>(null);
  const [drag, setDrag] = useState<{ id: string; from: number; to: number; startY: number; dy: number } | null>(null);
  const [said, setSaid] = useState("");

  function move(from: number, to: number) {
    if (to < 0 || to >= items.length || to === from) return;
    const ids = items.map((item) => item.id);
    ids.splice(to, 0, ...ids.splice(from, 1));
    onChange(ids);
    setSaid(t("sort.moved", { name: items[from].name, place: to + 1 }));
  }
  function start(event: PointerEvent<HTMLButtonElement>, index: number) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ id: items[index].id, from: index, to: index, startY: event.clientY + window.scrollY, dy: 0 });
  }
  function follow(event: PointerEvent<HTMLButtonElement>) {
    if (!drag) return;
    // A long list scrolls when the finger reaches the edge of the screen.
    if (event.clientY < 90) window.scrollBy(0, -14);
    else if (event.clientY > window.innerHeight - 110) window.scrollBy(0, 14);
    const dy = event.clientY + window.scrollY - drag.startY;
    setDrag({ ...drag, dy, to: Math.min(items.length - 1, Math.max(0, drag.from + Math.round(dy / ROW))) });
  }
  function drop() {
    if (drag) move(drag.from, drag.to);
    setDrag(null);
  }
  function key(event: KeyboardEvent, index: number) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    move(index, index + (event.key === "ArrowUp" ? -1 : 1));
  }
  function shift(index: number) {
    if (!drag) return 0;
    if (index === drag.from) return drag.dy;
    if (index > drag.from && index <= drag.to) return -ROW;
    if (index < drag.from && index >= drag.to) return ROW;
    return 0;
  }
  const arrow = "flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-lg text-zinc-200 disabled:opacity-25";
  return (
    <>
      <ol ref={list} className="mt-3 overflow-hidden rounded-2xl border border-yellow-400/40 bg-black/40">
        {items.map((item, index) => (
          <li key={item.id} style={{ height: ROW, transform: `translateY(${shift(index)}px)` }}
            className={`flex items-center gap-1 border-b border-white/10 px-1 last:border-b-0 ${drag?.id === item.id ? "relative z-10 bg-[#2a2410]" : drag ? "transition-transform duration-150 motion-reduce:transition-none" : ""}`}>
            <button type="button" aria-label={t("sort.handle", { name: item.name })} onPointerDown={(e) => start(e, index)} onPointerMove={follow} onPointerUp={drop} onPointerCancel={() => setDrag(null)} onKeyDown={(e) => key(e, index)}
              className="flex h-12 w-12 shrink-0 cursor-grab touch-none select-none items-center justify-center text-2xl text-yellow-300">≡</button>
            <span className="line-clamp-2 min-w-0 flex-1 text-base leading-5 text-white">{item.name}</span>
            <button type="button" aria-label={t("sort.up", { name: item.name })} disabled={index === 0} onClick={() => move(index, index - 1)} className={arrow}>↑</button>
            <button type="button" aria-label={t("sort.down", { name: item.name })} disabled={index === items.length - 1} onClick={() => move(index, index + 1)} className={arrow}>↓</button>
          </li>
        ))}
      </ol>
      <p role="status" className="sr-only">{said}</p>
    </>
  );
}
