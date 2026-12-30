// The picture people post: everything stays inside it on any screen, and only training is on it.
require('./register.cjs');
const Module = require('node:module'); const path = require('node:path'); const fs = require('node:fs');
const resolve = Module._resolveFilename;
Module._resolveFilename = function (name, ...rest) { return resolve.call(this, name.startsWith('@/') ? path.join(__dirname, '..', `${name.slice(2)}.ts`) : name, ...rest); };
global.Path2D = class {};
const { test } = require('node:test'); const assert = require('node:assert/strict');
const { drawShare, cars, LOOKS } = require('../lib/shareCard.ts');
const pen = () => { const texts = []; const px = (f) => Number(f.match(/([\d.]+)px/)[1]); const base = { font: '10px x', textAlign: 'left', texts, measureText(t) { return { width: t.length * px(this.font) * 0.52 }; }, fillText(t, x, y) { const width = this.measureText(t).width; texts.push({ t, from: this.textAlign === 'center' ? x - width / 2 : x, to: this.textAlign === 'center' ? x + width / 2 : x + width, y }); }, createLinearGradient: () => ({ addColorStop() {} }) }; return new Proxy(base, { get: (o, k) => (k in o ? o[k] : () => {}) }); };
const facts = [{ value: '1.234.567 kg', label: 'tổng mức tạ đã nâng' }, { value: '1.234', label: 'set chính' }], day = { trained: true, ahead: false }, when = 'Tháng 12 năm 2026';
const slides = [
  { kind: 'days', title: '31 buổi tập', when, facts, weekdays: ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'], days: [...Array(6).fill(null), ...Array(31).fill(day)] },
  { kind: 'days', title: '3 buổi tập', when, facts: [], weekdays: ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'], days: Array(7).fill(day) },
  { kind: 'load', title: '1.234.567 lbs', when, facts, note: 'Nặng bằng khoảng 823 chiếc xe hơi 1,5 tấn.', bars: Array.from({ length: 8 }, (_, i) => ({ label: `28/${i + 1}`, value: i * 1000 })) },
  { kind: 'records', title: '3 kỷ lục mới', when, facts: [], records: Array(3).fill({ name: 'Đẩy ngực dốc lên với tạ đơn tay nắm trung tính rất dài', to: '142,5 kg × 12', from: 'trước đó 137,5 kg × 12' }) },
];
test('nothing is cut off, on small and tall phones and in a story', () => {
  for (const [w, h] of [[320, 568], [390, 844], [430, 932], [1080, 1920]]) for (const look of LOOKS) for (const slide of slides) {
    const ctx = pen(); drawShare(ctx, w, h, slide, look, look === 'photo' ? { width: 300, height: 400 } : null);
    for (const x of ctx.texts) assert.ok(x.from >= 0 && x.to <= w + 0.5 && x.y > h * 0.05 && x.y < h * 0.97, `${w}x${h} ${look} ${slide.kind}: ${x.t} ${x.from} ${x.to} ${x.y}`);
    const rows = [...new Set(ctx.texts.map((x) => Math.round(x.y)))].sort((a, b) => a - b); assert.ok(rows.length > 1);
  }
});
test('the comparison with cars is plain arithmetic, and left out for little', () => { assert.deepEqual([0, 2999, 3000, 4499, 92160].map(cars), [0, 0, 2, 2, 61]); });
test('body weight, measurements and food never reach the picture', () => { const code = fs.readFileSync(path.join(__dirname, '../components/progress/ShareProgress.tsx'), 'utf8'); assert.doesNotMatch(code, /weights|measured|nutrition|bodyChange/i); });
