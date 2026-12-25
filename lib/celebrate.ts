// Short celebration effects: the welcome after signing in, and goals reached.
//
// Plain DOM in a shadow root, not React: the welcome starts on the sign-in page and must
// keep playing while the app moves to the next one. Every effect can be skipped with a tap,
// and people who ask their phone for less motion get a still version.

const Y = "#facc15";
const K = "#0c0c0d";
const OUT = "cubic-bezier(.16,1,.3,1)";
const SLAM = "cubic-bezier(.3,1.5,.5,1)";
const FONT = '"FxA Display","Arial Narrow",Arial,sans-serif';

// The FxA mark in the strokes it is built from (444 x 217), so each can fly in on its own line.
export const MARK = [
  { d: "M0 0H178V36H4L0 32Z", from: [-1, 0] },
  { d: "M0 92 4 88H178V124H30L42 136V217H0Z", from: [-1.15, 0] },
  { d: "M178 0H215L295 80 277 98 178 0Z", from: [-0.8, -0.8] },
  { d: "M178 124H215L338 0H301Z", from: [0.8, -0.8] },
  { d: "M394 0H444V217H402V172L414 160H307L343 124H402V45L230 217H178Z", from: [-1, 1] },
] as const;
export const WORD = "M544 0H656V23H571V55H655V78H571V137H544ZM672 0H699V137H672ZM712 0H829V23H784V137H757V23H712ZM842 0H887L949 114H951V0H977V137H933L869 23V137H842ZM996 0H1107V23H1022V55H1105V78H1022V114H1108V137H996ZM1206 136C1237 133 1255 119 1255 97C1255 80 1245 69 1224 63C1219 62 1219 62 1185 56C1155 51 1152 50 1150 42C1147 30 1160 22 1184 22C1209 22 1222 31 1225 49C1226 50 1226 51 1226 52L1227 52L1239 52C1254 52 1253 53 1252 48C1247 12 1211 -7 1164 2C1112 11 1108 62 1158 74C1161 74 1165 75 1186 79C1217 84 1216 84 1221 86C1226 89 1229 94 1228 101C1226 110 1215 115 1192 115C1165 115 1151 105 1147 85C1146 81 1148 82 1133 82C1118 82 1119 81 1120 86C1125 116 1147 134 1181 136C1183 136 1185 137 1185 137C1187 137 1202 136 1206 136ZM1350 136C1382 133 1400 119 1400 97C1400 81 1390 69 1370 63C1364 62 1363 62 1329 56C1299 51 1296 49 1295 40C1294 28 1306 22 1329 22C1354 22 1367 30 1370 48C1371 53 1370 52 1384 52C1400 52 1398 53 1397 47C1393 22 1375 6 1347 1C1316 -4 1284 5 1274 21C1264 36 1268 55 1282 65C1291 71 1298 73 1317 76C1322 77 1328 78 1330 78C1333 79 1338 80 1342 80C1362 84 1365 85 1369 88C1379 97 1372 110 1356 113C1322 120 1297 109 1292 85C1291 81 1293 82 1278 82C1263 82 1264 81 1265 86C1269 116 1291 134 1328 136C1332 137 1346 137 1350 136Z";

/** Sent by the first page after signing in when its content is on screen. */
export const HOME_READY = "fxa:home-ready";

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

let fonts: Promise<unknown> | null = null;
/** Loads the display font ahead of time, so the first effect does not start in a fallback font. */
export function prepareCelebrations(base = "/fonts/") {
  fonts ||= Promise.all(
    [
      ["latin", "U+0000-00FF,U+2013-2014,U+2019,U+2212"],
      ["vietnamese", "U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9"],
    ].map(async ([subset, unicodeRange]) => {
      const face = new FontFace("FxA Display", `url(${base}barlow-condensed-${subset}-900-italic.woff2)`, { weight: "900", style: "italic", unicodeRange });
      document.fonts.add(await face.load());
    }),
  ).catch(() => undefined);
  return fonts;
}

