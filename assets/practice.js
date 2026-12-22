// Practice pages. Everything here is static: JSON files in data/ and answers/, images in questions/,
// progress in this browser's localStorage. The Supabase database is not used.
//
//   practice.html                             list of papers (#ceed / #uceed)
//   practice.html?paper=uceed-2024            start page, then the questions
//   practice.html?paper=uceed-2024&view=key   answer key
//   practice.html?paper=uceed-2024&attempt=.. result and review of a saved attempt
import { el, $, modal, confirmBox, toast, clock, num, humanDuration, fmtDate, logoSvg, qs } from './common.js';
import { scorePaper, keyText, answerText, isEmpty } from './score.js';

window.appStarted = true; // tells the watchdog in practice.html that this file is running

const TIMEOUT_MS = 10000;
const app = $('#app');
const TYPE_NAME = { NAT: 'NAT (type a number)', MSQ: 'MSQ (one or more correct options)', MCQ: 'MCQ (one correct option)', SUBJECTIVE: 'Drawing (not auto-scored)' };
const OUTCOME = { correct: 'Correct', partial: 'Partly correct', wrong: 'Wrong', skipped: 'Skipped', bonus: 'Dropped: marks to all', tbd: 'No key yet', subjective: 'Not scored' };
const STATUS = { answered: 'Answered', marked: 'Marked for review', answered_marked: 'Answered and marked', not_answered: 'Not answered', not_visited: 'Not visited' };

let P = null; // the open paper: { entry, paper, key, source, byId }
let S = null; // the running session

// ------------------------------------------------------------------ storage (this browser only)
const store = {
  get(k, fallback) { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch (_) { return fallback; } },
  set(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (_) {
      if (!store.warned) toast('This browser is not saving your progress (private window or storage full).', 'bad', 6000);
      store.warned = true;
      return false;
    }
  },
  del(k) { try { localStorage.removeItem(k); } catch (_) { /* storage unavailable */ } },
};
const sessionKey = (id) => `dx_session_${id}`;
const attemptsOf = (id) => store.get('dx_attempts', []).filter((a) => a.paper === id);
const bookmarksOf = (id) => store.get('dx_bookmarks', {})[id] || [];
function toggleBookmark(id, qid) {
  const all = store.get('dx_bookmarks', {});
  const set = new Set(all[id] || []);
  set.has(qid) ? set.delete(qid) : set.add(qid);
  all[id] = [...set];
  store.set('dx_bookmarks', all);
  return set.has(qid);
}

// ------------------------------------------------------------------ loading files, with a reason when it fails
class LoadError extends Error {
  constructor(file, why) { super(`${file}: ${why}`); this.file = file; this.why = why; }
}
async function request(file, options, read) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(file, { cache: 'no-cache', signal: ctl.signal, ...options });
    if (res.status === 404) throw new LoadError(file, 'the file does not exist on the server (404). Check its name: GitHub Pages treats capital and small letters as different.');
    if (!res.ok) throw new LoadError(file, `the server answered with error ${res.status}.`);
    return await read(res);
  } catch (e) {
    if (e instanceof LoadError) throw e;
    if (ctl.signal.aborted) throw new LoadError(file, 'no answer within 10 seconds. The connection may be slow.');
    throw new LoadError(file, navigator.onLine === false ? 'you are offline.' : 'the network request failed.');
  } finally {
    clearTimeout(timer);
  }
}
const loadJson = (file) => request(file, {}, async (res) => {
  const text = await res.text();
  try { return JSON.parse(text); } catch (e) { throw new LoadError(file, `the file is not valid JSON (${e.message}).`); }
});
const checkFile = (file) => request(file, { method: 'HEAD' }, async () => true);

function showError(e, retry) {
  console.error(e);
  const isLoad = e instanceof LoadError;
  page(el('div', { class: 'card load-error', role: 'alert' },
    el('h2', {}, isLoad ? 'A file could not be loaded' : 'Something went wrong'),
    isLoad ? el('p', {}, el('code', {}, e.file), ' ', e.why) : el('p', {}, e.message || String(e)),
    el('div', { class: 'row' }, el('button', { class: 'btn btn-primary', type: 'button', onclick: retry }, 'Try again'), el('a', { class: 'btn', href: 'practice.html' }, 'All papers'))));
}
function showLoading(what) {
  page(el('div', { class: 'loading' }, el('span', { class: 'spinner' }), el('p', {}, `Loading ${what}…`)));
}

