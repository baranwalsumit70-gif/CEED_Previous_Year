// Marking rules for practice.html. No page code in here, so tools/test_score.mjs can test it with Node.
//
// An answer in answers/<exam>_<year>.json is a short text:
//   "22"                    NAT, exactly 22
//   "615 to 645"            NAT, any number in the range
//   "7 OR 9"                several accepted answers (works for every type)
//   "B"                     MCQ
//   "A,C"                   MSQ, all of these and nothing else
//   "BONUS"                 officially dropped question: full marks for everyone
//   "TBD"                   answer not known yet: the question is shown but not scored

const NUM = '-?\\d+(?:\\.\\d+)?';

export function parseKey(raw, type) {
  const text = String(raw ?? 'TBD').trim();
  if (!text || /^TBD$/i.test(text)) return { kind: 'tbd' };
  if (/^BONUS$/i.test(text)) return { kind: 'bonus' };
  const parts = text.split(/\s+OR\s+/i);
  if (type === 'NAT') {
    const ranges = parts.map((p) => {
      const m = p.match(new RegExp(`^(${NUM})(?:\\s+to\\s+(${NUM}))?$`, 'i'));
      return m ? [Number(m[1]), Number(m[2] ?? m[1])] : null;
    });
    if (ranges.some((r) => !r || r[0] > r[1])) return { kind: 'invalid', text };
    return { kind: 'nat', ranges };
  }
  const sets = parts.map((p) => p.split(',').map((x) => x.trim().toUpperCase()));
  if (sets.some((s) => s.some((x) => !/^[A-H]$/.test(x)))) return { kind: 'invalid', text };
  if (type === 'MCQ' && sets.some((s) => s.length !== 1)) return { kind: 'invalid', text };
  return { kind: 'options', sets };
}

export function isEmpty(a) {
  return a === null || a === undefined || a === '' || (Array.isArray(a) && !a.length);
}

// Key in words, for the answer key page and the review.
export function keyText(raw, type) {
  const k = parseKey(raw, type);
  if (k.kind === 'tbd') return 'TBD';
  if (k.kind === 'bonus') return 'Dropped: full marks to all';
  if (k.kind === 'invalid') return `Check this key: ${k.text}`;
  if (k.kind === 'nat') return k.ranges.map(([a, b]) => (a === b ? String(a) : `${a} to ${b}`)).join(' or ');
  return k.sets.map((s) => s.join(', ')).join(' or ');
}

export function answerText(a) {
  if (isEmpty(a)) return '';
  return Array.isArray(a) ? a.join(', ') : String(a);
}

// Returns { outcome, marks }. Outcomes: correct, partial, wrong, skipped, bonus, tbd, subjective.
export function scoreQuestion(q, answer, rawKey) {
  if (q.type === 'SUBJECTIVE') return { outcome: 'subjective', marks: 0 };
  const key = parseKey(rawKey, q.type);
  if (key.kind === 'tbd' || key.kind === 'invalid') return { outcome: 'tbd', marks: 0 };
  if (key.kind === 'bonus') return { outcome: 'bonus', marks: q.marks };
  if (isEmpty(answer)) return { outcome: 'skipped', marks: 0 };
  const wrong = { outcome: 'wrong', marks: q.negative ? -q.negative : 0 };

  if (key.kind === 'nat') {
    const v = Number(answer);
    const ok = Number.isFinite(v) && key.ranges.some(([a, b]) => v >= a - 1e-9 && v <= b + 1e-9);
    return ok ? { outcome: 'correct', marks: q.marks } : wrong;
  }

  const chosen = Array.isArray(answer) ? answer : [answer];
  if (key.sets.some((s) => s.length === chosen.length && chosen.every((x) => s.includes(x)))) {
    return { outcome: 'correct', marks: q.marks };
  }
  // Official partial marking (UCEED 2022 onwards): nothing wrong chosen, so +1 for each correct option chosen.
  if (q.type === 'MSQ' && q.partial && key.sets.some((s) => chosen.every((x) => s.includes(x)))) {
    return { outcome: 'partial', marks: Math.min(chosen.length, q.marks) };
  }
  return wrong;
}

const round2 = (x) => Math.round(x * 100) / 100;

export function scorePaper(paper, key, answers) {
  const blank = () => ({ score: 0, max: 0, total: 0, correct: 0, partial: 0, wrong: 0, skipped: 0, bonus: 0, tbd: 0, lost: 0 });
  const total = blank();
  const sections = {};
  const questions = {};
  for (const q of paper.questions) {
    const r = scoreQuestion(q, answers[q.id], key[q.id]);
    questions[q.id] = r;
    if (r.outcome === 'subjective') continue;
    const sec = (sections[q.section] = sections[q.section] || blank());
    for (const t of [total, sec]) {
      t.total += 1;
      t[r.outcome] += 1;
      t.score += r.marks;
      if (r.outcome !== 'tbd') t.max += q.marks; // questions without a key do not count
      if (r.marks < 0) t.lost -= r.marks;
    }
  }
  for (const t of [total, ...Object.values(sections)]) {
    t.score = round2(t.score);
    t.max = round2(t.max);
    t.lost = round2(t.lost);
    const tried = t.correct + t.partial + t.wrong;
    t.attempted = tried;
    t.accuracy = tried ? Math.round((100 * t.correct) / tried) : null;
  }
  return { total, sections, questions };
}