function open(css: string, z = 2147483000) {
  const host = document.createElement("div");
  host.dataset.celebration = "";
  host.style.cssText = `position:fixed;inset:0;z-index:${z};pointer-events:none`;
  const root = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = `*{box-sizing:border-box;margin:0}.d{font:italic 900 1em/.9 ${FONT};text-transform:uppercase;letter-spacing:-.005em}${css}`;
  root.append(style);
  document.body.append(host);
  return { host, root };
}

function add(parent: ParentNode, className: string, html = "", tag = "div") {
  const node = document.createElement(tag);
  node.className = className;
  node.innerHTML = html;
  parent.append(node);
  return node as HTMLElement;
}
/** Text from people and the database is never read as HTML. */
function text(parent: ParentNode, className: string, value: string, tag = "div") {
  const node = add(parent, className, "", tag);
  node.textContent = value;
  return node;
}
const play = (el: Element, frames: Keyframe[], duration: number, delay = 0, easing = OUT) => el.animate(frames, { duration, delay, easing, fill: "both" });

/** Paper confetti on a canvas; pieces turn, slow down and fall. */
function confetti(root: ParentNode, colors: string[], sources: { x: number; y: number; angle: number }[], count = 60) {
  const canvas = add(root, "c", "", "canvas") as HTMLCanvasElement;
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = w * ratio;
  canvas.height = h * ratio;
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.scale(ratio, ratio);
  const power = Math.sqrt(h) * 48;
  const bits = sources.flatMap((s) =>
    Array.from({ length: count }, (_, i) => {
      const angle = s.angle + (Math.random() - 0.5) * 1.1;
      const speed = power * (0.35 + Math.random() * 0.75);
      return { x: s.x * w, y: s.y * h, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, a: Math.random() * 6, va: (Math.random() - 0.5) * 14, f: Math.random() * 6, vf: 6 + Math.random() * 9, w: 6 + Math.random() * 7, h: 9 + Math.random() * 9, color: colors[i % colors.length] };
    }),
  );
  let last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min(0.032, (now - last) / 1000);
    last = now;
    ctx.clearRect(0, 0, w, h);
    let live = false;
    for (const b of bits) {
      const drag = Math.pow(0.12, dt);
      b.vx *= drag;
      b.vy = b.vy * drag + 1150 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.a += b.va * dt;
      b.f += b.vf * dt;
      if (b.y > h + 30) continue;
      live = true;
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.a);
      ctx.scale(1, Math.cos(b.f));
      ctx.fillStyle = b.color;
      ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
      ctx.restore();
    }
    if (live && canvas.isConnected) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}

let welcoming = false;
/**
 * After signing in: the strokes of the FxA mark lock together, then the screen splits along
 * the mark's own 45 degree line and opens onto the app. About 1.8 s; waits a little longer
 * for `ready` when the next page is still loading.
 */