// ------------------------------------------------------------------ page frame
const themeButton = () => el('button', { class: 'btn btn-sm theme-toggle', type: 'button' }, 'Dark mode');
function page(...content) {
  app.innerHTML = '';
  app.append(
    el('header', { class: 'app-header' },
      el('a', { class: 'brand', href: 'index.html' }, el('span', { class: 'brand-mark', html: logoSvg() }), el('span', { class: 'brand-name' }, 'CEED & UCEED')),
      el('nav', { class: 'top-nav', 'aria-label': 'Main' }, el('a', { href: 'practice.html', class: 'active' }, 'Practice'), el('a', { href: 'index.html#papers' }, 'Mock exams')),
      themeButton()),
    el('main', { class: 'page' }, ...content));
  window.applyTheme();
  window.scrollTo(0, 0);
}
const paperUrl = (id, extra = '') => `practice.html?paper=${encodeURIComponent(id)}${extra}`;

// ------------------------------------------------------------------ start
async function route() {
  try {
    showLoading('the list of papers');
    const { papers } = await loadJson('data/manifest.json');
    const id = qs('paper');
    if (!id) return showList(papers);
    const entry = papers.find((p) => p.id === id);
    if (!entry) throw new Error(`There is no paper called "${id}" in data/manifest.json.`);
    if (entry.mode === 'pdf') return showPdf(entry);
    if (entry.mode === 'mock') return location.replace(`exam.html?paper=${encodeURIComponent(entry.mock_id)}`);
    showLoading(entry.title);
    const [paper, answers] = await Promise.all([loadJson(entry.data), loadJson(entry.answers)]);
    P = { entry, paper, key: answers.answers, source: answers.source, byId: new Map(paper.questions.map((q) => [q.id, q])) };
    if (qs('view') === 'key') return showKey();
    const attempt = qs('attempt') && attemptsOf(id).find((a) => a.id === qs('attempt'));
    if (attempt) return showResult(attempt);
    showStart();
  } catch (e) {
    showError(e, route);
  }
}
// Anything unexpected becomes a visible message, never an endless spinner.
window.addEventListener('unhandledrejection', (e) => { if ($('.loading', app)) showError(e.reason, route); });
window.addEventListener('error', (e) => { if (e.error && $('.loading', app)) showError(e.error, route); });

// ------------------------------------------------------------------ list of papers
function showList(papers) {
  document.title = 'Practice · CEED & UCEED previous-year papers';
  const exams = ['CEED', 'UCEED'];
  let exam = exams.find((x) => `#${x.toLowerCase()}` === location.hash.toLowerCase()) || store.get('dx_exam', 'UCEED');
  const tabs = el('div', { class: 'exam-switch', role: 'tablist', 'aria-label': 'Exam' });
  const list = el('div', { class: 'year-list', role: 'tabpanel' });
  const render = () => {
    tabs.innerHTML = '';
    for (const x of exams) {
      tabs.append(el('button', { type: 'button', role: 'tab', 'aria-selected': String(x === exam), class: 'btn', onclick: () => {
        exam = x; store.set('dx_exam', x); history.replaceState(null, '', `#${x.toLowerCase()}`); render();
      } }, `${x} (${papers.filter((p) => p.exam === x).length})`));
    }
    list.innerHTML = '';
    papers.filter((p) => p.exam === exam).sort((a, b) => b.year - a.year).forEach((p) => list.append(yearRow(p)));
  };
  render();
  window.onhashchange = () => { const h = exams.find((x) => `#${x.toLowerCase()}` === location.hash.toLowerCase()); if (h) { exam = h; render(); } };
  page(
    el('div', { class: 'page-head' }, el('div', {}, el('h1', {}, 'Practise previous-year papers'),
      el('p', {}, 'No login. Work with the real time limit or without a timer. Your progress stays in this browser.'))),
    tabs, list);
}

function yearRow(p) {
  const last = attemptsOf(p.id)[0];
  const running = store.get(sessionKey(p.id), null);
  const acts = el('div', { class: 'row' });
  let facts = '';
  if (p.mode === 'digital') {
    facts = `${p.questions} questions, ${p.marks} marks, ${p.duration_min} minutes`;
    acts.append(el('a', { class: 'btn btn-primary btn-sm', href: paperUrl(p.id) }, running ? 'Continue' : 'Practise'), el('a', { class: 'btn btn-sm', href: paperUrl(p.id, '&view=key') }, 'Answer key'));
  } else if (p.mode === 'pdf') {
    facts = p.answer_pdf ? 'Question paper and answer key as PDF' : 'Question paper as PDF';
    acts.append(el('a', { class: 'btn btn-primary btn-sm', href: paperUrl(p.id) }, 'Open PDF'));
  } else {
    facts = `${p.questions} questions, ${p.marks} marks, ${p.duration_min} minutes`;
    acts.append(el('a', { class: 'btn btn-primary btn-sm', href: `exam.html?paper=${encodeURIComponent(p.mock_id)}` }, 'Open mock exam'));
  }
  return el('article', { class: 'card year-row' },
    el('div', {}, el('h2', {}, p.title), el('p', { class: 'muted' }, facts, last ? ` · Last score ${num(last.score)} / ${num(last.max)}` : '')), acts);
}

