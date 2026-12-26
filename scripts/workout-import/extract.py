"""Reads the 21 source PDFs and writes source.json: one workout per PDF, every row in order.

Usage: python3 extract.py <folder with the PDFs> <source.json>      (needs pdftotext)

Nothing is guessed. A cell the PDF cuts off with an ellipsis keeps only its complete parts, and
the row is listed under "review". Names are completed from the exercise list of the same PDF.
"""
import hashlib, json, pathlib, re, subprocess, sys

PROGRAMS = {"Day": "Day 1–6", "GM-01": "GM-01", "GM-02": "GM-02", "GM-03": "GM-03", "GM-04": "GM-04"}
ROW = re.compile(r"^\s*(▶)?\s*(\S.*?)\s{2,}(\S.*)$")
PRESCRIPTION = re.compile(r"^(\d+ sets?\b|\d[\d\-–]* ?(reps|sec|min|breaths)\b)")


def seconds(text):
    m = re.search(r"(?:(\d+) min)?\s*(?:(\d+) sec)?", text.strip())
    return int(m[1] or 0) * 60 + int(m[2] or 0)


def norm(name):
    return re.sub(r"\s+", " ", name).strip()


def join(lines):
    """Lines of a paragraph, with words broken after their hyphen put back together."""
    return re.sub(r"(\w)- (\w)", r"\1-\2", norm(" ".join(lines)))


def drop_cut(lines):
    """A line on a page break is drawn twice, the first time with letters missing. Keeps the whole one."""
    letters = lambda t: re.sub(r"[^a-z]", "", t.lower())
    out = []
    for i, line in enumerate(lines):
        rest = iter(letters(lines[i + 1])) if i + 1 < len(lines) else iter("")
        if letters(line) and all(ch in rest for ch in letters(line)) and len(letters(line)) > 0.3 * len(letters(lines[i + 1])):
            continue
        out.append(line)
    return out


def tracking(lines):
    """Exercise names with their number of set columns, from the tracking sheet."""
    start = next(i for i, l in enumerate(lines) if l.strip().startswith("Exercise Name"))
    end = next(i for i, l in enumerate(lines) if l.strip().startswith("Previous Stats"))
    rows, body = [], [re.sub(r"\bDismiss\b", " ", l) for l in lines[start + 1 : end]]
    body = [l for l in body if l.strip()]
    i = 0
    while i < len(body):
        line = body[i]
        name = re.split(r"\s{2,}", line.strip())[0]
        sets = len(re.findall(r"\breps\b", line))
        if name in ("Distance", "Time", "Levels/Incline", "Calories burnt", "km", "kg") or name.startswith("reps"):
            i += 1
            continue
        # A long name wraps around its own row of set cells.
        if i + 2 < len(body) and body[i + 1].strip().startswith("reps") and not sets and not re.search(r"\breps\b", body[i + 2]):
            rows.append([norm(name + " " + body[i + 2]), len(re.findall(r"\breps\b", body[i + 1]))])
            i += 3
            continue
        # The row on a page break is printed twice, the second time with its cells cut ("eps").
        if rows and rows[-1][0] == norm(name) and re.search(r"(^|\s)eps\b", line):
            i += 1
            continue
        rows.append([norm(name), sets if "Speed" not in line else None])
        i += 1
    return rows


