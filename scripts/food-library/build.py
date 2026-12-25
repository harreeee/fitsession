"""Builds the seed rows of the food library from USDA SR28 (public domain).

usage: python3 build.py <folder with FOOD_DES.txt, NUT_DATA.txt> > seed.sql
foods.txt  - single foods, copied from USDA per 100 g (or 100 ml using the listed density)
dishes.txt - Vietnamese dishes, calculated from their ingredients; loaded as "review"
fxa_dishes.txt - dishes with the figures printed in the FxA meal plan
guidance.txt - which foods start as "eat more often" or "eat less often"
"""
import json, os, re, sys

HERE, SR = os.path.dirname(os.path.abspath(__file__)), sys.argv[1]
def rows(name):
    with open(os.path.join(SR, name + ".txt"), encoding="latin-1") as f:
        for line in f:
            yield [c.strip("~") for c in line.rstrip("\r\n").split("^")]
IDS = ["208", "203", "205", "204"]  # kcal, protein, carbs, fat
nut, desc = {}, {r[0]: r[2] for r in rows("FOOD_DES")}
for r in rows("NUT_DATA"):
    if r[1] in IDS: nut.setdefault(r[0], {})[r[1]] = float(r[2])
def lines(name):
    with open(os.path.join(HERE, name), encoding="utf-8") as f:
        return [l.rstrip("\n").split("|") for l in f if l.strip() and not l.startswith("#")]
q = lambda v: "null" if v is None else "'" + str(v).replace("'", "''") + "'"
n1 = lambda v: f"{v:.1f}"
out, names = [], set()
guide = {name: row[0] for row in lines("guidance.txt") for name in row[1:]}
def add(vi, en, cat, state, unit, vals, portions, source, ref, status):
    assert vi.lower() not in names, vi
    names.add(vi.lower())
    out.append(f"({q(vi)}, {q(en)}, {q(cat)}, {q(state or None)}, {q(unit)}, {', '.join(n1(v) for v in vals)}, {q(json.dumps(portions, ensure_ascii=False))}, {q(source)}, {q(ref)}, {q(status)}, {q(guide.pop(vi, None))})")
for f in lines("foods.txt"):
    ndb, vi, en, cat, state, por = f[:6]
    unit, dens = (f[6], float(f[7])) if len(f) > 6 else ("g", 1.0)
    portions = [{"vi": p.split("=")[0].split("~")[0], "en": p.split("=")[0].split("~")[1], "amount": float(p.split("=")[1])} for p in por.split(";")]
    add(vi, en, cat, state, unit, [nut[ndb][i] * dens for i in IDS], portions, "usda", f"USDA SR28 {ndb}: {desc[ndb]}"[:200], "active")
for vi, en, pvi, pen, ing in lines("dishes.txt"):
    total, vals = 0.0, [0.0] * 4
    for part in ing.split(","):
        ndb, g = part.split(":"); g = float(g); total += g
        if ndb != "W": vals = [v + nut[ndb][i] * g / 100 for v, i in zip(vals, IDS)]
    add(vi, en, "meals", "cooked", "g", [v / total * 100 for v in vals], [{"vi": pvi, "en": pen, "amount": round(total)}], "estimate", "Calculated from USDA SR28 ingredients (g): " + ing, "review")
    print(f"{vi}: {total:.0f} g, {vals[0]:.0f} kcal, P {vals[1]:.0f}, C {vals[2]:.0f}, F {vals[3]:.0f}", file=sys.stderr)
for vi, en, total, kcal, protein, carbs, fat, ing in lines("fxa_dishes.txt"):
    assert sum(float(x) for x in re.findall(r"(\d+) g", ing)) == float(total), vi
    add(vi, en, "meals", "cooked", "g", [float(v) / float(total) * 100 for v in (kcal, protein, carbs, fat)], [{"vi": "1 phần", "en": "1 serving", "amount": int(total)}], "studio", "FxA meal plan: " + ing, "active")
assert not guide, guide
print(",\n".join(out))
print(len(out), "rows", file=sys.stderr)
