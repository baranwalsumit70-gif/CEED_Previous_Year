#!/usr/bin/env python3
"""
Turn a question-paper PDF into question images + a DRAFT data file for you to review.

    pip install pymupdf pillow
    python tools/extract_pdf.py "C:/papers/UCEED_2027_Question_Paper.pdf" --exam uceed --year 2027 ^
           --sections NAT:14:4:0 MSQ:15:4:1:partial MCQ:28:3:0.71 --duration 120

--sections  one entry per section, in paper order:  TYPE:COUNT:MARKS:NEGATIVE[:partial]
            Copy these from the official paper's instruction page. NEGATIVE is written without a minus sign.

It writes
    questions/uceed2027/q01.webp ...   one image per question (existing images are kept, see --overwrite)
    data/uceed/2027.json               questions (never contains answers)
    answers/uceed_2027.json            every answer set to "TBD" (never overwritten if it exists)

How it works: it finds each question number (Q.01, Q.1 or 1.) on the left margin and crops down to the next
one, following the question onto the next page when needed. ALWAYS look through the images afterwards.
"""
import argparse
import json
import re
import sys
from pathlib import Path

import pymupdf
from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parent.parent
ZOOM = 2.6            # 72 dpi * 2.6 = about 187 dpi, sharp on phones and laptops
PAD = 8               # white space kept around each question (points)
SECTION_NAMES = {"NAT": "Numerical Answer Type", "MSQ": "Multiple Select Questions", "MCQ": "Multiple Choice Questions"}
STOP = re.compile(r"^(PART\b|Section\s+(\d|[A-C]|I+)\b\s*[:\-\u2013(]?|End of|END OF|\(?The following question contains)")
LABEL = re.compile(r"^(?:Q\s*\.?\s*0*(\d{1,3})[.:]?|0*(\d{1,3})\.)$")


def lines_of(page):
    """Text lines as (rect, text), top to bottom."""
    out = []
    for block in page.get_text("dict")["blocks"]:
        for line in block.get("lines", []):
            text = "".join(s["text"] for s in line["spans"]).strip()
            if text:
                out.append((pymupdf.Rect(line["bbox"]), text))
    return sorted(out, key=lambda x: (x[0].y0, x[0].x0))


def body_limits(page):
    """Top and bottom of the page without the running header and the 'Page x of y' footer."""
    top, bottom = 0, page.rect.height
    for r, text in lines_of(page):
        running = re.search(r"Page\s*\d+\s*of\s*\d+", text) or re.match(r"^U?CEED\s*20\d\d\b", text)
        if running and r.y1 < 66:
            top = max(top, r.y1 + 1)
        elif running and r.y0 > page.rect.height - 80:
            bottom = min(bottom, r.y0 - 1)
    return top, bottom


def find_labels(doc, total):
    """Question numbers 1..total in order: {n: (page index, label rect)}."""
    found, want = {}, 1
    for pi, page in enumerate(doc):
        words = sorted(page.get_text("words"), key=lambda w: (round(w[1]), w[0]))
        for w in words:
            m = LABEL.match(w[4])
            num = int(m.group(1) or m.group(2)) if m else 0
            # a "Q.16" straight after question 14 means number 15 is inside a picture: skip it, main() reports it
            if m and m.group(1) and num == want + 1 and num <= total and w[0] < 110:
                want = num
            if m and want <= total and num == want and w[0] < 110:
                # "1." is also used in the instruction list: wait until the first section heading was seen
                if want == 1 and not m.group(1) and not any(re.match(r"^Section A\b.*Questions$", t) for _, t in lines_of(page)):
                    continue
                found[want] = (pi, pymupdf.Rect(w[:4]))
                want += 1
    return found


def regions(doc, labels, n):
    """Page areas that belong to question n (usually one, two when it continues on the next page)."""
    pi, rect = labels[n]
    later = [labels[k] for k in sorted(labels) if k > n][:1]
    # the last question runs until the next heading (PART B, End of ...)
    end_page, end_y = (later[0][0], later[0][1].y0 - 3) if later else (min(len(doc) - 1, pi + 1), None)
    out = []
    for p in range(pi, end_page + 1):
        page = doc[p]
        top, bottom = body_limits(page)
        y0 = rect.y0 - 3 if p == pi else top
        y1 = end_y if (p == end_page and end_y is not None) else bottom
        # a new section heading ends the question
        stop = [r.y0 for r, t in lines_of(page) if STOP.match(t) and r.y0 > y0 + 4 and r.x0 < 260 and r.y0 < y1]
        if stop:
            y1 = min(stop) - 3
        if y1 - y0 > 4:
            out.append((p, y0, y1))
        if stop:
            break
    return out


def crop_width(doc):
    """Left and right crop edges for the whole paper: the text column, widened if a picture sticks out."""
    w = doc[0].rect.width
    x0, x1 = 60, w - 60
    for page in doc:
        for info in page.get_image_info():
            b = info["bbox"]
            if b[2] - b[0] < w * 0.92:  # ignore full-page scans
                x0, x1 = min(x0, b[0] - 3), max(x1, b[2] + 3)
    return max(x0, 24), min(x1, w - 24)


