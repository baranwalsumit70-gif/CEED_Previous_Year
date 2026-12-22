// Tests for the marking rules. Run: node tools/test_score.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scoreQuestion, scorePaper, parseKey } from '../assets/score.js';

const nat = { type: 'NAT', marks: 4, negative: 0 };
const mcq = { type: 'MCQ', marks: 3, negative: 0.71 };
const msq = { type: 'MSQ', marks: 4, negative: 1, partial: true };
const strict = { type: 'MSQ', marks: 4, negative: 0.19, partial: false };
const is = (q, a, key, outcome, marks) => assert.deepEqual(scoreQuestion(q, a, key), { outcome, marks }, `${q.type} ${JSON.stringify(a)} against ${key}`);

is(nat, '22', '22', 'correct', 4);
is(nat, '08', '8', 'correct', 4);
is(nat, '22.0', '22', 'correct', 4);
is(nat, '23', '22', 'wrong', 0);
is({ ...nat, negative: 1 }, '23', '22', 'wrong', -1);
is(nat, '615', '615 to 645', 'correct', 4);
is(nat, '645.1', '615 to 645', 'wrong', 0);
is(nat, '26.5', '0.26 to 0.27 OR 26 to 27', 'correct', 4);
is(nat, '1', '0.26 to 0.27 OR 26 to 27', 'wrong', 0);
is(nat, '-315', '315 OR -315', 'correct', 4);
is(nat, '', '22', 'skipped', 0);
is(nat, '0', '0', 'correct', 4);
is(mcq, 'B', 'B', 'correct', 3);
is(mcq, 'C', 'B OR C', 'correct', 3);
is(mcq, 'A', 'B', 'wrong', -0.71);
is(mcq, null, 'B', 'skipped', 0);
is(mcq, null, 'BONUS', 'bonus', 3);
is(mcq, 'A', 'TBD', 'tbd', 0);
is(msq, ['A', 'C'], 'A,C', 'correct', 4);
is(msq, ['A'], 'A,C', 'partial', 1);
is(msq, ['A', 'B'], 'A,B,C', 'partial', 2);
is(msq, ['A', 'B', 'C'], 'A,B,C,D', 'partial', 3);
is(msq, ['A', 'B'], 'A,C', 'wrong', -1);
is(msq, ['A', 'B', 'C', 'D'], 'A,C', 'wrong', -1);
is(msq, ['B', 'C'], 'B,C OR B,C,D', 'correct', 4);
is(msq, ['A'], 'A', 'correct', 4);
is(strict, ['A'], 'A,C', 'wrong', -0.19);
is(strict, ['C', 'A'], 'A,C', 'correct', 4);
assert.equal(parseKey('A,C', 'MCQ').kind, 'invalid');

// Every real paper: the official key itself must earn full marks, and an empty paper only the dropped questions.
const { papers } = JSON.parse(readFileSync(new URL('../data/manifest.json', import.meta.url)));
let checked = 0;
for (const p of papers.filter((x) => x.mode === 'digital')) {
  const paper = JSON.parse(readFileSync(new URL(`../${p.data}`, import.meta.url)));
  const key = JSON.parse(readFileSync(new URL(`../${p.answers}`, import.meta.url))).answers;
  const perfect = {};
  let bonus = 0;
  for (const q of paper.questions) {
    if (q.type === 'SUBJECTIVE') continue;
    const k = parseKey(key[q.id], q.type);
    assert.notEqual(k.kind, 'invalid', `${p.id} ${q.id}`);
    if (k.kind === 'nat') perfect[q.id] = String(k.ranges[0][0]);
    if (k.kind === 'options') perfect[q.id] = q.type === 'MCQ' ? k.sets[0][0] : k.sets[0];
    if (k.kind === 'bonus') bonus += q.marks;
  }
  const best = scorePaper(paper, key, perfect).total;
  assert.equal(best.score, best.max, p.id);
  if (!best.tbd) assert.equal(best.max, paper.total_marks, p.id);
  assert.equal(scorePaper(paper, key, {}).total.score, bonus, p.id);
  checked += 1;
}
console.log(`Marking rules OK (28 cases, ${checked} papers)`);