export async function playWelcome({ greeting, name, ready }: { greeting: string; name: string; ready?: Promise<unknown> }) {
  if (welcoming) return;
  welcoming = true;
  const { host, root } = open(`
    .half,.stage{position:absolute;inset:0}.half{will-change:transform}
    .stage{background:${K};box-shadow:0 0 0 200vmax ${K};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:26px}
    .logo{position:relative;width:min(66vw,340px);aspect-ratio:444/308}
    .logo svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible;fill:${Y}}
    .hi{overflow:hidden;padding:.12em .2em;font-size:clamp(25px,7.4vw,38px);line-height:1.12;color:#fff;text-align:center;max-width:92vw}
    .hi>div{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding-right:.1em}
    .edge{position:absolute;left:50%;top:50%;width:300vmax;height:14px;margin:-7px 0 0 -150vmax;background:${Y};transform:rotate(-45deg) scaleX(0)}`);
  host.style.pointerEvents = "auto";
  const done = () => {
    host.remove();
    welcoming = false;
  };
  try {
    const half = add(root, "half");
    const stage = add(half, "stage");
    const logo = add(stage, "logo");
    const strokes = MARK.map((s) => add(logo, "", `<svg viewBox="0 0 444 308" aria-hidden="true"><path d="${s.d}"/></svg>`).firstElementChild as SVGElement);
    const word = add(logo, "", `<svg viewBox="0 0 444 308" aria-hidden="true"><path transform="translate(-282.2 237) scale(.5187)" fill="#fff" d="${WORD}"/></svg>`).firstElementChild as SVGElement;
    const line = text(add(stage, "hi d"), "", name ? `${greeting} ${name}` : greeting);

    if (reduced()) {
      play(half, [{ opacity: 0 }, { opacity: 1 }], 150);
      await wait(900);
      await play(half, [{ opacity: 1 }, { opacity: 0 }], 250).finished;
      return;
    }
    let skip = () => {};
    const skipped = new Promise<void>((resolve) => (skip = resolve));
    host.addEventListener("pointerdown", () => skip(), { once: true });

    // Far enough to start outside the screen on a phone and on a desktop.
    const size = (window.innerWidth + logo.clientWidth) * 0.62 + window.innerHeight * 0.2;
    strokes.forEach((el, i) => {
      const [x, y] = MARK[i].from;
      play(el, [{ transform: `translate(${x * size}px,${y * size}px)` }, { transform: "none" }], 430, i * 55, "cubic-bezier(.2,.85,.25,1)");
    });
    play(logo, [{ transform: "scale(1)", filter: "brightness(1)" }, { transform: "scale(1.07)", filter: "brightness(1.7)", offset: 0.25 }, { transform: "scale(1)", filter: "brightness(1)" }], 340, 470, "ease-out");
    play(word, [{ clipPath: "inset(72% 100% 0 0)" }, { clipPath: "inset(72% 0 0 0)" }], 380, 500);
    play(line, [{ transform: "translateY(115%)" }, { transform: "none" }], 420, 640);

    await Promise.race([skipped, Promise.all([wait(1230), Promise.race([Promise.resolve(ready).catch(() => undefined), wait(2300)])])]);

    // Split along x + y = centre, which is the direction of the long stroke of the A.
    stage.getAnimations({ subtree: true }).forEach((a) => a.finish());
    const other = half.cloneNode(true) as HTMLElement;
    root.append(other);
    const far = window.innerWidth + window.innerHeight;
    const c = `calc(50% + ${far}px) calc(50% - ${far}px),calc(50% - ${far}px) calc(50% + ${far}px)`;
    half.style.clipPath = `polygon(${c},calc(50% - ${2 * far}px) calc(50% - ${far}px))`;
    other.style.clipPath = `polygon(${c},calc(50% + ${2 * far}px) calc(50% + ${far}px))`;
    for (const side of [half, other]) play(add(side, "edge"), [{ transform: "rotate(-45deg) scaleX(0)" }, { transform: "rotate(-45deg) scaleX(1)" }], 260, 0, "cubic-bezier(.5,0,.2,1)");
    host.style.pointerEvents = "none";
    const move = far * 0.38;
    play(half, [{ transform: "none" }, { transform: `translate(${-move}px,${-move}px)` }], 520, 150, "cubic-bezier(.7,0,.25,1)");
    await play(other, [{ transform: "none" }, { transform: `translate(${move}px,${move}px)` }], 520, 150, "cubic-bezier(.7,0,.25,1)").finished;
  } catch {
    /* An old browser without these animations: simply show the app. */
  } finally {
    done();
  }
}

