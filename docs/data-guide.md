# Adding a paper

Each paper has four parts:

| Part | Example |
|---|---|
| Question images | `questions/uceed2027/q01.webp` |
| Questions | `data/uceed/2027.json` |
| Answers | `answers/uceed_2027.json` |
| One entry in the paper list | `data/manifest.json` |

Use lowercase names without spaces. GitHub Pages treats `Q01.webp` and `q01.webp` as different files.

## 1. Make a draft from the PDF

```
pip install pymupdf pillow
python tools/extract_pdf.py "C:/papers/UCEED_2027.pdf" --exam uceed --year 2027 --sections NAT:14:4:0 MSQ:15:4:1:partial MCQ:28:3:0.71 --duration 120
```

`--sections` is `TYPE:COUNT:MARKS:NEGATIVE`, plus `:partial` if the paper gives part marks. The numbers above are only an
example. Copy the real ones from that year's instruction page, because they change between years.

## 2. Look at every image

Open `questions/uceed2027/` and check that nothing is cut off and each file has the right question. Scanned PDFs have no
text to search, so crop those by hand and copy `templates/paper_template.json` to `data/uceed/2027.json`.

Drawing questions use the type `SUBJECTIVE`. They are shown but not scored.

## 3. Fill in the answers

Copy them from the official final key into `answers/uceed_2027.json`. Leave `"TBD"` where you have no official answer.
Those questions are not scored, and the site says so.

| Answer | Write |
|---|---|
| One number | `"22"` |
| A range of numbers | `"615 to 645"` |
| Either of two answers | `"7 OR 9"` |
| One option | `"B"` |
| Several options (MSQ) | `"A,C"` |
| Question dropped, full marks to everyone | `"BONUS"` |
| Not known yet | `"TBD"` |

Answers belong only in this file, never in the questions file.

## 4. Add it to `data/manifest.json`

```json
{
 "id": "uceed-2027", "exam": "UCEED", "year": 2027, "title": "UCEED 2027 (Part A)", "mode": "digital",
 "data": "data/uceed/2027.json", "answers": "answers/uceed_2027.json",
 "questions": 57, "marks": 200, "duration_min": 120
}
```

For a paper you have only as a PDF, put the file in `papers/` and use this. `answer_pdf` is optional.

```json
{
 "id": "ceed-2018", "exam": "CEED", "year": 2018, "title": "CEED 2018 (full paper)", "mode": "pdf",
 "pdf": "papers/ceed_2018.pdf", "answer_pdf": "papers/ceed_2018_key.pdf"
}
```

## 5. Check and preview

```
python tools/validate.py
python -m http.server 8000
```

Open http://localhost:8000/practice.html. The same check runs on GitHub, and a paper with errors is not deployed.

This adds the paper to the practice page only. The mock exam with login and ranks reads from the Supabase database.