def render(doc, labels, n, x0, x1):
    pi, rect = labels[n]
    parts = []
    for p, y0, y1 in regions(doc, labels, n):
        pix = doc[p].get_pixmap(matrix=pymupdf.Matrix(ZOOM, ZOOM), clip=pymupdf.Rect(x0, y0, x1, y1), alpha=False)
        im = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
        if p == pi:  # the site shows its own question number, so blank the printed one
            box = [int((rect.x0 - x0 - 1) * ZOOM), int((rect.y0 - y0 - 1) * ZOOM), int((rect.x1 - x0 + 1) * ZOOM), int((rect.y1 - y0 + 1) * ZOOM)]
            im.paste((255, 255, 255), [max(0, box[0]), max(0, box[1]), box[2], box[3]])
        ink = ImageChops.difference(im, Image.new("RGB", im.size, (255, 255, 255))).convert("L").point(lambda v: 255 if v > 24 else 0).getbbox()
        if ink:
            pad = int(PAD * ZOOM)
            parts.append(im.crop((0, max(0, ink[1] - pad), im.width, min(im.height, ink[3] + pad))))
    if not parts:
        return None
    out = Image.new("RGB", (parts[0].width, sum(i.height for i in parts)), (255, 255, 255))
    y = 0
    for i in parts:
        out.paste(i, (0, y))
        y += i.height
    return out


def question_text(doc, labels, n):
    pieces = []
    for p, y0, y1 in regions(doc, labels, n):
        pieces.append(doc[p].get_text("text", clip=pymupdf.Rect(0, y0, doc[p].rect.width, y1)))
    text = re.sub(r"\s+", " ", " ".join(pieces)).strip()
    return re.sub(r"^(Q\s*\.?\s*\d+[.:]?|\d+\.)\s*", "", text)


def parse_sections(specs):
    out, first = [], 1
    for i, spec in enumerate(specs, 1):
        p = spec.split(":")
        qtype, count = p[0].upper(), int(p[1])
        if qtype not in SECTION_NAMES:
            sys.exit(f"Unknown section type {qtype!r}. Use NAT, MSQ or MCQ.")
        out.append({"id": f"s{i}", "name": f"Section {i}: {SECTION_NAMES[qtype]}", "type": qtype,
                    "first": first, "last": first + count - 1, "marks": float(p[2]), "negative": float(p[3]), "partial": "partial" in p[4:]})
        first += count
    return out


def tidy(x):
    return int(x) if float(x).is_integer() else x


def build_data(exam, year, title, duration, sections, texts, image_of, source):
    """The question file used by practice.html. It never holds answers: they live in answers/<exam>_<year>.json."""
    qs = []
    for s in sections:
        for n in range(s["first"], s["last"] + 1):
            qs.append({"id": f"q{n}", "number": n, "section": s["id"], "type": s["type"], "text": texts.get(n, ""), "image": image_of(n),
                       "options": [] if s["type"] == "NAT" else ["A", "B", "C", "D"],
                       "marks": tidy(s["marks"]), "negative": tidy(s["negative"]), "partial": s["partial"], "explanation": ""})
    return {"exam": exam.upper(), "year": year, "title": title, "duration_min": duration, "total_marks": tidy(round(sum(q["marks"] for q in qs), 2)),
            "scheme_source": source, "sections": [{"id": s["id"], "name": s["name"], "type": s["type"]} for s in sections], "questions": qs}


def write_json(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("pdf")
    ap.add_argument("--exam", required=True, choices=["ceed", "uceed"])
    ap.add_argument("--year", required=True, type=int)
    ap.add_argument("--sections", required=True, nargs="+", metavar="TYPE:COUNT:MARKS:NEG[:partial]")
    ap.add_argument("--duration", required=True, type=int, help="minutes")
    ap.add_argument("--overwrite", action="store_true", help="replace question images and the data file if they exist")
    a = ap.parse_args()

    sections = parse_sections(a.sections)
    total = sections[-1]["last"]
    doc = pymupdf.open(a.pdf)
    labels = find_labels(doc, total)
    missing = [n for n in range(1, total + 1) if n not in labels]
    if missing:
        print(f"WARNING: question numbers not found: {missing}. If the PDF is a scan, crop these images by hand.")

    folder = ROOT / "questions" / f"{a.exam}{a.year}"
    folder.mkdir(parents=True, exist_ok=True)
    made = kept = 0
    x0, x1 = crop_width(doc)
    for n in labels:
        dest = folder / f"q{n:02d}.webp"
        if dest.exists() and not a.overwrite:
            kept += 1
            continue
        im = render(doc, labels, n, x0, x1)
        if im:
            im.save(dest, "WEBP", quality=82, method=6)
            made += 1
    print(f"Images: {made} written, {kept} already there, in {folder.relative_to(ROOT)}")

    data = ROOT / "data" / a.exam / f"{a.year}.json"
    if data.exists() and not a.overwrite:
        print(f"Kept existing {data.relative_to(ROOT)}")
    else:
        texts = {n: question_text(doc, labels, n) for n in labels}
        write_json(data, build_data(a.exam, a.year, f"{a.exam.upper()} {a.year}", a.duration, sections, texts,
                                    lambda n: f"questions/{a.exam}{a.year}/q{n:02d}.webp", Path(a.pdf).name))
        print(f"Wrote draft {data.relative_to(ROOT)}")
    ans = ROOT / "answers" / f"{a.exam}_{a.year}.json"
    if ans.exists():
        print(f"Kept existing {ans.relative_to(ROOT)}")
    else:
        write_json(ans, {"exam": a.exam.upper(), "year": a.year, "source": "TBD", "answers": {f"q{n}": "TBD" for n in range(1, total + 1)}})
        print(f"Wrote {ans.relative_to(ROOT)} with every answer TBD")
    print("Next: check every image, fill in the answers, add the paper to data/manifest.json, run python tools/validate.py")


if __name__ == "__main__":
    main()