/** Target weight reached: the dial closes on the target, then the screen floods with FxA yellow. */
export function playGoalReached(o: { title: string; from: number; to: number; unit: string; detail: string; action: string }) {
  const { host, root } = open(`
    .bg,.flood,.in{position:absolute;inset:0}.bg{background:${K}}
    .flood{left:50%;top:36%;right:auto;bottom:auto;width:10px;height:10px;margin:-5px;border-radius:50%;background:${Y};transform:scale(0)}
    .in{display:flex;flex-direction:column;align-items:center;padding:0 20px max(26px,env(safe-area-inset-bottom));color:#fff;text-align:center}
    .dial{position:absolute;left:50%;top:36%;width:min(74vw,38vh,340px);aspect-ratio:1;transform:translate(-50%,-50%)}
    .dial svg{position:absolute;inset:0;width:100%;height:100%}
    .num{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;font-size:min(27vw,14vh,124px);font-variant-numeric:tabular-nums}
    .num span{font-size:.3em;margin-top:.16em}
    .low{position:absolute;left:20px;right:20px;top:calc(36% + min(37vw,19vh,170px) + 3.2vh);color:#111}
    .title{font-size:min(23vw,12vh,120px);line-height:1.08;text-wrap:balance}
    .detail{margin-top:14px;font:700 17px/1.4 Arial,sans-serif}
    button{position:absolute;left:20px;right:20px;bottom:max(26px,env(safe-area-inset-bottom));max-width:420px;margin:auto;min-height:56px;border:0;border-radius:18px;background:#111;color:${Y};font:900 17px Arial,sans-serif;cursor:pointer}
    button:focus-visible{outline:3px solid #fff;outline-offset:3px}`);
  host.style.pointerEvents = "auto";
  host.setAttribute("role", "dialog");
  host.setAttribute("aria-modal", "true");
  host.setAttribute("aria-label", `${o.title}. ${o.to.toFixed(1)} ${o.unit}. ${o.detail}`);
  const still = reduced();
  const before = document.activeElement as HTMLElement | null;
  const bg = add(root, "bg");
  const flood = add(root, "flood");
  const inner = add(root, "in");
  const ticks = Array.from({ length: 60 }, (_, i) => `<path d="M100 5V${i % 5 ? 11 : 16}" transform="rotate(${i * 6} 100 100)"/>`).join("");
  const dial = add(inner, "dial", `<svg viewBox="0 0 200 200" fill="none" stroke="currentColor" aria-hidden="true"><g stroke-width="1.6" opacity=".45">${ticks}</g><circle class="ring" cx="100" cy="100" r="80" stroke="${Y}" stroke-width="9" pathLength="1" stroke-dasharray="1 1" transform="rotate(-90 100 100)"/></svg>`);
  const ring = dial.querySelector(".ring") as SVGCircleElement;
  const num = add(dial, "num d");
  const value = text(num, "", o.from.toFixed(1), "b");
  value.style.fontWeight = "900";
  text(num, "", o.unit, "span");
  const low = add(inner, "low");
  const title = text(low, "title d", o.title);
  const detail = text(low, "detail", o.detail);
  const button = text(inner, "", o.action, "button") as HTMLButtonElement;

  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    window.removeEventListener("keydown", onKey, true);
    before?.focus?.({ preventScroll: true });
    const end = play(host, [{ opacity: 1 }, { opacity: 0 }], 220, 0, "ease-in");
    end.onfinish = () => host.remove();
  };
  function onKey(event: KeyboardEvent) {
    if (event.key === "Escape") close();
    // The button is the only control: keep focus on it.
    if (event.key === "Tab") event.preventDefault();
  }
  button.addEventListener("click", close);
  window.addEventListener("keydown", onKey, true);

  const COUNT = still ? 0 : 1150;
  const cover = (Math.hypot(window.innerWidth, window.innerHeight) * 2) / 10;
  if (still) {
    value.textContent = o.to.toFixed(1);
    bg.style.background = Y;
    inner.style.color = "#111";
    ring.setAttribute("stroke", "#111");
    button.focus({ preventScroll: true });
    return;
  }
  play(bg, [{ opacity: 0 }, { opacity: 1 }], 200);
  play(dial, [{ transform: "translate(-50%,-50%) scale(.7)", opacity: 0 }, { transform: "translate(-50%,-50%)", opacity: 1 }], 380);
  const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const start = performance.now() + 220;
  const step = (now: number) => {
    const p = Math.min(1, Math.max(0, (now - start) / COUNT));
    value.textContent = (o.from + (o.to - o.from) * ease(p)).toFixed(1);
    ring.style.strokeDashoffset = String(1 - ease(p));
    if (p < 1) return void requestAnimationFrame(step);
    // Locked in.
    navigator.vibrate?.([30, 50, 90]);
    play(flood, [{ transform: "scale(0)" }, { transform: `scale(${cover})` }], 520, 0, "cubic-bezier(.6,0,.2,1)");
    play(inner, [{ color: "#fff" }, { color: "#111" }], 160, 60);
    play(ring, [{ stroke: Y }, { stroke: "#111" }], 160, 60);
    play(num, [{ transform: "scale(1)" }, { transform: "scale(1.2)", offset: 0.3 }, { transform: "scale(1)" }], 460, 0, "ease-out");
    confetti(root, ["#111", "#fff", "#a16207", "#fff"], [{ x: -0.02, y: 0.56, angle: -1.05 }, { x: 1.02, y: 0.56, angle: -2.09 }]);
  };
  ring.style.strokeDashoffset = "1";
  requestAnimationFrame(step);
  const at = 220 + COUNT;
  play(title, [{ transform: "scale(1.9)", opacity: 0 }, { transform: "scale(1)", opacity: 1 }], 340, at + 200, SLAM);
  play(detail, [{ transform: "translateY(14px)", opacity: 0 }, { transform: "none", opacity: 1 }], 380, at + 430);
  play(button, [{ transform: "translateY(24px)", opacity: 0 }, { transform: "none", opacity: 1 }], 380, at + 560).finished.then(() => button.focus({ preventScroll: true })).catch(() => undefined);
}