def parse(path):
    raw = subprocess.run(["pdftotext", "-layout", str(path), "-"], capture_output=True, text=True, check=True).stdout
    lines = [l.rstrip() for l in raw.replace("\f", "\n").split("\n")]
    meta = next(i for i, l in enumerate(lines) if "Regular workout" in l)
    title = norm(next(l for l in reversed(lines[:meta]) if l.strip()))
    updated = re.search(r"last updated on (.+?)\.", lines[meta])[1]
    estimate = norm(next(l for l in lines[meta:] if "est. " in l)).replace("est. ", "")
    sheet = tracking(lines)
    names = [n for n, _ in sheet]
    eq = next(i for i, l in enumerate(lines) if l.strip() == "Equipment")
    equipment = [e for e in re.split(r"\s{2,}", next(l for l in lines[eq + 1 :] if l.strip()).strip())]

    # Instructions: the paragraph in the workout card.
    start, instructions = eq + 1, None
    ins = next((i for i, l in enumerate(lines) if l.strip() == "Instructions"), None)
    first_row = None
    for i in range(ins or eq, len(lines)):
        m = ROW.match(lines[i])
        if m and PRESCRIPTION.match(m[3]):
            first_row = i
            break
    if ins:
        end = first_row
        if re.match(r"\s*(Superset|Circuit) of", lines[end - 1] or ""):
            end -= 1
        instructions = join(lines[ins + 1 : end])

    # Where the exercise descriptions start: the first list row whose name stands alone on a line.
    sheet_at = next(i for i, l in enumerate(lines) if l.strip().startswith("Tracking Sheet"))
    items, group, letters, detail_at = [], None, iter("ABCDEF"), None
    i = first_row
    while i < sheet_at:
        line = re.sub(r"\s*Dismiss", "", lines[i])
        text = line.strip()
        g = re.match(r"(Superset|Circuit) of (\d+) (sets|rounds)$", text)
        rest = re.match(r"Rest for (.+)$", text)
        m = ROW.match(line)
        if g:
            group = {"type": g[1].lower(), "sets": int(g[2]), "label": next(letters)}
        elif text.startswith("Repeat new"):
            group = None
        elif rest and items:
            items[-1]["rest_text"], items[-1]["rest_seconds"] = text, seconds(rest[1])
        elif m and PRESCRIPTION.match(m[3]):
            cells = re.split(r"\s{2,}", m[3])
            presc, rest_cell = cells[0], next((c for c in cells[1:] if c.startswith("Rest")), None)
            # A cell split over two lines: "Rest 1 min 15 sec between" stands above its row.
            if rest_cell is None and re.match(r"\s*Rest .* between$", lines[i - 1]) and lines[i + 1].strip() == "sets":
                rest_cell = norm(lines[i - 1]) + " sets"
            if ";" not in presc and lines[i + 1].strip().startswith("per side;"):
                presc = f"{presc} {norm(lines[i + 1])}"
            row = {"printed_name": m[2], "prescription": presc, "group": group and dict(group), "rest_text": rest_cell,
                   "rest_seconds": seconds(re.sub(r"^Rest ", "", rest_cell)) if rest_cell else None}
            # A row cut by the page break is printed again on the next page.
            if items and items[-1]["printed_name"] == m[2] and items[-1]["prescription"] == presc and names.count(m[2]) == 1:
                pass
            else:
                items.append(row)
        elif text and text in names and not group:
            detail_at = i
            break
        elif text and not re.match(r"(sets|▶|per side;.*|Rest .* between)$", text):
            raise SystemExit(f"{path.name}: unread line in the exercise list: {text!r}")
        i += 1

    if len(items) != len(sheet):
        raise SystemExit(f"{path.name}: {len(items)} rows, tracking sheet has {len(sheet)}")
    for item, (full, sheet_sets) in zip(items, sheet):
        printed = item.pop("printed_name")
        if not full.startswith(printed.rstrip("… ").strip()):
            raise SystemExit(f"{path.name}: {printed!r} does not match {full!r}")
        item["name"], item["tracking_sets"] = full, sheet_sets

    # Descriptions, by exercise. Text drawn twice at a page break is dropped.
    details, current = {}, None
    for line in lines[detail_at or sheet_at : sheet_at]:
        text = norm(line.replace("Dismiss", " ").replace("▶", ""))
        if text in names:
            if text != current:
                current = text
                details.setdefault(text, [])
        elif text and current:
            details[current].append(text)
    head = title.split()[0]
    return {
        "source_file": path.name, "sha256": hashlib.sha256(path.read_bytes()).hexdigest(), "source_updated": updated,
        "program": PROGRAMS[head], "title": title, "estimate": estimate, "equipment": equipment, "instructions": instructions,
        "items": items, "details": {k: drop_cut(v) for k, v in details.items() if v},
    }


if __name__ == "__main__":
    files = sorted(pathlib.Path(sys.argv[1]).glob("*.pdf"))
    data = [parse(f) for f in files]
    pathlib.Path(sys.argv[2]).write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n")
    print(len(data), "workouts,", sum(len(w["items"]) for w in data), "rows,", len({i["name"] for w in data for i in w["items"]}), "printed names")