// ------------------------------------------------------------------ PDF mode (papers that are not digitised yet)
async function showPdf(p) {
  document.title = `${p.title} · PDF`;
  showLoading(p.pdf);
  await Promise.all([p.pdf, p.answer_pdf].filter(Boolean).map(checkFile));
  const box = el('div', {});
  const tabs = el('div', { class: 'exam-switch', role: 'tablist', 'aria-label': 'Document' });
  const files = [['Question paper', p.pdf], ['Answer key', p.answer_pdf]].filter((f) => f[1]);
  const open = (i) => {
    const [name, file] = files[i];
    [...tabs.children].forEach((b, k) => b.setAttribute('aria-selected', String(k === i)));
    box.innerHTML = '';
    box.append(el('div', { class: 'row pdf-actions' },
      el('a', { class: 'btn btn-primary btn-sm', href: file, download: true }, `Download ${name.toLowerCase()}`),
      el('a', { class: 'btn btn-sm', href: file, target: '_blank', rel: 'noopener' }, 'Open in a new tab')),
    el('iframe', { class: 'pdf-frame', src: file, title: `${p.title}: ${name}` }));
  };
  files.forEach(([name], i) => tabs.append(el('button', { class: 'btn', type: 'button', role: 'tab', onclick: () => open(i) }, name)));
  page(crumb(), el('h1', {}, p.title),
    el('p', { class: 'muted' }, 'This paper is not available question by question yet.', p.answer_pdf ? '' : ' No answer key has been added for it.'),
    tabs, box);
  open(0);
}
const crumb = (toPaper) => el('p', { class: 'crumb' }, toPaper ? el('a', { href: paperUrl(P.entry.id) }, `‹ ${P.paper.title}`) : el('a', { href: `practice.html#${(P ? P.entry.exam : qs('paper').split('-')[0]).toLowerCase()}` }, '‹ All papers'));

// ------------------------------------------------------------------ start page of a paper
const scored = () => P.paper.questions.filter((q) => q.type !== 'SUBJECTIVE');
const marking = (list) => {
  const q = list[0];
  if (q.type === 'SUBJECTIVE') return 'Draw on paper';
  return `+${num(q.marks)}${q.partial ? ', or +1 per correct option when nothing wrong is chosen' : ''}; ${q.negative ? `−${num(q.negative)} if wrong` : 'no negative marking'}`;
};

function showStart() {
  const { paper, entry } = P;
  document.title = `${paper.title} · Practice`;
  const running = store.get(sessionKey(entry.id), null);
  const rows = paper.sections.map((s) => {
    const list = paper.questions.filter((q) => q.section === s.id);
    return el('tr', {}, el('td', {}, s.name), el('td', { class: 'num' }, String(list.length)), el('td', { class: 'num' }, num(list.reduce((t, q) => t + q.marks, 0))), el('td', {}, marking(list)));
  });
  const start = async (timed) => {
    if (running && !(await confirmBox('Start again?', 'Your unfinished session of this paper will be deleted.', { ok: 'Start again', cancel: 'Keep it' }))) return;
    S = { timed, answers: {}, visited: [], marked: [], current: paper.questions[0].id, left: paper.duration_min * 60000, used: 0, started: Date.now() };
    runSession();
  };
  const tbd = scored().filter((q) => keyText(P.key[q.id], q.type) === 'TBD').length;
  const attempts = attemptsOf(entry.id);
  page(crumb(), el('h1', {}, paper.title),
    tbd ? el('p', { class: 'notice' }, `${tbd} answer${tbd === 1 ? ' is' : 's are'} still marked TBD. Those questions are shown but not scored.`) : null,
    el('div', { class: 'card start-card' },
      running ? el('div', { class: 'start-row' },
        el('div', {}, el('b', {}, 'You have an unfinished session'), el('p', { class: 'muted' }, `${Object.keys(running.answers).length} answered. ${running.timed ? `${clock(running.left)} left.` : 'No timer.'}`)),
        el('button', { class: 'btn btn-primary', type: 'button', onclick: () => { S = running; runSession(); } }, 'Continue')) : null,
      el('div', { class: 'start-row' },
        el('div', {}, el('b', {}, 'Practice without a timer'), el('p', { class: 'muted' }, 'You can check each answer as you go.')),
        el('button', { class: running ? 'btn' : 'btn btn-primary', type: 'button', onclick: () => start(false) }, 'Start practice')),
      el('div', { class: 'start-row' },
        el('div', {}, el('b', {}, `Timed, ${paper.duration_min} minutes`), el('p', { class: 'muted' }, 'Submits itself when time runs out. The timer pauses if you close the page.')),
        el('button', { class: 'btn', type: 'button', onclick: () => start(true) }, 'Start timed'))),
    el('p', { class: 'row links' }, el('a', { href: paperUrl(entry.id, '&view=key') }, 'Answer key'),
      entry.mock_id ? el('a', { href: `exam.html?paper=${encodeURIComponent(entry.mock_id)}` }, 'Full mock exam with rank (needs name and email)') : null),
    el('h2', {}, 'Marking scheme'),
    el('div', { class: 'card table-wrap' }, el('table', { class: 'table' }, el('thead', {}, el('tr', {}, el('th', {}, 'Section'), el('th', { class: 'num' }, 'Questions'), el('th', { class: 'num' }, 'Marks'), el('th', {}, 'Marking'))), el('tbody', {}, ...rows))),
    el('p', { class: 'small muted' }, `Source: ${paper.scheme_source}.`),
    attempts.length ? el('h2', {}, 'Your attempts') : null,
    attempts.length ? el('div', { class: 'card table-wrap' }, el('table', { class: 'table' },
      el('thead', {}, el('tr', {}, el('th', {}, 'Date'), el('th', {}, 'Mode'), el('th', { class: 'num' }, 'Score'), el('th', { class: 'num' }, 'Time'), el('th', {}))),
      el('tbody', {}, ...attempts.map((a) => el('tr', {}, el('td', {}, fmtDate(a.date)), el('td', {}, a.timed ? 'Timed' : 'No timer'), el('td', { class: 'num' }, `${num(a.score)} / ${num(a.max)}`), el('td', { class: 'num' }, humanDuration(a.used)),
        el('td', {}, el('a', { href: paperUrl(entry.id, `&attempt=${a.id}`) }, 'Review'))))))) : null);
}