/**
 * A small badge at the top that never blocks the screen: a goal reached, a session saved, a
 * document sent. `roll` shows the sessions left turning over to the new number; `icon: "sent"`
 * sends off a paper plane.
 */
export function playBadge(o: { value: string; label: string; roll?: { from: number; to: number } | null; icon?: "tick" | "sent" }) {
  document.querySelectorAll("[data-celebration=badge]").forEach((el) => el.remove());
  const { host, root } = open(`
    .b{position:absolute;left:50%;top:max(14px,env(safe-area-inset-top));display:flex;align-items:center;gap:14px;width:max-content;max-width:calc(100vw - 24px);padding:12px 24px 12px 14px;border-radius:26px;background:${Y};color:#111;transform:translateX(-50%);box-shadow:0 14px 40px rgba(0,0,0,.55)}
    svg{width:54px;height:54px;flex:none;overflow:visible}
    .v{font-size:31px;white-space:nowrap}.l{margin-top:3px;font:700 14px/1.3 Arial,sans-serif}
    .t{position:relative;flex:none;width:58px;height:58px;overflow:hidden;border-radius:16px;background:#111;color:${Y};font-size:38px;font-variant-numeric:tabular-nums}
    .t div{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding-right:.08em}.t.s{font-size:28px}`);
  host.dataset.celebration = "badge";
  host.setAttribute("role", "status");
  const rays = Array.from({ length: 12 }, (_, i) => `<path class="r" d="M27 -3V-11" transform="rotate(${i * 30} 27 27)" pathLength="1" stroke-dasharray="1 1"/>`).join("");
  const plane = `<svg viewBox="0 0 54 54" aria-hidden="true"><g class="p"><path d="M4 26 50 6 38 48 25 34Z" fill="#111"/><path d="M25 34 50 6 20 30 21 45Z" fill="#111" opacity=".55"/></g></svg>`;
  const ring = `<svg viewBox="0 0 54 54" fill="none" stroke="#111" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="27" cy="27" r="23" opacity=".18"/><circle class="o" cx="27" cy="27" r="23" pathLength="1" stroke-dasharray="1 1" transform="rotate(-90 27 27)"/><path class="k" d="m17 28 7 7 13-15" pathLength="1" stroke-dasharray="1 1"/><g stroke-width="3">${rays}</g></svg>`;
  const badge = add(root, "b", o.roll ? "" : o.icon === "sent" ? plane : ring);
  let turn: HTMLElement[] = [];
  if (o.roll) {
    const tile = add(badge, `t d${Math.max(o.roll.from, o.roll.to) > 99 ? " s" : ""}`);
    tile.setAttribute("aria-hidden", "true"); // The label says the number in words.
    turn = [text(tile, "", String(o.roll.from)), text(tile, "", String(o.roll.to))];
  }
  const words = add(badge, "");
  text(words, "v d", o.value);
  text(words, "l", o.label);
  const still = reduced();
  const draw = (selector: string, duration: number, delay: number) => badge.querySelectorAll(selector).forEach((el) => play(el, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], still ? 1 : duration, still ? 0 : delay, "cubic-bezier(.6,0,.2,1)"));
  const hidden = still ? { transform: "translateX(-50%)", opacity: 0 } : { transform: "translate(-50%,-140%)", opacity: 1 };
  const shown = { transform: "translateX(-50%)", opacity: 1 };
  play(badge, [hidden, shown], 460, 0, still ? "linear" : SLAM);
  draw(".o", 620, 260);
  draw(".k", 240, 820);
  badge.querySelectorAll(".r").forEach((el) => play(el, [{ strokeDashoffset: 1, opacity: 1 }, { strokeDashoffset: 0, opacity: 1, offset: 0.4 }, { strokeDashoffset: -1, opacity: 0 }], still ? 1 : 420, still ? 0 : 860, "ease-out"));
  if (turn.length) {
    play(turn[0], [{ transform: "none" }, { transform: "translateY(-100%)" }], still ? 1 : 420, still ? 0 : 620, "cubic-bezier(.7,0,.2,1)");
    play(turn[1], [{ transform: "translateY(100%)" }, { transform: "none" }], still ? 1 : 420, still ? 0 : 620, "cubic-bezier(.7,0,.2,1)");
  }
  const flight = badge.querySelector(".p");
  if (flight && !still) play(flight, [{ transform: "translate(-70px,56px) scale(.5)", opacity: 0 }, { transform: "translate(5px,-5px) scale(1.08)", opacity: 1, offset: 0.75 }, { transform: "none", opacity: 1 }], 620, 300);
  if (!still) play(badge, [{ scale: "1" }, { scale: "1.06" }, { scale: "1" }], 260, 860, "ease-out");
  play(badge, [shown, hidden], 300, 3200, "ease-in").onfinish = () => host.remove();
}

