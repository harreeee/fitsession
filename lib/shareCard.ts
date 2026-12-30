// The picture people post: one full screen in FxA yellow, black, or over their own photo. Drawn on a canvas, so what is
// captured from the screen and what is sent to another app are the same. Only training is on it, never weight, measurements or food.
import { GOLD, MARK, TAGLINE, WORD } from "@/lib/brand";

export const LOOKS = ["yellow", "black", "photo"] as const;
export type Look = (typeof LOOKS)[number];
type Fact = { value: string; label: string };
export type ShareSlide = { title: string; when: string; facts: Fact[] } & (
  | { kind: "days"; weekdays: string[]; /** Monday first; null pads the first week. */ days: ({ trained: boolean; ahead: boolean } | null)[] }
  | { kind: "load"; bars: { label: string; value: number }[]; note: string }
  | { kind: "records"; records: { name: string; to: string; from: string }[] }
);

const INK = "#0c0c0d";
const DISPLAY = '"FxA Display","Arial Narrow",Arial,sans-serif';
const PLAIN = "Arial,Helvetica,sans-serif";

/** How many small cars of 1,500 kg weigh as much; nothing under two. */
export const cars = (kg: number) => (kg >= 3000 ? Math.floor(kg / 1500) : 0);

export function drawShare(ctx: CanvasRenderingContext2D, w: number, h: number, slide: ShareSlide, look: Look, photo: CanvasImageSource & { width: number; height: number } | null) {
  // A phone screen is taller than a story: everything is measured by the smaller fit.
  const u = Math.min(w / 390, h / 690), left = 28 * u, wide = w - left * 2, top = h * 0.095, bottom = h - h * 0.075;
  const ink = look === "yellow" ? INK : "#fff", strong = look === "yellow" ? INK : GOLD, ground = look === "yellow" ? GOLD : INK;
  const faint = look === "yellow" ? "rgba(12,12,13,.2)" : "rgba(255,255,255,.24)";
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, w, h);
  if (look === "photo" && photo) {
    const k = Math.max(w / photo.width, h / photo.height);
    ctx.drawImage(photo, (w - photo.width * k) / 2, (h - photo.height * k) / 2, photo.width * k, photo.height * k);
    const shade = ctx.createLinearGradient(0, 0, 0, h);
    shade.addColorStop(0, "rgba(12,12,13,.72)"); shade.addColorStop(0.3, "rgba(12,12,13,.3)"); shade.addColorStop(0.5, "rgba(12,12,13,.45)"); shade.addColorStop(1, "rgba(12,12,13,.9)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  const display = (size: number) => `italic 900 ${size}px ${DISPLAY}`, plain = (size: number, weight = 400) => `${weight} ${size}px ${PLAIN}`;
  /** The largest size up to `size` at which the text fits. */
  const fit = (text: string, size: number, room: number, font = display) => { ctx.font = font(size); const real = ctx.measureText(text).width; return real > room ? (size * room) / real : size; };
  const write = (text: string, x: number, y: number, font: string, color: string) => { ctx.font = font; ctx.fillStyle = color; ctx.fillText(text, x, y); };
  const cutTo = (text: string, room: number) => { if (ctx.measureText(text).width <= room) return text; let s = text; while (s && ctx.measureText(`${s}…`).width > room) s = s.slice(0, -1); return `${s.trimEnd()}…`; };

  // Title
  const title = slide.title.toLocaleUpperCase("vi"), big = fit(title, 104 * u, wide);
  let y = top + big * 0.8;
  write(title, left - big * 0.02, y, display(big), strong);
  // Vietnamese capitals carry marks below the line.
  y += big * 0.22 + 19 * u;
  write(slide.when, left, y, plain(17 * u, 700), ink);

  // Logo, and the numbers above it
  const logo = (118 * u) / 1400.4;
  ctx.save();
  ctx.translate(left, bottom - 217.1 * logo);
  ctx.scale(logo, logo);
  ctx.fillStyle = strong;
  for (const stroke of MARK) ctx.fill(new Path2D(stroke.d));
  ctx.fill(new Path2D(WORD + TAGLINE), "evenodd");
  ctx.restore();
  const base = bottom - 217.1 * logo - 34 * u, first = slide.facts.length > 1 ? wide * 0.6 : wide;
  slide.facts.forEach((f, i) => {
    const x = left + (i ? first : 0), room = (i ? wide - first : first) - (i ? 0 : 16 * u);
    write(f.value, x, base - 20 * u, display(fit(f.value, 46 * u, room)), ink);
    ctx.font = plain(14 * u, 700);
    write(cutTo(f.label, room), x, base, plain(14 * u, 700), ink);
  });

  const from = y + 26 * u, to = base - (slide.facts.length ? 78 : 10) * u, low = look === "photo";
  /** Where a block of this height starts: in the middle, or low over a photo so that it does not cover a face. */
  const place = (height: number) => (low ? to - height : (from + to - height) / 2);
  if (slide.kind === "days") {
    // Every day of training is a weight plate; the others are the peg it would hang on.
    // A week has room for large plates, each with its day under it.
    const week = slide.days.length <= 7, across = week ? 4 : 7, head = week ? 0 : 22 * u, under = week ? 24 * u : 0;
    const rows = Math.ceil(slide.days.length / across), col = wide / across, row = Math.min(col * 1.04 + under, (to - from - head) / rows), r = Math.min(col, row - under) * 0.45;
    const start = place(rows * row + head);
    ctx.textAlign = "center";
    slide.weekdays.forEach((d, i) => (week ? write(d, left + col * ((i % across) + 0.5), start + row * Math.floor(i / across) + row - 8 * u, plain(15 * u, 700), ink) : write(d, left + col * (i + 0.5), start + 12 * u, plain(13 * u, 700), ink)));
    ctx.textAlign = "left";
    slide.days.forEach((d, i) => {
      if (!d) return;
      const x = left + col * ((i % across) + 0.5), cy = start + head + row * Math.floor(i / across) + (row - under) / 2;
      const ring = (radius: number, reverse = false) => { ctx.moveTo(x + radius, cy); ctx.arc(x, cy, radius, 0, Math.PI * 2, reverse); };
      ctx.beginPath();
      if (d.trained) { ctx.fillStyle = strong; ring(r); ring(r * 0.76, true); ring(r * 0.68); ring(r * 0.2, true); ctx.fill(); }
      else { ctx.fillStyle = faint; ring(r * (d.ahead ? 0.1 : 0.2)); ctx.fill(); }
    });
  } else if (slide.kind === "load") {
    // The barbell is the chart: a plate for each period, as tall as what was lifted in it.
    const max = Math.max(...slide.bars.map((b) => b.value), 1), n = slide.bars.length, tall = Math.min(to - from - 64 * u, (low ? 170 : 250) * u), col = (wide - 26 * u) / n, tail = slide.note ? 62 * u : 30 * u, axis = place(tall + tail) + tall / 2;
    ctx.fillStyle = ink;
    ctx.fillRect(0, axis - 5 * u, w, 10 * u);
    ctx.fillRect(left - 4 * u, axis - 15 * u, 9 * u, 30 * u);
    slide.bars.forEach((b, i) => {
      const x = left + 14 * u + col * i, size = b.value ? Math.max(22 * u, (b.value / max) * tall) : 0, last = i === n - 1;
      if (size) { ctx.fillStyle = look === "yellow" ? (last ? INK : "#fff") : last ? GOLD : "#fff"; ctx.beginPath(); ctx.roundRect(x, axis - size / 2, col - 5 * u, size, 6 * u); ctx.fill(); }
      ctx.textAlign = "center";
      write(b.label, x + (col - 5 * u) / 2, axis + tall / 2 + 22 * u, plain(12 * u, 700), ink);
      ctx.textAlign = "left";
    });
    if (slide.note) write(slide.note, left, axis + tall / 2 + 54 * u, plain(fit(slide.note, 17 * u, wide, (s) => plain(s, 700)), 700), ink);
  } else {
    const n = slide.records.length, step = Math.min((low ? 96 : 118) * u, (to - from) / n), size = Math.min(58 * u, step * 0.5);
    slide.records.forEach((r, i) => {
      const y0 = place(step * n) + step * i;
      ctx.font = plain(17 * u, 700);
      write(cutTo(r.name, wide), left, y0 + 18 * u, plain(17 * u, 700), ink);
      const fitted = fit(r.to, size, wide * 0.72);
      write(r.to, left, y0 + 22 * u + size * 0.82, display(fitted), strong);
      const after = left + ctx.measureText(r.to).width + 14 * u;
      write(r.from, after, y0 + 22 * u + size * 0.82, plain(fit(r.from, 15 * u, left + wide - after, plain)), ink);
    });
  }
}
