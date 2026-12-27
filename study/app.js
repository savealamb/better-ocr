(function () {
  'use strict';

  var DATA = globalThis.NEARLY_STUDY_DATA || { letters: [], shown: 0, totalUsable: 0, perForm: 0 };
  var LETTERS = Array.isArray(DATA.letters) ? DATA.letters : [];
  var SHOWN = LETTERS.length;
  var PER_FORM = SHOWN / 3;
  var FORMS = ['original', 'bent', 'random'];
  var FORM_NAMES = { original: 'As written', random: 'Random bend', bent: "better-ocr's bend" };
  var FORM_ORDER = ['original', 'random', 'bent'];
  var TEST_MODE = new URLSearchParams(location.search).get('test') === '1';
  var STORE_KEY = TEST_MODE ? 'betterOcrStudy.test.v1' : 'betterOcrStudy.v1';
  var BY_ID = {};
  for (var li = 0; li < LETTERS.length; li++) BY_ID[LETTERS[li].id] = LETTERS[li];

  var $ = function (id) { return document.getElementById(id); };
  var el = {
    testBanner: $('test-banner'), storageWarning: $('storage-warning'),
    screens: {
      start: $('screen-start'), quiz: $('screen-quiz'),
      end: $('screen-end'), results: $('screen-results')
    },
    startText: $('start-text'), countNote: $('count-note'), startBtn: $('start'),
    progress: $('progress'), readerTag: $('reader-tag'),
    canvas: $('letter-canvas'), answer: $('answer'), cantTell: $('cant-tell'),
    endText: $('end-text'), showResults: $('show-results'),
    readersCount: $('readers-count'), formScores: $('form-scores'),
    copyResults: $('copy-results'), nextReader: $('next-reader'),
    deleteResults: $('delete-results'), copyStatus: $('copy-status'),
    csvFallback: $('csv-fallback'), csvLabel: $('csv-label')
  };

  var storageOk = true;
  var screen = 'start';
  var busy = false;

  function freshState() {
    return { version: 1, test: TEST_MODE, results: [], readers: 0, current: null, finished: false };
  }

  function validRow(r) {
    return r && typeof r === 'object' && BY_ID[r.letter] &&
      FORMS.indexOf(r.form) >= 0 && typeof r.answer === 'string' &&
      (r.answer === '' || /^[a-z]$/.test(r.answer));
  }

  function sanitize(raw) {
    var s = freshState();
    if (!raw || typeof raw !== 'object' || raw.version !== 1) return s;
    if (Boolean(raw.test) !== TEST_MODE) return s;
    if (Array.isArray(raw.results)) {
      for (var i = 0; i < raw.results.length; i++) {
        var r = raw.results[i];
        if (validRow(r)) s.results.push({ set: Number(r.set) || 0, letter: r.letter, form: r.form, answer: r.answer });
      }
    }
    if (Number.isInteger(raw.readers) && raw.readers >= 0) s.readers = raw.readers;
    if (raw.current && typeof raw.current === 'object') {
      var c = raw.current;
      var ok = Number.isInteger(c.set) && c.set >= 0 && c.set <= 2 &&
        Array.isArray(c.order) && c.order.length === SHOWN && SHOWN > 0 &&
        Array.isArray(c.answers) && Number.isInteger(c.pos) &&
        c.pos === c.answers.length && c.pos >= 0 && c.pos < c.order.length;
      if (ok) {
        for (var j = 0; j < c.order.length && ok; j++) {
          var it = c.order[j];
          if (!it || !BY_ID[it.id] || FORMS.indexOf(it.form) < 0) ok = false;
        }
        for (var k = 0; k < c.answers.length && ok; k++) {
          var a = c.answers[k];
          if (!a || !BY_ID[a.id] || FORMS.indexOf(a.form) < 0 ||
              typeof a.answer !== 'string' || (a.answer !== '' && !/^[a-z]$/.test(a.answer))) ok = false;
        }
        if (ok) {
          s.current = {
            set: c.set, pos: c.pos,
            order: c.order.map(function (x) { return { id: x.id, form: x.form }; }),
            answers: c.answers.map(function (x) { return { id: x.id, form: x.form, answer: x.answer }; })
          };
        }
      }
    }
    if (raw.finished === true) s.finished = true;
    return s;
  }

  function loadState() {
    try {
      var text = localStorage.getItem(STORE_KEY);
      return sanitize(text ? JSON.parse(text) : null);
    } catch (err) {
      storageOk = false;
      return freshState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
      return true;
    } catch (err) {
      storageOk = false;
      updateWarnings();
      return false;
    }
  }

  function updateWarnings() {
    el.testBanner.hidden = !TEST_MODE;
    el.storageWarning.hidden = storageOk;
    if (!storageOk) {
      el.storageWarning.textContent = 'This browser is blocking local storage, so results cannot be saved. ' +
        'They stay in memory only and will be lost on reload.';
    }
  }

  var state = loadState();
  updateWarnings();

  function showScreen(name) {
    screen = name;
    Object.keys(el.screens).forEach(function (k) { el.screens[k].hidden = k !== name; });
  }

  function renderStart() {
    el.startText.textContent = 'You will see ' + SHOWN + ' handwritten letters. Type the letter you think each one is. ' +
      'It takes about two minutes. No names are recorded.';
    if (DATA.totalUsable < 30) {
      el.countNote.hidden = false;
      if (SHOWN > 0) {
        el.countNote.textContent = 'Only ' + DATA.totalUsable + ' repaired letters were usable, so the test uses ' +
          SHOWN + ': ' + PER_FORM + ' of each form.';
      } else {
        el.countNote.textContent = 'Only ' + DATA.totalUsable + ' repaired letters were usable, too few to split into three forms. Nothing can be tested yet.';
      }
    } else {
      el.countNote.hidden = true;
      el.countNote.textContent = '';
    }
    el.startBtn.disabled = SHOWN === 0 || SHOWN % 3 !== 0;
    el.formScores.textContent = '';
    el.csvFallback.hidden = true;
    el.csvFallback.value = '';
    el.csvLabel.hidden = true;
    el.copyStatus.textContent = '';
    el.answer.value = '';
    el.progress.textContent = '';
    el.readerTag.textContent = '';
  }

  function showStart(focus) {
    renderStart();
    showScreen('start');
    if (focus) el.startBtn.focus();
  }

  function csvField(v) {
    v = String(v);
    return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }

  function buildCsv() {
    var lines = ['set,letter,form,answer,test'];
    for (var i = 0; i < state.results.length; i++) {
      var r = state.results[i];
      lines.push([r.set, r.letter, r.form, r.answer, TEST_MODE ? 1 : 0].map(csvField).join(','));
    }
    return lines.join('\n') + '\n';
  }

  function renderResults() {
    el.readersCount.textContent = 'Readers on this device: ' + state.readers;
    el.formScores.textContent = '';
    for (var f = 0; f < FORM_ORDER.length; f++) {
      var form = FORM_ORDER[f], total = 0, correct = 0;
      for (var i = 0; i < state.results.length; i++) {
        var r = state.results[i];
        if (r.form !== form) continue;
        total++;
        var letter = BY_ID[r.letter];
        if (letter && r.answer === String(letter.label).toLowerCase()) correct++;
      }
      var row = document.createElement('li');
      var name = document.createElement('span');
      name.className = 'form-name';
      name.textContent = FORM_NAMES[form];
      var score = document.createElement('span');
      score.className = 'form-score';
      score.textContent = correct + ' / ' + total;
      row.appendChild(name);
      row.appendChild(score);
      el.formScores.appendChild(row);
    }
    el.copyStatus.textContent = '';
    el.csvFallback.hidden = true;
    el.csvFallback.value = '';
    el.csvLabel.hidden = true;
  }

  function showResults(focus) {
    renderResults();
    showScreen('results');
    if (focus) el.copyResults.focus();
  }

  function mulberry32(seed) {
    var a = seed | 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function buildOrder(readerIndex, set) {
    var order = [];
    for (var i = 0; i < SHOWN; i++) {
      order.push({ id: LETTERS[i].id, form: FORMS[(i + set) % 3] });
    }
    var rng = mulberry32((((readerIndex + 1) * 2654435761) ^ (SHOWN * 97 + set * 131)) >>> 0);
    for (var j = order.length - 1; j > 0; j--) {
      var k = Math.floor(rng() * (j + 1));
      var tmp = order[j]; order[j] = order[k]; order[k] = tmp;
    }
    return order;
  }

  var CANVAS_SIZE = 720;

  function drawLetter(strokes) {
    var cvs = el.canvas;
    cvs.width = CANVAS_SIZE;
    cvs.height = CANVAS_SIZE;
    var ctx = cvs.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, count = 0;
    for (var s = 0; s < strokes.length; s++) {
      for (var i = 0; i < strokes[s].length; i++) {
        var x = strokes[s][i][0], y = strokes[s][i][1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        count++;
      }
    }
    if (!count) return;
    var S = CANVAS_SIZE;
    var pad = S * 0.1;
    var w = maxX - minX, h = maxY - minY;
    var scale = (S - 2 * pad) / Math.max(w, h, 1e-6);
    var cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    var color = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim() || '#15191f';
    var lineWidth = S * 0.03;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = lineWidth;
    for (var si = 0; si < strokes.length; si++) {
      var st = strokes[si];
      if (!st.length) continue;
      if (st.length === 1) {
        ctx.beginPath();
        ctx.arc(S / 2 + (st[0][0] - cx) * scale, S / 2 + (st[0][1] - cy) * scale, lineWidth * 0.72, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.beginPath();
      for (var pi = 0; pi < st.length; pi++) {
        var px = S / 2 + (st[pi][0] - cx) * scale;
        var py = S / 2 + (st[pi][1] - cy) * scale;
        if (pi === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
  }

  function showQuiz() {
    var cur = state.current;
    if (!cur) { showStart(true); return; }
    showScreen('quiz');
    el.answer.value = '';
    el.progress.textContent = 'Letter ' + (cur.pos + 1) + ' of ' + cur.order.length;
    el.readerTag.textContent = 'Reader ' + (state.readers + 1);
    var item = cur.order[cur.pos];
    drawLetter(BY_ID[item.id].forms[item.form]);
    el.answer.focus({ preventScroll: true });
    busy = false;
  }

  function showEnd() {
    showScreen('end');
    el.answer.value = '';
    el.showResults.focus({ preventScroll: true });
  }

  function startReader() {
    if (SHOWN === 0 || SHOWN % 3 !== 0) return;
    var set = state.readers % 3;
    state.current = { set: set, pos: 0, order: buildOrder(state.readers, set), answers: [] };
    state.finished = false;
    saveState();
    showQuiz();
  }

  function submitAnswer(answer) {
    if (screen !== 'quiz' || busy || !state.current) return;
    busy = true;
    var cur = state.current;
    var item = cur.order[cur.pos];
    cur.answers.push({ id: item.id, form: item.form, answer: answer });
    cur.pos++;
    if (cur.pos >= cur.order.length) {
      for (var i = 0; i < cur.answers.length; i++) {
        var a = cur.answers[i];
        state.results.push({ set: cur.set, letter: a.id, form: a.form, answer: a.answer });
      }
      state.readers += 1;
      state.current = null;
      state.finished = true;
      saveState();
      showEnd();
      busy = false;
    } else {
      saveState();
      showQuiz();
    }
  }

  async function copyResults() {
    var csv = buildCsv();
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
        throw new Error('clipboard unavailable');
      }
      await navigator.clipboard.writeText(csv);
      el.copyStatus.textContent = 'Copied ' + state.results.length + ' rows as CSV.';
      el.csvFallback.hidden = true;
      el.csvLabel.hidden = true;
    } catch (err) {
      el.copyStatus.textContent = 'Could not copy automatically. Select the CSV below and copy it.';
      el.csvFallback.value = csv;
      el.csvFallback.hidden = false;
      el.csvLabel.hidden = false;
      el.csvFallback.focus();
      el.csvFallback.select();
    }
  }

  el.startBtn.addEventListener('click', startReader);
  el.cantTell.addEventListener('click', function () { submitAnswer(''); });
  el.answer.addEventListener('input', function () {
    if (screen !== 'quiz') { el.answer.value = ''; return; }
    var v = el.answer.value.toLowerCase();
    var m = v.match(/[a-z]/);
    el.answer.value = '';
    if (m) submitAnswer(m[0]);
  });
  document.addEventListener('keydown', function (e) {
    if (screen !== 'quiz' || busy) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target === el.answer) return;
    if (typeof e.key !== 'string' || e.key.length !== 1) return;
    var k = e.key.toLowerCase();
    if (k >= 'a' && k <= 'z') {
      e.preventDefault();
      submitAnswer(k);
    }
  });
  el.showResults.addEventListener('click', function () {
    state.finished = false;
    saveState();
    showResults(true);
  });
  el.copyResults.addEventListener('click', function () { copyResults(); });
  el.nextReader.addEventListener('click', function () {
    state.finished = false;
    saveState();
    showStart(true);
  });
  el.deleteResults.addEventListener('click', function () {
    if (!window.confirm('Delete all results on this device? This cannot be undone.')) return;
    state = freshState();
    saveState();
    renderResults();
    showScreen('results');
    el.copyStatus.textContent = 'All results deleted.';
  });

  if (window.matchMedia) {
    var darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
    var redraw = function () {
      if (screen === 'quiz' && state.current) {
        var item = state.current.order[state.current.pos];
        if (item) drawLetter(BY_ID[item.id].forms[item.form]);
      }
    };
    if (darkQuery.addEventListener) darkQuery.addEventListener('change', redraw);
  }

  if (state.current) showQuiz();
  else if (state.finished) showEnd();
  else showStart(true);
})();