/** Workout saved: plates slide onto the bar. A personal best adds one more, in gold. */
export function playWorkoutDone(o: { title: string; detail: string; best?: { label: string; detail: string } | null }) {
  const { host, root } = open(`
    .bg{position:absolute;inset:0;background:${K}}
    .in{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:20px;color:#fff;text-align:center}
    svg{width:min(100vw,560px);overflow:visible}
    .title{margin-top:26px;font-size:min(18vw,96px);line-height:1.1;text-wrap:balance}.detail{margin-top:12px;font:700 17px/1.4 Arial,sans-serif;color:#d4d4d8}
    .best{margin-top:26px;max-width:100%;padding:14px 26px 13px;background:${Y};color:#111;transform:rotate(-3deg)}
    .bl{font-size:min(9.5vw,46px);line-height:1}.bd{margin-top:5px;font:700 16px/1.3 Arial,sans-serif}`);
  host.style.pointerEvents = "auto";
  host.setAttribute("role", "status");
  const still = reduced();
  const bg = add(root, "bg");
  const inner = add(root, "in");
  const plates = [
    { x: 92, w: 20, h: 132, c: "#fafafa" },
    { x: 115, w: 18, h: 112, c: "#a1a1aa" },
    { x: 136, w: 14, h: 82, c: "#71717a" },
  ];
  if (o.best) plates.splice(0, plates.length, { x: 92, w: 18, h: 122, c: "#fafafa" }, { x: 113, w: 16, h: 102, c: "#a1a1aa" }, { x: 132, w: 22, h: 142, c: Y });
  const side = (dir: 1 | -1) => plates.map((p, i) => `<rect class="p" data-i="${i}" data-dir="${dir}" x="${dir > 0 ? 200 + p.x : 200 - p.x - p.w}" y="${80 - p.h / 2}" width="${p.w}" height="${p.h}" rx="5" fill="${p.c}"/>`).join("");
  const art = add(inner, "", `<svg viewBox="0 0 400 160" aria-hidden="true"><g class="bar"><rect x="22" y="76" width="356" height="8" rx="4" fill="#52525b"/><rect x="112" y="74" width="176" height="12" rx="3" fill="#d4d4d8"/><rect x="104" y="66" width="8" height="28" rx="2" fill="#d4d4d8"/><rect x="288" y="66" width="8" height="28" rx="2" fill="#d4d4d8"/>${side(-1)}${side(1)}</g></svg>`);
  art.style.cssText = "width:min(100vw,560px)";
  const title = text(inner, "title d", o.title);
  const detail = text(inner, "detail", o.detail);
  const close = () => {
    const end = play(host, [{ opacity: 1 }, { opacity: 0 }], 200, 0, "ease-in");
    end.onfinish = () => host.remove();
  };
  const timer = window.setTimeout(close, o.best ? 4200 : 3000);
  host.addEventListener("pointerdown", () => {
    window.clearTimeout(timer);
    close();
  }, { once: true });

  let best: HTMLElement | null = null;
  if (o.best) {
    best = add(inner, "best");
    text(best, "bl d", o.best.label);
    text(best, "bd", o.best.detail);
  }
  if (still) return;
  play(bg, [{ opacity: 0 }, { opacity: 1 }], 180);
  const bar = art.querySelector(".bar") as SVGGElement;
  play(bar, [{ opacity: 0, transform: "scaleX(.4)" }, { opacity: 1, transform: "none" }], 260);
  bar.style.transformOrigin = "200px 80px";
  const land = (i: number) => 240 + i * 170 + (o.best && i === 2 ? 420 : 0);
  art.querySelectorAll<SVGRectElement>(".p").forEach((el) => {
    const i = Number(el.dataset.i);
    play(el, [{ transform: `translateX(${Number(el.dataset.dir) * 230}px)`, opacity: 0 }, { opacity: 1, offset: 0.3 }, { transform: "none", opacity: 1 }], 260, land(i), "cubic-bezier(.5,0,.6,1)");
  });
  plates.forEach((_, i) => play(art, [{ transform: "none" }, { transform: `translateY(${i === 2 ? 7 : 3}px)` }, { transform: "none" }], 170, land(i) + 250, "ease-out"));
  play(title, [{ transform: "translateY(24px)", opacity: 0 }, { transform: "none", opacity: 1 }], 380, 640);
  play(detail, [{ transform: "translateY(14px)", opacity: 0 }, { transform: "none", opacity: 1 }], 380, 740);
  if (best) {
    const at = land(2) + 260;
    play(best, [{ transform: "rotate(-3deg) scale(2)", opacity: 0 }, { transform: "rotate(-3deg) scale(1)", opacity: 1 }], 300, at, SLAM);
    window.setTimeout(() => {
      if (!host.isConnected) return;
      navigator.vibrate?.([40, 40, 60]);
      confetti(root, [Y, "#fff", "#a16207"], [{ x: 0.12, y: 0.42, angle: -1.9 }, { x: 0.88, y: 0.42, angle: -1.24 }], 34);
    }, at);
  }
}