// ------------------------------------------------------------------ the question screen
const UI = {};
let ticker = null;
const statusOf = (q) => {
  const has = !isEmpty(S.answers[q.id]);
  if (S.marked.includes(q.id)) return has ? 'answered_marked' : 'marked';
  if (has) return 'answered';
  return S.visited.includes(q.id) ? 'not_answered' : 'not_visited';
};
const save = () => { if (S) { S.last = Date.now(); store.set(sessionKey(P.entry.id), S); } };

function runSession() {
  const { paper } = P;
  S.id = S.id || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  app.innerHTML = '';
  UI.tabs = el('div', { class: 'x-tabs', 'aria-label': 'Sections' });
  UI.timer = el('b', {});
  UI.timerBox = el('div', { class: 'x-timer', role: 'timer', 'aria-live': 'off' }, S.timed ? 'Time left: ' : 'Time spent: ', UI.timer);
  UI.type = el('span', {});
  UI.band = el('div', { class: 'x-band' });
  UI.number = el('h1', { class: 'qn', tabindex: '-1' });
  UI.bookmark = el('button', { class: 'x-btn', type: 'button', onclick: () => { toggleBookmark(P.entry.id, S.current); drawBookmark(); } });
  UI.body = el('div', { class: 'x-qcol' });
  UI.answer = el('div', { class: 'x-answer' });
  UI.scroll = el('div', { class: 'x-qscroll' }, el('div', { class: 'x-qcontent' }, UI.body, UI.answer));
  UI.mark = el('button', { class: 'x-btn', type: 'button', onclick: toggleMark });
  UI.legend = el('div', { class: 'x-legend' });
  UI.palette = el('div', { class: 'x-palette', role: 'group', 'aria-label': 'Question palette' });
  UI.secTitle = el('div', { class: 'x-sectitle' });
  const palette = (open) => $('.cbt', app).classList.toggle('pal-open', open);
  app.append(el('div', { class: 'cbt practice' },
    el('header', { class: 'x-top' },
      el('div', { class: 'x-title' }, paper.title), el('span', { class: 'spacer' }), themeButton(),
      el('button', { class: 'x-link', type: 'button', onclick: () => { stopSession(); showStart(); } }, 'Save & exit')),
    el('div', { class: 'x-body' },
      el('main', { class: 'x-main' },
        el('div', { class: 'x-secbar' }, UI.tabs, el('button', { class: 'x-btn x-pal-toggle', type: 'button', onclick: () => palette(true) }, 'Questions'), UI.timerBox),
        el('div', { class: 'x-qtype' }, UI.type),
        UI.band,
        el('div', { class: 'x-qhead' }, UI.number, el('span', { class: 'spacer' }), UI.bookmark),
        UI.scroll,
        el('footer', { class: 'x-actions' },
          el('button', { class: 'x-btn', type: 'button', onclick: () => step(-1) }, 'Previous (P)'),
          UI.mark,
          el('button', { class: 'x-btn', type: 'button', onclick: clearAnswer }, 'Clear'),
          el('span', { class: 'spacer' }),
          el('button', { class: 'x-btn primary', type: 'button', onclick: () => step(1) }, 'Next (N)'))),
      el('aside', { class: 'x-side', 'aria-label': 'Question palette' },
        el('div', { class: 'x-cand x-pal-toggle' }, el('b', {}, 'Questions'), el('span', { class: 'spacer' }), el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close the question list', onclick: () => palette(false) }, '×')),
        UI.legend, UI.secTitle, UI.palette,
        el('div', { class: 'x-submit' }, el('button', { class: 'x-btn submit', type: 'button', onclick: askSubmit }, 'Submit (S)'))))));
  window.applyTheme();
  document.title = `${paper.title} · Practice`;
  let last = performance.now();
  clearInterval(ticker);
  let n = 0;
  ticker = setInterval(() => {
    const now = performance.now();
    const d = Math.min(now - last, 90000); // a sleeping laptop does not use up the exam time
    last = now;
    S.used += d;
    if (S.timed) S.left -= d;
    drawTimer();
    if (++n % 10 === 0) save();
    if (S.timed && S.left <= 0) submit(true);
  }, 500);
  drawTimer();
  show(P.byId.has(S.current) ? S.current : paper.questions[0].id);
}

function stopSession() {
  clearInterval(ticker);
  ticker = null;
  save();
  S = null;
}
window.addEventListener('pagehide', () => { if (ticker) save(); });

function drawTimer() {
  UI.timer.textContent = clock(S.timed ? S.left : S.used);
  UI.timerBox.classList.toggle('warn', S.timed && S.left <= 5 * 60000);
}
function drawBookmark() {
  const on = bookmarksOf(P.entry.id).includes(S.current);
  UI.bookmark.textContent = on ? '★ Bookmarked' : '☆ Bookmark';
  UI.bookmark.setAttribute('aria-pressed', String(on));
}
function drawPalette() {
  const cur = P.byId.get(S.current);
  UI.tabs.innerHTML = '';
  for (const s of P.paper.sections) {
    const list = P.paper.questions.filter((q) => q.section === s.id);
    const done = list.filter((q) => !isEmpty(S.answers[q.id])).length;
    UI.tabs.append(el('button', { type: 'button', class: `x-tab ${s.id === cur.section ? 'on' : ''}`, 'aria-pressed': String(s.id === cur.section), title: s.name, onclick: () => show(list[0].id) },
      `${s.type === 'SUBJECTIVE' ? 'Drawing' : s.type} ${done}/${list.length}`));
  }
  const count = {};
  P.paper.questions.forEach((q) => { const st = statusOf(q); count[st] = (count[st] || 0) + 1; });
  UI.legend.innerHTML = '';
  Object.entries(STATUS).forEach(([k, label]) => UI.legend.append(el('div', { class: `it ${k === 'answered_marked' ? 'full' : ''}` }, el('span', { class: `qs mini ${k}`, 'aria-hidden': 'true' }, String(count[k] || 0)), label)));
  UI.secTitle.textContent = P.paper.sections.find((s) => s.id === cur.section).name;
  UI.palette.innerHTML = '';
  for (const q of P.paper.questions.filter((x) => x.section === cur.section)) {
    const st = statusOf(q);
    UI.palette.append(el('button', { type: 'button', class: `qs ${st} ${q === cur ? 'current' : ''}`, 'aria-label': `Question ${q.number}, ${STATUS[st]}`, 'aria-current': q === cur ? 'true' : null, onclick: () => show(q.id) }, String(q.number)));
  }
  UI.mark.textContent = S.marked.includes(cur.id) ? 'Unmark (M)' : 'Mark for review (M)';
}

function show(id) {
  const q = P.byId.get(id);
  S.current = id;
  if (!S.visited.includes(id)) S.visited.push(id);
  UI.number.textContent = `Question ${q.number}`;
  UI.type.textContent = TYPE_NAME[q.type];
  UI.band.textContent = q.type === 'SUBJECTIVE' ? `${num(q.marks)} marks, checked by hand in the real exam` : `Correct +${num(q.marks)} · Wrong ${q.negative ? `−${num(q.negative)}` : '0'}${q.partial ? ' · Partial marking' : ''}`;
  UI.body.innerHTML = '';
  UI.body.append(...questionView(q));
  drawAnswer();
  drawBookmark();
  drawPalette();
  UI.scroll.scrollTop = 0;
  $('.cbt', app).classList.remove('pal-open');
  const next = P.paper.questions[P.paper.questions.indexOf(q) + 1];
  if (next && next.image) new Image().src = next.image; // have the next picture ready
  save();
}

function step(d) {
  const list = P.paper.questions;
  const next = list[list.findIndex((q) => q.id === S.current) + d];
  if (next) show(next.id);
  else toast(d > 0 ? 'This is the last question. Press S to submit.' : 'This is the first question.');
}
function toggleMark() {
  S.marked = S.marked.includes(S.current) ? S.marked.filter((x) => x !== S.current) : [...S.marked, S.current];
  drawPalette();
  save();
}
function setAnswer(q, value) {
  if (isEmpty(value)) delete S.answers[q.id];
  else S.answers[q.id] = value;
  drawPalette();
  save();
}
function clearAnswer() { setAnswer(P.byId.get(S.current), null); drawAnswer(); }

// Question text and picture. The text is only shown when there is no picture, because the picture contains it.
function questionView(q, lazy = false) {
  const out = [];
  if (q.note) out.push(el('p', { class: 'notice' }, q.note));
  if (q.image) out.push(picture(q, lazy));
  else out.push(el('p', { class: 'x-qtext' }, q.text));
  return out;
}
function picture(q, lazy) {
  const wrap = el('div', { class: 'x-qimg-wrap' });
  const load = (bust) => {
    wrap.innerHTML = '';
    const msg = el('div', { class: 'ld' }, el('span', { class: 'spinner' }));
    const img = el('img', { alt: q.text ? `Question ${q.number}: ${q.text}` : `Question ${q.number}`, loading: lazy ? 'lazy' : null, onclick: () => zoom(q) });
    const problem = (text) => { msg.innerHTML = ''; msg.append(el('p', { class: 'img-error', role: 'alert' }, el('code', {}, q.image), ` ${text} `, el('button', { class: 'btn btn-sm', type: 'button', onclick: () => load(true) }, 'Try again'))); };
    const slow = lazy ? null : setTimeout(() => problem('is still loading after 10 seconds. The connection may be slow.'), TIMEOUT_MS);
    img.addEventListener('load', () => { clearTimeout(slow); msg.remove(); });
    img.addEventListener('error', () => { clearTimeout(slow); img.remove(); problem(navigator.onLine === false ? 'could not be loaded because you are offline.' : 'could not be loaded. The file is missing or its name has different capital letters.'); });
    wrap.append(msg, img);
    img.src = bust ? `${q.image}?r=${Date.now()}` : q.image;
  };
  load(false);
  return wrap;
}
function zoom(q) {
  if (!q.image) return;
  let z = 1;
  const img = el('img', { src: q.image, alt: `Question ${q.number}` });
  const label = el('span', { class: 'small muted' });
  const set = (v) => { z = Math.min(4, Math.max(0.5, v)); img.style.width = `${z * 100}%`; img.style.maxWidth = 'none'; label.textContent = `${Math.round(z * 100)}%`; };
  set(1);
  modal({ title: `Question ${q.number}`, wide: true, body: el('div', {},
    el('div', { class: 'row zoom-bar' }, el('button', { class: 'btn btn-sm', type: 'button', 'aria-label': 'Zoom out', onclick: () => set(z - 0.25) }, '−'), label, el('button', { class: 'btn btn-sm', type: 'button', 'aria-label': 'Zoom in', onclick: () => set(z + 0.25) }, '+')),
    el('div', { class: 'zoom-wrap' }, img)) });
}

function drawAnswer(focus) {
  const q = P.byId.get(S.current);
  const box = UI.answer;
  const value = S.answers[q.id];
  box.innerHTML = '';
  if (q.type === 'NAT') {
    const hint = el('p', { class: 'small nat-hint', 'aria-live': 'polite' });
    const input = el('input', { class: 'input nat-input', id: 'nat', type: 'text', inputmode: 'decimal', autocomplete: 'off', maxlength: '14', value: value || '' });
    input.addEventListener('input', () => {
      const v = input.value.trim().replace(/−/g, '-');
      const ok = v === '' || /^-?(\d+(\.\d*)?|\.\d+)$/.test(v);
      hint.textContent = ok ? '' : 'Enter a number such as 12, 3.5 or -4. This entry is not saved.';
      setAnswer(q, ok ? v : null);
    });
    box.append(el('label', { class: 'ah', for: 'nat' }, 'Your answer (a number)'), input, hint);
  } else if (q.type === 'SUBJECTIVE') {
    const c = el('input', { type: 'checkbox' });
    c.checked = Boolean(value);
    c.addEventListener('change', () => setAnswer(q, c.checked ? 'done' : null));
    box.append(el('label', { class: 'check' }, c, 'I have drawn this on paper'));
  } else {
    const single = q.type === 'MCQ';
    box.append(el('p', { class: 'ah' }, single ? 'Choose one option' : 'Choose every correct option'));
    const list = el('div', { class: 'opt-list', role: single ? 'radiogroup' : 'group', 'aria-label': 'Options' });
    q.options.forEach((text, i) => {
      const L = String.fromCharCode(65 + i);
      const on = single ? value === L : (value || []).includes(L);
      list.append(el('button', { type: 'button', class: 'opt', role: single ? 'radio' : 'checkbox', 'aria-checked': String(on), onclick: () => choose(q, L, i) },
        el('span', { class: 'mk', 'aria-hidden': 'true' }), el('span', { class: 'lt' }, L), text === L ? null : el('span', {}, text)));
    });
    box.append(list);
    if (focus !== undefined) list.children[focus].focus();
  }
  if (!S.timed && q.type !== 'SUBJECTIVE') {
    const out = el('div', { 'aria-live': 'polite' });
    box.append(el('button', { class: 'btn btn-sm check-btn', type: 'button', onclick: () => {
      const r = scorePaper({ questions: [q] }, P.key, S.answers).questions[q.id];
      out.className = `verdict ${r.outcome}`;
      out.textContent = `${OUTCOME[r.outcome]}. Correct answer: ${keyText(P.key[q.id], q.type)}`;
    } }, 'Check answer'), out);
  }
}
function choose(q, L, i) {
  if (q.type === 'MCQ') setAnswer(q, S.answers[q.id] === L ? null : L);
  else {
    const set = new Set(S.answers[q.id] || []);
    set.has(L) ? set.delete(L) : set.add(L);
    setAnswer(q, [...set].sort());
  }
  drawAnswer(i);
}

// ------------------------------------------------------------------ keyboard: N next, P previous, M mark, S submit, A-D options
document.addEventListener('keydown', (e) => {
  if (!ticker || e.ctrlKey || e.metaKey || e.altKey || $('.modal-back')) return;
  const k = e.key.toLowerCase();
  const act = { n: () => step(1), p: () => step(-1), m: toggleMark, s: askSubmit }[k];
  if (act) { e.preventDefault(); return act(); }
  const q = P.byId.get(S.current);
  const i = 'abcdefgh'.indexOf(k);
  if (k.length === 1 && i >= 0 && i < q.options.length) { e.preventDefault(); choose(q, k.toUpperCase(), i); }
});

// ------------------------------------------------------------------ submit
function askSubmit() {
  const list = scored();
  const done = list.filter((q) => !isEmpty(S.answers[q.id])).length;
  const marked = list.filter((q) => S.marked.includes(q.id)).length;
  modal({
    title: 'Submit this paper?',
    body: el('p', {}, `${done} of ${list.length} questions answered. ${marked} marked for review. Marked questions still count if they have an answer.`),
    actions: [{ label: 'Keep working' }, { label: 'Submit', kind: 'primary', onClick: () => submit(false) }],
  });
}
function submit(timeUp) {
  if (!ticker) return;
  clearInterval(ticker);
  ticker = null;
  document.querySelectorAll('.modal-back').forEach((m) => m.remove());
  const { total } = scorePaper(P.paper, P.key, S.answers);
  const attempt = { id: S.id, paper: P.entry.id, date: Date.now(), timed: S.timed, timeUp, used: Math.round(S.used), score: total.score, max: total.max, answers: S.answers };
  store.set('dx_attempts', [attempt, ...store.get('dx_attempts', []).filter((a) => a.id !== S.id)].slice(0, 100));
  store.del(sessionKey(P.entry.id));
  S = null;
  history.pushState(null, '', paperUrl(P.entry.id, `&attempt=${attempt.id}`));
  showResult(attempt);
}
window.addEventListener('popstate', () => { if (ticker) stopSession(); route(); });

// ------------------------------------------------------------------ result and review
function showResult(a) {
  const { paper, entry, key } = P;
  const r = scorePaper(paper, key, a.answers); // scored again, so a corrected key updates old attempts
  const t = r.total;
  document.title = `Result · ${paper.title}`;
  const stat = (label, value, cls = '') => el('div', { class: `stat ${cls}` }, el('b', {}, value), el('span', {}, label));
  const pct = (x) => (x.accuracy === null ? '–' : `${x.accuracy}%`);
  const rows = paper.sections.filter((s) => r.sections[s.id]).map((s) => {
    const x = r.sections[s.id];
    return el('tr', {}, el('td', {}, s.name), ...[`${num(x.score)} / ${num(x.max)}`, x.correct, x.partial, x.wrong, x.skipped, pct(x)].map((v) => el('td', { class: 'num' }, String(v))));
  });
  const list = el('div', { class: 'review' });
  const marks = bookmarksOf(entry.id);
  const filters = { All: () => true, 'Wrong or partial': (q) => ['wrong', 'partial'].includes(r.questions[q.id].outcome), Skipped: (q) => r.questions[q.id].outcome === 'skipped', Correct: (q) => r.questions[q.id].outcome === 'correct', Bookmarked: (q) => marks.includes(q.id) };
  const bar = el('div', { class: 'exam-switch', role: 'group', 'aria-label': 'Show' });
  const draw = (name) => {
    [...bar.children].forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.f === name)));
    const found = scored().filter(filters[name]);
    list.innerHTML = '';
    if (!found.length) list.append(el('p', { class: 'muted' }, 'No questions here.'));
    found.forEach((q) => list.append(reviewCard(q, a.answers[q.id], r.questions[q.id])));
  };
  Object.keys(filters).forEach((f) => bar.append(el('button', { class: 'btn btn-sm', type: 'button', 'data-f': f, onclick: () => draw(f) }, `${f} (${scored().filter(filters[f]).length})`)));
  page(crumb(true), el('h1', {}, `Your result: ${paper.title}`),
    a.timeUp ? el('p', { class: 'notice' }, 'Time ran out, so the paper was submitted automatically.') : null,
    el('div', { class: 'card stats' }, stat('Score', `${num(t.score)} / ${num(t.max)}`, 'main'), stat('Correct', t.correct), t.partial ? stat('Partly correct', t.partial) : null, stat('Wrong', t.wrong), stat('Skipped', t.skipped), stat('Accuracy', pct(t)), stat('Time', humanDuration(a.used))),
    t.lost ? el('p', { class: 'muted' }, `Negative marking cost you ${num(t.lost)} marks.`) : null,
    t.bonus ? el('p', { class: 'muted' }, `${t.bonus} question${t.bonus === 1 ? ' was' : 's were'} officially dropped. Everyone gets full marks for ${t.bonus === 1 ? 'it' : 'them'}.`) : null,
    t.tbd ? el('p', { class: 'notice' }, `${t.tbd} question${t.tbd === 1 ? ' has' : 's have'} no answer key yet and ${t.tbd === 1 ? 'is' : 'are'} not counted.`) : null,
    el('h2', {}, 'By section'),
    el('div', { class: 'card table-wrap' }, el('table', { class: 'table' }, el('thead', {}, el('tr', {}, el('th', {}, 'Section'), ...['Score', 'Correct', 'Partial', 'Wrong', 'Skipped', 'Accuracy'].map((h) => el('th', { class: 'num' }, h)))), el('tbody', {}, ...rows))),
    el('div', { class: 'row links' }, el('a', { class: 'btn btn-primary', href: paperUrl(entry.id) }, 'Practise again'), el('a', { class: 'btn', href: paperUrl(entry.id, '&view=key') }, 'Answer key')),
    el('h2', {}, 'Review'), bar, list);
  draw('All');
}

