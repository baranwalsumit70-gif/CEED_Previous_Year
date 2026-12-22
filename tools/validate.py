#!/usr/bin/env python3
"""
Checks every paper, answer file and image, and prints a report. Run it before every commit:

    python tools/validate.py

Exit code 0 = no errors (warnings are allowed), 1 = errors. Needs only Python 3.8+.
File names are compared with their exact capital letters, because GitHub Pages does the same
even when Windows and macOS do not.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent
TYPES = {"NAT", "MSQ", "MCQ", "SUBJECTIVE"}
NUM = r"-?\d+(?:\.\d+)?"
errors, warnings = [], []
_dirs = {}


def exact(path):
    """True if the relative path exists with exactly these capital letters."""
    cur = ROOT
    for part in Path(path).parts:
        if cur not in _dirs:
            _dirs[cur] = {p.name for p in cur.iterdir()} if cur.is_dir() else set()
        if part not in _dirs[cur]:
            return False
        cur = cur / part
    return True


def check_file(path, where):
    if not isinstance(path, str) or not path:
        errors.append(f"{where}: the file path is empty")
        return False
    if re.match(r"^([a-z]+:|/)", path) or ".." in path or "\\" in path:
        errors.append(f"{where}: use a relative path with forward slashes: {path}")
        return False
    if path != path.lower() or " " in path:
        errors.append(f"{where}: use lowercase names without spaces: {path}")
    if not exact(path):
        near = (ROOT / path).exists()
        errors.append(f"{where}: {'capital letters differ from the real file name' if near else 'file not found'}: {path}")
        return False
    return True


def no_duplicates(pairs):
    seen = {}
    for k, v in pairs:
        if k in seen:
            raise ValueError(f"the key {k!r} appears twice")
        seen[k] = v
    return seen


def read_json(path, where):
    if not check_file(path, where):
        return None
    try:
        raw = (ROOT / path).read_bytes()
        if raw.startswith(b"\xef\xbb\xbf"):
            errors.append(f"{path}: saved with a BOM. Save it as plain UTF-8")
        return json.loads(raw.decode("utf-8-sig"), object_pairs_hook=no_duplicates)
    except UnicodeDecodeError:
        errors.append(f"{path}: not saved as UTF-8")
    except ValueError as e:
        errors.append(f"{path}: not valid JSON: {e}")
    return None


def answer_problem(text, qtype, options):
    """None if the answer is well written, otherwise what is wrong with it."""
    if not isinstance(text, str) or not text.strip():
        return "must be text in quotes"
    if text in ("TBD", "BONUS"):
        return None
    for part in re.split(r"\s+OR\s+", text.strip()):
        if qtype == "NAT":
            m = re.fullmatch(rf"({NUM})(?:\s+to\s+({NUM}))?", part)
            if not m:
                return 'NAT answers look like "22", "615 to 645" or "7 OR 9"'
            if m.group(2) and float(m.group(1)) > float(m.group(2)):
                return "the range is the wrong way round"
        else:
            letters = [x.strip() for x in part.split(",")]
            allowed = [chr(65 + i) for i in range(options)]
            if any(x not in allowed for x in letters) or len(set(letters)) != len(letters):
                return f"use option letters {allowed[0]} to {allowed[-1]}, like \"A,C\""
            if qtype == "MCQ" and len(letters) != 1:
                return 'an MCQ has one letter (write "B OR C" if two were accepted)'
    return None


def check_paper(entry):
    d = read_json(entry.get("data"), f"manifest {entry['id']}")
    a = read_json(entry.get("answers"), f"manifest {entry['id']}")
    if d is None or a is None:
        return
    name = entry["data"]
    for label, obj, file in (("data", d, name), ("answers", a, entry["answers"])):
        if obj.get("exam") != entry["exam"] or obj.get("year") != entry["year"]:
            errors.append(f"{file}: exam or year does not match the manifest entry {entry['id']}")
    sections = {s["id"]: s for s in d.get("sections", [])}
    answers = a.get("answers", {})
    ids, numbers, images, total, count, tbd = set(), set(), 0, 0.0, 0, 0
    for i, q in enumerate(d.get("questions", []), 1):
        where = f"{name} {q.get('id', f'question {i}')}"
        missing = [k for k in ("id", "number", "section", "type", "marks", "negative", "options") if k not in q]
        if missing:
            errors.append(f"{where}: missing {', '.join(missing)}")
            continue
        if q["id"] in ids or q["number"] in numbers:
            errors.append(f"{where}: this id or number is used twice")
        ids.add(q["id"])
        numbers.add(q["number"])
        if q["type"] not in TYPES:
            errors.append(f"{where}: unknown type {q['type']}")
            continue
        if q["section"] not in sections:
            errors.append(f"{where}: unknown section {q['section']}")
        elif sections[q["section"]]["type"] != q["type"]:
            errors.append(f"{where}: type {q['type']} does not match its section")
        if q["negative"] < 0:
            errors.append(f"{where}: write the negative marks without a minus sign")
        if q.get("image"):
            images += 1
            if check_file(q["image"], where):
                size = (ROOT / q["image"]).stat().st_size
                if size == 0:
                    errors.append(f"{where}: the image file is empty: {q['image']}")
                elif size > 500_000:
                    warnings.append(f"{where}: image is {size // 1000} KB, consider making it smaller")
        elif not q.get("text"):
            errors.append(f"{where}: has neither an image nor text")
        if q["type"] == "SUBJECTIVE":
            continue
        count += 1
        total += q["marks"]
        if q["type"] in ("MCQ", "MSQ") and len(q["options"]) < 2:
            errors.append(f"{where}: needs its options")
        if q["id"] not in answers:
            errors.append(f"{entry['answers']}: no entry for {q['id']} (write \"TBD\" if unknown)")
            continue
        problem = answer_problem(answers[q["id"]], q["type"], len(q["options"]))
        if problem:
            errors.append(f"{entry['answers']} {q['id']}: {answers[q['id']]!r}: {problem}")
        tbd += answers[q["id"]] == "TBD"
    for extra in set(answers) - ids:
        errors.append(f"{entry['answers']}: {extra} is not a question of this paper")
    if abs(total - d.get("total_marks", -1)) > 0.001:
        errors.append(f"{name}: marks add up to {total:g}, but total_marks is {d.get('total_marks')}")
    for k, v in (("questions", count), ("marks", d.get("total_marks")), ("duration_min", d.get("duration_min"))):
        if entry.get(k) != v:
            errors.append(f"manifest {entry['id']}: {k} is {entry.get(k)}, the data file says {v}")
    if tbd:
        warnings.append(f"{entry['answers']}: {tbd} answers are TBD")
    print(f"  {entry['id']:<12} {count:>4} questions {images:>4} images {count - tbd:>4} answers")


def check_pages():
    """Local files used by the HTML pages and scripts."""
    for page in sorted(ROOT.glob("*.html")):
        if page.name == "404.html":
            continue  # builds its paths while running
        for ref in re.findall(r'(?:src|href)="([^"#?:]+)(?:[?#][^"]*)?"', page.read_text(encoding="utf-8")):
            if not exact(ref):
                errors.append(f"{page.name}: file not found: {ref}")
    for js in sorted((ROOT / "assets").glob("*.js")):
        for ref in re.findall(r"from '\./([^']+)'", js.read_text(encoding="utf-8")):
            if not exact(f"assets/{ref}"):
                errors.append(f"assets/{js.name}: imports a missing file: {ref}")


def main():
    print(f"Checking {ROOT.name}")
    manifest = read_json("data/manifest.json", "site") or {"papers": []}
    seen = set()
    for entry in manifest["papers"]:
        if entry["id"] in seen:
            errors.append(f"manifest: {entry['id']} appears twice")
        seen.add(entry["id"])
        if entry["mode"] == "digital":
            check_paper(entry)
        elif entry["mode"] == "pdf":
            check_file(entry.get("pdf"), f"manifest {entry['id']}")
            if entry.get("answer_pdf"):
                check_file(entry["answer_pdf"], f"manifest {entry['id']}")
            else:
                warnings.append(f"manifest {entry['id']}: PDF paper without an answer key")
        elif entry["mode"] == "mock":
            # the database expects questions/ceed2024/q01.webp and so on
            for n in range(1, entry["questions"] + 1):
                check_file(f"questions/{entry['id'].replace('-', '')}/q{n:02d}.webp", f"mock exam {entry['id']}")
        else:
            errors.append(f"manifest {entry['id']}: unknown mode {entry['mode']}")
    listed = {e.get("data") for e in manifest["papers"]}
    for f in sorted((ROOT / "data").glob("*/*.json")):
        if f.relative_to(ROOT).as_posix() not in listed:
            warnings.append(f"{f.relative_to(ROOT).as_posix()}: not listed in data/manifest.json, so nobody can open it")
    check_pages()
    for title, items in (("ERRORS", errors), ("Warnings", warnings)):
        if items:
            print(f"\n{title} ({len(items)})")
            for x in items[:60]:
                print("  -", x)
            if len(items) > 60:
                print(f"  ... and {len(items) - 60} more")
    print("\nRESULT:", "FAILED, fix the errors above" if errors else "OK")
    return 1 if errors else 0


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(main())