/** Every waiting meal reviewed: the last cards are ticked and leave, and the table is clear. */
export function playAllClear(o: { title: string; detail: string }) {
  const { host, root } = open(`
    .bg{position:absolute;inset:0;background:${K}}
    .in{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:20px;color:#fff;text-align:center}
    .deck{position:relative;width:min(46vw,190px);aspect-ratio:4/5}
    .card{position:absolute;inset:0;border-radius:22px;background:#fafafa;overflow:hidden}
    .card svg{position:absolute;inset:0;width:100%;height:100%}
    .last{border-radius:50%;inset:auto 0;top:10%;aspect-ratio:1;background:${Y}}
    .title{margin-top:30px;font-size:min(17vw,92px);line-height:1.1;text-wrap:balance}.detail{margin-top:12px;font:700 17px/1.4 Arial,sans-serif;color:#d4d4d8}`);
  host.style.pointerEvents = "auto";
  host.setAttribute("role", "status");
  const still = reduced();
  const bg = add(root, "bg");
  const inner = add(root, "in");
  const deck = add(inner, "deck");
  const tick = (color: string, width: number) => `<path class="k" d="m62 128 26 26 50-58" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1 1"/>`;
  const last = add(deck, "card last", `<svg viewBox="0 0 200 200" aria-hidden="true"><g transform="translate(0 -25)">${tick("#111", 17)}</g></svg>`);
  // A plate with a different meal on each card.
  const food = [
    `<path d="M62 96a38 38 0 0 1 76 0Z" fill="#a16207"/><circle cx="82" cy="122" r="15" fill="#4d7c0f"/><circle cx="116" cy="122" r="18" fill="#c2410c"/>`,
    `<circle cx="84" cy="96" r="20" fill="#4d7c0f"/><path d="M104 84h34v44h-34z" fill="#b45309"/><circle cx="82" cy="130" r="13" fill="#facc15"/>`,
    `<path d="M66 88h68l-10 46H76Z" fill="#ea580c"/><circle cx="88" cy="90" r="12" fill="#65a30d"/><circle cx="114" cy="90" r="12" fill="#fde68a"/>`,
  ];
  const cards = still ? [] : food.map((dish) => add(deck, "card", `<svg viewBox="0 0 200 250" aria-hidden="true"><circle cx="100" cy="106" r="66" fill="#e4e4e7"/><circle cx="100" cy="106" r="54" fill="#fff"/>${dish}<rect x="40" y="196" width="78" height="12" rx="6" fill="#d4d4d8"/><rect x="40" y="216" width="48" height="12" rx="6" fill="#e4e4e7"/><g class="ok" transform="translate(116 158) scale(.42)"><circle cx="100" cy="125" r="78" fill="${Y}"/>${tick("#111", 20)}</g></svg>`)).reverse();
  const title = text(inner, "title d", o.title);
  const detail = text(inner, "detail", o.detail);
  const close = () => {
    const end = play(host, [{ opacity: 1 }, { opacity: 0 }], 200, 0, "ease-in");
    end.onfinish = () => host.remove();
  };
  const timer = window.setTimeout(close, 2900);
  host.addEventListener("pointerdown", () => {
    window.clearTimeout(timer);
    close();
  }, { once: true });
  if (still) return;
  play(bg, [{ opacity: 0 }, { opacity: 1 }], 180);
  cards.forEach((card, i) => {
    const at = 260 + i * 270;
    const tilt = i === 0 ? 0 : i % 2 ? 5 : -5;
    const side = i % 2 ? -1 : 1;
    card.style.zIndex = String(9 - i);
    play(card, [{ transform: `translateY(40px) rotate(${tilt}deg)`, opacity: 0 }, { transform: `rotate(${tilt}deg)`, opacity: 1 }], 240, i * 30);
    play(card.querySelector(".k") as Element, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], 150, at);
    play(card.querySelector(".ok") as Element, [{ opacity: 0 }, { opacity: 1 }], 80, at - 30);
    card.animate([{ transform: `rotate(${tilt}deg)` }, { transform: `translate(${side * (window.innerWidth * 0.62 + 160)}px,-60px) rotate(${side * 34}deg)` }], { duration: 380, delay: at + 170, easing: "cubic-bezier(.6,0,.9,.6)", fill: "forwards" });
  });
  const at = 260 + cards.length * 270 + 130;
  play(last, [{ transform: "scale(.4)", opacity: 0 }, { transform: "none", opacity: 1 }], 340, at, SLAM);
  play(last.querySelector(".k") as Element, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], 260, at + 160, "cubic-bezier(.6,0,.2,1)");
  play(title, [{ transform: "translateY(24px)", opacity: 0 }, { transform: "none", opacity: 1 }], 380, at + 120);
  play(detail, [{ transform: "translateY(14px)", opacity: 0 }, { transform: "none", opacity: 1 }], 380, at + 220);
}