function reviewCard(q, answer, r) {
  const sign = r.marks > 0 ? '+' : r.marks < 0 ? '−' : '';
  return el('article', { class: `card review-card ${r.outcome}` },
    el('div', { class: 'review-head' }, el('h3', {}, `Question ${q.number}`), el('span', { class: 'badge' }, q.type), el('span', { class: 'spacer' }), el('b', { class: 'verdict-text' }, OUTCOME[r.outcome]), el('span', { class: 'tnum' }, `${sign}${num(Math.abs(r.marks))}`)),
    ...questionView(q, true),
    el('dl', { class: 'compare' }, el('div', {}, el('dt', {}, 'Your answer'), el('dd', {}, answerText(answer) || 'Not answered')), el('div', {}, el('dt', {}, 'Correct answer'), el('dd', {}, keyText(P.key[q.id], q.type)))),
    q.explanation ? el('p', {}, q.explanation) : null);
}

// ------------------------------------------------------------------ answer key
function showKey() {
  const { paper, key, source } = P;
  document.title = `Answer key · ${paper.title}`;
  const blocks = paper.sections.filter((s) => s.type !== 'SUBJECTIVE').map((s) => {
    const list = paper.questions.filter((q) => q.section === s.id);
    return [el('h2', {}, s.name), el('p', { class: 'muted' }, marking(list)),
      el('ol', { class: 'key-grid' }, ...list.map((q) => el('li', {}, el('button', { type: 'button', class: 'key-cell', title: `Show question ${q.number}`, onclick: () => modal({ title: `Question ${q.number}: ${keyText(key[q.id], q.type)}`, wide: true, body: el('div', {}, ...questionView(q)) }) },
        el('span', { class: 'muted' }, `Q${q.number}`), el('b', {}, keyText(key[q.id], q.type))))))];
  });
  page(crumb(true), el('h1', {}, `Answer key: ${paper.title}`), el('p', { class: 'muted' }, `Source: ${source}. Select a number to see its question.`), ...blocks.flat());
}

route();
