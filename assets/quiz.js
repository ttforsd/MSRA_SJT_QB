(function () {
  'use strict';
  var DATA = window.SJT_QUIZ;
  var app = document.getElementById('quiz-app');
  if (!DATA || !app) return;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
  }
  function pct(x) { return (Math.round(x * 1000) / 10).toFixed(1) + '%'; }
  function pct0(x) { return Math.round(x * 100) + '%'; }

  var ui = { view: 'setup', setId: DATA.sets[0].id, typeFilter: 'all' };
  var run = null;

  function setById(id) { return DATA.sets.filter(function (s) { return s.id === id; })[0]; }
  function setAllQuestions(set) { return set.ids.map(function (id) { return DATA.questions[id]; }); }
  function typeCounts(qs) {
    var c = { 'Ranking': 0, 'Select N': 0, 'Rating': 0 };
    qs.forEach(function (q) { c[q.type] = (c[q.type] || 0) + 1; });
    return c;
  }
  function filteredQuestions(set, filter) {
    var qs = setAllQuestions(set);
    if (filter && filter !== 'all') qs = qs.filter(function (q) { return q.type === filter; });
    return qs;
  }
  function typeBadge(q) {
    if (q.type === 'Select N') return 'Select ' + q.selectK + ' of ' + q.options.length;
    if (q.type === 'Ranking') return 'Ranking · ' + q.options.length + ' options';
    return 'Rating · scale 1–' + q.ratingMax;
  }
  function typeShort(q) {
    if (q.type === 'Select N') return 'Select ' + q.selectK;
    return q.type;
  }

  // ------------------------------------------------------------ local persistence (quiz page only)
  var STORAGE_KEY = 'sjt_quiz_' + (DATA.profile || 'public') + '_v1';
  var storageOK = (function () {
    try { var k = '__sjt_test__'; localStorage.setItem(k, '1'); localStorage.removeItem(k); return true; }
    catch (e) { return false; }
  })();
  function blankStore() { return { version: 1, current: null, history: [] }; }
  function loadStore() {
    if (!storageOK) return blankStore();
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return blankStore();
      var s = JSON.parse(raw);
      if (!s || typeof s !== 'object') return blankStore();
      return { version: 1, current: s.current || null, history: Array.isArray(s.history) ? s.history : [] };
    } catch (e) { return blankStore(); }
  }
  var store = loadStore();
  function saveStore() {
    if (!storageOK) return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); } catch (e) {}
  }
  function validSavedCurrent(cur) {
    if (!cur || !cur.setId || !Array.isArray(cur.qids) || !cur.qids.length) return false;
    if (!setById(cur.setId)) return false;
    return cur.qids.every(function (id) { return !!DATA.questions[id]; });
  }
  function saveCurrent() {
    if (!run) return;
    store.current = {
      attemptId: run.attemptId, setId: run.set.id,
      qids: run.questions.map(function (q) { return q.id; }),
      idx: run.idx, drafts: run.drafts, subs: run.subs,
      view: ui.view === 'results' ? 'results' : 'quiz',
      startedAt: run.startedAt
    };
    saveStore();
  }
  function recordAttempt() {
    if (!run) return;
    var st = summarized();
    if (!st.answered) return;
    var entry = {
      attemptId: run.attemptId, setId: run.set.id, title: run.set.title, group: run.set.group,
      startedAt: run.startedAt, updatedAt: new Date().toISOString(),
      answered: st.answered, total: st.total, correct: st.correct, partial: st.partial, wrong: st.wrong,
      overallPct: Math.round(st.overallPct * 1000) / 10,
      scoring: run.set.scoring,
      marksEarned: st.marksEarned, marksMax: st.marksMax,
      msraPct: (st.msraPct != null ? Math.round(st.msraPct * 1000) / 10 : null),
      completed: st.answered === st.total
    };
    var idx = store.history.findIndex(function (h) { return h.attemptId === run.attemptId; });
    if (idx >= 0) store.history[idx] = entry; else store.history.unshift(entry);
    if (store.history.length > 40) store.history = store.history.slice(0, 40);
    saveStore();
  }
  function restoreCurrent() {
    var cur = store.current;
    if (!validSavedCurrent(cur)) return false;
    var set = setById(cur.setId);
    run = {
      set: set,
      questions: cur.qids.map(function (id) { return DATA.questions[id]; }),
      idx: Math.min(Math.max(0, cur.idx || 0), cur.qids.length - 1),
      drafts: cur.drafts || {}, subs: cur.subs || {},
      attemptId: cur.attemptId || ('a_' + Date.now()),
      startedAt: cur.startedAt || new Date().toISOString()
    };
    ui.view = cur.view === 'results' ? 'results' : 'quiz';
    if (ui.view === 'results') renderResults(); else renderQuiz(true);
    return true;
  }

  // ------------------------------------------------------------ grading
  function keyTiers(q) {
    var letters = q.options.map(function (o) { return o.letter; });
    var a = q.answer;
    if (a.ties && a.ties.length) {
      var flat = [];
      a.ties.forEach(function (t) { flat = flat.concat(t); });
      if (letters.every(function (l) { return flat.indexOf(l) !== -1; }) && flat.length === letters.length) return a.ties;
    }
    if (a.ranked) return a.ranked.map(function (l) { return [l]; });
    return null;
  }

  function gradeQuestion(q, user) {
    var letters = q.options.map(function (o) { return o.letter; });
    if (q.type === 'Ranking') {
      var tiers = keyTiers(q);
      var tierOf = {}, ranges = {}, pos = 0;
      tiers.forEach(function (tier, ti) {
        tier.forEach(function (l) { tierOf[l] = ti; ranges[l] = [pos, pos + tier.length - 1]; });
        pos += tier.length;
      });
      var upos = {};
      user.order.forEach(function (l, i) { upos[l] = i; });
      var perOption = {}, marks = 0, exactCountPos = 0;
      letters.forEach(function (l) {
        var r = ranges[l]; var up = upos[l];
        var dist = (up >= r[0] && up <= r[1]) ? 0 : Math.min(Math.abs(up - r[0]), Math.abs(up - r[1]));
        var m = Math.max(0, 4 - dist);
        marks += m;
        if (dist === 0) exactCountPos++;
        perOption[l] = { letter: l, userPos: up, keyTier: tierOf[l], keyRange: r, distance: dist, marks: m };
      });
      var tot = 0, good = 0;
      for (var i = 0; i < letters.length; i++) {
        for (var j = i + 1; j < letters.length; j++) {
          var a = letters[i], b = letters[j];
          if (tierOf[a] === tierOf[b]) continue;
          tot++;
          if ((tierOf[a] < tierOf[b]) === (upos[a] < upos[b])) good++;
        }
      }
      var pairwise = tot ? good / tot : 1;
      var exact = exactCountPos === letters.length;
      var top1 = tierOf[user.order[0]] === 0;
      var bottom1 = tierOf[user.order[user.order.length - 1]] === (tiers.length - 1);
      return { kind: 'ranking', perOption: perOption, exact: exact, pairwise: pairwise, top1: top1, bottom1: bottom1,
        marks: marks, maxMarks: 4 * letters.length, positionMatches: exactCountPos, keyTiers: tiers, totalTiers: tiers.length };
    }
    if (q.type === 'Select N') {
      var key = q.answer.selected.slice().sort();
      var sel = user.selected.slice().sort();
      var hits = sel.filter(function (l) { return key.indexOf(l) !== -1; });
      var missed = key.filter(function (l) { return sel.indexOf(l) === -1; });
      var wrong = sel.filter(function (l) { return key.indexOf(l) === -1; });
      return { kind: 'select', key: key, selected: sel, hits: hits, missed: missed, wrong: wrong,
        marks: 4 * hits.length, maxMarks: 4 * q.selectK, exact: hits.length === key.length && wrong.length === 0 };
    }
    // Rating
    var per = {}, exactC = 0, withinC = 0, mad = 0;
    letters.forEach(function (l) {
      var k = q.answer.ratings[l], u = user.ratings[l], d = Math.abs(k - u);
      if (d === 0) exactC++;
      if (d <= 1) withinC++;
      mad += d;
      per[l] = { letter: l, key: k, user: u, diff: d, exact: d === 0, within1: d <= 1 };
    });
    return { kind: 'rating', perOption: per, exactCount: exactC, within1Count: withinC, total: letters.length, meanAbs: mad / letters.length };
  }

  function statusOf(q, g) {
    if (q.type === 'Ranking') {
      if (g.exact) return 'correct';
      var strong = q.markScheme === 'msra' ? (g.marks / g.maxMarks) >= 0.5 : g.pairwise >= 0.6;
      return strong ? 'partial' : 'wrong';
    }
    if (q.type === 'Select N') return g.exact ? 'correct' : (g.hits.length > 0 ? 'partial' : 'wrong');
    if (g.exactCount === g.total) return 'correct';
    if (g.exactCount > 0 || g.within1Count > 0) return 'partial';
    return 'wrong';
  }

  // ------------------------------------------------------------ state helpers
  function draftFor(q) {
    if (!run.drafts[q.id]) {
      if (q.type === 'Ranking') run.drafts[q.id] = { order: q.options.map(function (o) { return o.letter; }) };
      else if (q.type === 'Select N') run.drafts[q.id] = { selected: [] };
      else run.drafts[q.id] = { ratings: {} };
    }
    return run.drafts[q.id];
  }
  function isComplete(q, draft) {
    if (q.type === 'Ranking') return draft.order && draft.order.length === q.options.length;
    if (q.type === 'Select N') return draft.selected && draft.selected.length === q.selectK;
    return q.options.every(function (o) { return draft.ratings[o.letter] != null; });
  }
  function startRun(set, questions, opts) {
    opts = opts || {};
    run = {
      set: set, questions: questions, idx: 0, drafts: {}, subs: {},
      attemptId: opts.attemptId || ('a_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)),
      startedAt: opts.startedAt || new Date().toISOString()
    };
    ui.view = 'quiz';
    saveCurrent();
    render();
  }

  // ------------------------------------------------------------ setup
  function renderSetup() {
    var selSet = setById(ui.setId);
    var allQs = setAllQuestions(selSet);
    var counts = typeCounts(allQs);
    if (ui.typeFilter !== 'all' && !counts[ui.typeFilter]) ui.typeFilter = 'all';
    var qCount = filteredQuestions(selSet, ui.typeFilter).length;
    var cards = '';
    var seenMcq = false;
    DATA.sets.forEach(function (s) {
      var qs = setAllQuestions(s), tc = typeCounts(qs);
      var typeBits = [];
      if (tc['Ranking']) typeBits.push(tc['Ranking'] + ' Ranking');
      if (tc['Select N']) typeBits.push(tc['Select N'] + ' Select');
      if (tc['Rating']) typeBits.push(tc['Rating'] + ' Rating');
      var active = s.id === ui.setId ? ' selected' : '';
      var isMcq = s.group === 'Third-party';
      if (isMcq && !seenMcq) { cards += '<div class="set-divider"><span>Third-party — third-party question sets · private build</span></div>'; seenMcq = true; }
      var scoreBadge = isMcq ? '<span class="badge b-red">Third-party · third-party</span>' : (s.scoring === 'msra' ? '<span class="badge b-teal">MSRA marks</span>' : '<span class="badge b-slate">Standard metrics</span>');
      cards += '<button type="button" class="set-card' + active + (isMcq ? ' thirdparty' : '') + '" data-action="set" data-id="' + s.id + '">' +
        '<div class="set-head"><span class="set-title">' + esc(s.title) + '</span>' + scoreBadge + '</div>' +
        '<div class="set-meta"><span class="badge b-blue">Tier ' + s.tier + '</span><span class="badge b-violet">' + esc(s.level) + '</span><span class="set-count">' + qs.length + ' Q · ' + typeBits.join(' · ') + '</span></div>' +
        '<div class="set-desc">' + esc(s.desc) + '</div></button>';
    });
    var chips = [['all', 'All types', allQs.length]];
    if (counts['Ranking']) chips.push(['Ranking', 'Ranking', counts['Ranking']]);
    if (counts['Select N']) chips.push(['Select N', 'Select ' + (selSet.id === 'f2-practice' ? '3' : 'N'), counts['Select N']]);
    if (counts['Rating']) chips.push(['Rating', 'Rating', counts['Rating']]);
    var chipHtml = chips.map(function (c) {
      return '<button type="button" class="chip' + (ui.typeFilter === c[0] ? ' active' : '') + '" data-action="filter" data-filter="' + c[0] + '">' + esc(c[1]) + ' <b>' + c[2] + '</b></button>';
    }).join('');
    var scoreNote = selSet.scoring === 'msra'
      ? 'MSRA marking: Ranking = 4 marks per option for a near miss (max 20/16); Select 3 = 4 marks per correct choice (max 12, no negative marking).'
      : 'No official marking scheme is published for this paper: feedback shows exact order/selection/ratings, pairwise concordance, top/bottom and near-miss stats where relevant.';
    var hasMcq = DATA.sets.some(function (s) { return s.group === 'Third-party'; });
    var introText = hasMcq
      ? 'Official / Work Psychology Group practice papers <strong>plus the two additional private question sets</strong> (appeared in previous actual exam vs not flagged — third-party keys). Answer one question at a time, submit to see correctness, marks/metrics, the key and the explanation; progress and attempt history are saved in this browser.'
      : 'All questions are from the extracted official / Work Psychology Group practice papers. Answer one question at a time, submit to see correctness, marks/metrics, the official key and the explanation; progress and attempt history are saved in this browser.';
    var secNote = hasMcq ? '(official papers + 2 additional sets)' : '(official keyed questions only)';
    var footNote = hasMcq
      ? 'Included: all official keyed practice papers + 2 additional sets (appeared in previous actual exam: 21 Q · not flagged: 230 Q). Not included: F2 2021/2022 scenarios and 9 MSRA Applicant Guide examples with no answer key.'
      : 'Not included: F2 2021/2022 scenarios and 9 MSRA Applicant Guide examples without answer keys. All other official practice papers with answer keys are included above.';
    // saved progress / attempt history panel
    var curValid = validSavedCurrent(store.current);
    var hist = store.history || [];
    var savedHtml = '';
    if (!storageOK || curValid || hist.length) {
      savedHtml += '<div class="card storage-panel">';
      if (!storageOK) {
        savedHtml += '<div class="callout amber" style="margin:0 0 10px"><strong>Browser storage is unavailable here.</strong> You can still practise, but progress and attempts will not persist after reload. (Tip: keep the file in one folder and open the same HTML file each time; some browsers restrict storage on <code>file://</code>.)</div>';
      }
      savedHtml += '<div class="storage-head"><div><div class="storage-title">💾 Saved locally on this device</div><div class="storage-sub">No server — progress, answers and attempt history stay in this browser (' + esc(STORAGE_KEY) + ').</div></div>' +
        '<div class="storage-actions">' +
        (curValid ? '<button type="button" class="btn-quiz primary" data-action="resume">Resume saved attempt</button>' : '') +
        ((curValid || hist.length) ? '<button type="button" class="btn-quiz ghost danger" data-action="reset">Reset progress</button>' : '') +
        '</div></div>';
      if (curValid) {
        var cs = setById(store.current.setId);
        var subCount = Object.keys(store.current.subs || {}).length;
        savedHtml += '<div class="saved-current"><strong>In progress:</strong> ' + esc(cs ? cs.title : store.current.setId) + ' · Question ' + ((store.current.idx || 0) + 1) + ' of ' + store.current.qids.length + ' · ' + subCount + ' answered</div>';
      }
      if (hist.length) {
        savedHtml += '<div class="history-title">Recent attempts</div><div class="history-list">';
        hist.slice(0, 10).forEach(function (h) {
          var when = '';
          try { when = new Date(h.updatedAt || h.startedAt).toLocaleString(); } catch (e) { when = h.updatedAt || ''; }
          var scoreTxt = (h.scoring === 'msra' && h.marksMax)
            ? (h.marksEarned + ' / ' + h.marksMax + ' marks' + (h.msraPct != null ? ' (' + h.msraPct + '%)' : ''))
            : ((h.overallPct != null ? h.overallPct + '%' : '—') + ' avg');
          savedHtml += '<div class="history-row"><span class="h-date">' + esc(when) + '</span><span class="h-title">' + esc(h.title) + '</span>' +
            '<span class="h-score">' + esc(scoreTxt) + '</span><span class="h-count">' + h.answered + '/' + h.total + ' answered · <b class="ok-t">' + h.correct + '</b> correct · <b class="part-t">' + h.partial + '</b> partial</span></div>';
        });
        savedHtml += '</div>';
        if (hist.length > 10) savedHtml += '<div class="storage-sub" style="margin-top:6px">Showing latest 10 of ' + hist.length + ' saved attempts.</div>';
      }
      savedHtml += '</div>';
    }
    app.innerHTML =
      '<div class="card quiz-intro">' +
        '<h2 style="margin-top:0;border-top:none;padding-top:0">Choose a paper and start practising</h2>' +
        '<p style="color:var(--muted);margin-top:0">' + introText + '</p>' +
        '<div class="callout teal" style="margin-bottom:0"><strong>How scoring works:</strong> ' + scoreNote + ' Rating items are not used in the live MSRA, so they are scored by exact agreement with the official rating key (plus within-1 agreement).</div>' +
      '</div>' +
      savedHtml +
      '<h2 class="quiz-sec">Practice sets <span class="muted-note">' + secNote + '</span></h2>' +
      '<div class="set-grid">' + cards + '</div>' +
      '<div class="card setup-bar">' +
        '<div class="setup-row"><div><div class="setup-label">Question type filter · ' + esc(selSet.title) + '</div><div class="type-chips">' + chipHtml + '</div></div>' +
        '<div class="setup-start"><div class="setup-label">' + qCount + ' question' + (qCount === 1 ? '' : 's') + ' selected</div>' +
        '<button type="button" class="btn-quiz primary big" data-action="start">Start practice →</button></div></div>' +
      '</div>' +
      '<p class="muted-p" style="font-size:.82rem">' + footNote + '</p>';
  }

  // ------------------------------------------------------------ quiz view
  function keyOrderText(q) {
    var t = keyTiers(q);
    if (!t) return '—';
    return t.map(function (tier) { return tier.join(' = '); }).join(' → ');
  }
  function keyRangeOf(q, letter) {
    var tiers = keyTiers(q);
    var pos = 0;
    for (var i = 0; i < tiers.length; i++) {
      var idx = tiers[i].indexOf(letter);
      if (idx !== -1) return [pos, pos + tiers[i].length - 1];
      pos += tiers[i].length;
    }
    return [0, 0];
  }

  function renderRanking(q, draft, sub) {
    var submitted = !!sub;
    var order = submitted ? sub.user.order : draft.order;
    var by = {}; q.options.forEach(function (o) { by[o.letter] = o; });
    var g = submitted ? sub.graded : null;
    var rows = order.map(function (l, i) {
      var o = by[l];
      var pill = '';
      if (submitted) {
        var r = keyRangeOf(q, l);
        var d = g.perOption[l].distance;
        var lab = r[0] === r[1] ? ('Key: ' + (r[0] + 1)) : ('Key: ' + (r[0] + 1) + '–' + (r[1] + 1) + ' tied');
        pill = '<span class="key-pill ' + (d === 0 ? 'kp-exact' : d === 1 ? 'kp-near' : 'kp-far') + '">' + lab + '</span>';
      }
      var btns = submitted ? '' :
        '<span class="order-btns">' +
          '<button type="button" class="ord-btn" data-action="rank-up" data-letter="' + l + '" aria-label="Move ' + l + ' up"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
          '<button type="button" class="ord-btn" data-action="rank-down" data-letter="' + l + '" aria-label="Move ' + l + ' down"' + (i === order.length - 1 ? ' disabled' : '') + '>↓</button>' +
        '</span>';
      var handle = submitted ? '' : '<span class="drag-handle" title="Drag to reorder" aria-hidden="true">⋮⋮</span>';
      return '<li class="rank-row' + (submitted ? ' locked' : '') + '" data-letter="' + l + '">' +
        '<span class="rank-pos">' + (i + 1) + '</span>' + handle +
        '<span class="opt-letter">' + l + '</span>' +
        '<span class="opt-text">' + esc(o.text) + '</span>' + pill + btns + '</li>';
    }).join('');
    var hint = submitted ? '' : '<div class="q-hint">Arrange the options from <strong>most appropriate (1)</strong> to <strong>least appropriate (' + q.options.length + ')</strong> — <strong>drag</strong> a row to reorder, or use the ↑ ↓ buttons.</div>';
    return hint + '<ol class="rank-list">' + rows + '</ol>';
  }

  function renderSelect(q, draft, sub) {
    var submitted = !!sub;
    var sel = submitted ? sub.user.selected : draft.selected;
    var key = q.answer.selected || [];
    var cards = q.options.map(function (o) {
      var l = o.letter;
      var chosen = sel.indexOf(l) !== -1;
      var cls = 'opt-card select-card';
      var badge = '';
      if (!submitted) {
        if (chosen) cls += ' selected';
      } else {
        var inKey = key.indexOf(l) !== -1, was = chosen;
        if (was && inKey) { cls += ' res-correct'; badge = '<span class="res-tag ok">✓ Correct choice</span>'; }
        else if (!was && inKey) { cls += ' res-missed'; badge = '<span class="res-tag missed">Missed correct option</span>'; }
        else if (was && !inKey) { cls += ' res-wrong'; badge = '<span class="res-tag wrong">Selected — not in key</span>'; }
      }
      var check = chosen ? '✓' : '';
      return '<button type="button" class="' + cls + '" data-action="toggle-select" data-letter="' + l + '" aria-pressed="' + (chosen ? 'true' : 'false') + '"' + (submitted ? ' disabled' : '') + '>' +
        '<span class="sel-check">' + check + '</span><span class="opt-letter">' + l + '</span><span class="opt-text">' + esc(o.text) + '</span>' + badge + '</button>';
    }).join('');
    var left = q.selectK - sel.length;
    var hint = submitted ? '' : '<div class="q-hint">Select exactly <strong>' + q.selectK + '</strong> most appropriate options. <span class="sel-count">' + sel.length + ' of ' + q.selectK + ' selected' + (left > 0 ? ' — ' + left + ' more needed' : '') + '</span></div>';
    return hint + '<div class="select-list">' + cards + '</div>';
  }

  function renderRating(q, draft, sub) {
    var submitted = !!sub;
    var ratings = submitted ? sub.user.ratings : draft.ratings;
    var g = submitted ? sub.graded : null;
    var scale = q.scale || [];
    var legend = '<div class="scale-legend">' + scale.map(function (s) { return '<span><b>' + s.value + '</b> ' + esc(s.label) + '</span>'; }).join('') + '</div>';
    var rows = q.options.map(function (o) {
      var l = o.letter;
      var cur = ratings[l];
      var btns = scale.map(function (s) {
        var cls = 'rate-btn' + (cur === s.value ? ' active' : '') + (submitted && q.answer.ratings[l] === s.value ? ' key-mark' : '');
        return '<button type="button" class="' + cls + '" data-action="rate" data-letter="' + l + '" data-value="' + s.value + '" title="' + esc(s.label) + '" aria-label="' + l + ' rating ' + s.value + ' ' + esc(s.label) + '"' + (submitted ? ' disabled' : '') + '>' + s.value + '</button>';
      }).join('');
      var curLabel = '';
      if (cur != null) {
        var found = scale.filter(function (s) { return s.value === cur; })[0];
        curLabel = esc(found ? found.label : ('Score ' + cur));
      }
      var resLine = '';
      if (submitted) {
        var p = g.perOption[l];
        var kLab = scale.filter(function (s) { return s.value === p.key; })[0];
        var cls = p.exact ? 'rr-exact' : (p.within1 ? 'rr-near' : 'rr-far');
        resLine = '<div class="rate-result ' + cls + '">Official key: <strong>' + p.key + '</strong> (' + esc(kLab ? kLab.label : '') + ') · Your rating: <strong>' + p.user + '</strong>' + (p.exact ? ' · ✓ exact' : (p.within1 ? ' · ±1' : ' · off by ' + p.diff)) + '</div>';
      }
      return '<div class="rate-row' + (submitted ? ' locked' : '') + '">' +
        '<div class="rate-top"><span class="opt-letter">' + l + '</span><span class="opt-text">' + esc(o.text) + '</span></div>' +
        '<div class="rate-controls"><div class="rate-scale">' + btns + '</div><div class="rate-cur">' + curLabel + '</div></div>' + resLine + '</div>';
    }).join('');
    return '<div class="q-hint">' + legend + '</div><div class="rate-list">' + rows + '</div>';
  }

  function feedbackHtml(q, sub) {
    var g = sub.graded;
    var status = sub.status;
    var bannerCls = status === 'correct' ? 'fb-correct' : status === 'partial' ? 'fb-partial' : 'fb-wrong';
    var icon = status === 'correct' ? '✓' : status === 'partial' ? '≈' : '✕';
    var title = '', subline = '', scoreTxt = '', chips = [], compare = '';

    if (q.type === 'Ranking') {
      var msra = q.markScheme === 'msra';
      var mpct = g.marks / g.maxMarks;
      if (msra) {
        title = g.exact ? 'Full marks — exact order!' : (g.marks > 0 ? 'Partially correct — near-miss marks' : 'Incorrect order');
        scoreTxt = g.marks + ' / ' + g.maxMarks + ' marks';
        subline = 'Official MSRA-style marking: 4 marks per option, −1 per position away (floor 0).';
        chips.push(['Exact order', g.exact ? 'Yes' : 'No']);
        chips.push(['Pairwise concordance', pct(g.pairwise)]);
        chips.push(['Top-1', g.top1 ? '✓' : '✗']);
        chips.push(['Bottom-1', g.bottom1 ? '✓' : '✗']);
        chips.push(['In exact position', g.positionMatches + ' / ' + q.options.length]);
      } else {
        title = g.exact ? 'Correct — exact order!' : (g.pairwise >= 0.6 ? 'Partially correct — close order' : 'Order not correct');
        scoreTxt = pct(g.pairwise) + ' pairwise';
        subline = 'No official marks published for this paper — standard ranking metrics shown.';
        chips.push(['Exact order', g.exact ? 'Yes' : 'No']);
        chips.push(['Top-1', g.top1 ? '✓' : '✗']);
        chips.push(['Bottom-1', g.bottom1 ? '✓' : '✗']);
        chips.push(['In exact position', g.positionMatches + ' / ' + q.options.length]);
      }
      compare = '<div class="cmp-lines"><div><span class="cmp-lbl">Official key</span><span class="cmp-val">' + esc(keyOrderText(q)) + '</span></div>' +
        '<div><span class="cmp-lbl">Your order</span><span class="cmp-val">' + esc(sub.user.order.join(' → ')) + '</span></div></div>';
    } else if (q.type === 'Select N') {
      var hit = g.hits.length, k = q.selectK;
      title = g.exact ? 'Correct — all ' + k + ' correct!' : (hit > 0 ? 'Partially correct — ' + hit + ' of ' + k + ' correct' : 'Incorrect — no correct choices');
      if (q.markScheme === 'msra') {
        scoreTxt = g.marks + ' / ' + g.maxMarks + ' marks';
        subline = 'Official MSRA-style marking: 4 marks per correct choice, no negative marking.';
        chips.push(['Correct choices', hit + ' / ' + k]);
      } else {
        scoreTxt = hit + ' / ' + k + ' correct';
        subline = 'No official marks published for this paper — standard selection metrics shown.';
        chips.push(['Correct choices', hit + ' / ' + k]);
      }
      if (g.missed.length) chips.push(['Missed', g.missed.join(', ')]);
      if (g.wrong.length) chips.push(['Not in key', g.wrong.join(', ')]);
      compare = '<div class="cmp-lines"><div><span class="cmp-lbl">Official selection</span><span class="cmp-val">' + esc((q.answer.selected || []).join(', ')) + '</span></div>' +
        '<div><span class="cmp-lbl">Your selection</span><span class="cmp-val">' + esc(sub.user.selected.slice().sort().join(', ') || '—') + '</span></div></div>';
    } else {
      title = g.exactCount === g.total ? 'All ratings exact!' : (g.exactCount + ' of ' + g.total + ' ratings exact');
      scoreTxt = g.exactCount + ' / ' + g.total + ' exact';
      subline = 'Ratings are not used in the live MSRA — scored by exact agreement with the official key (within-1 shown).';
      chips.push(['Exact ratings', g.exactCount + ' / ' + g.total]);
      chips.push(['Within ±1', g.within1Count + ' / ' + g.total]);
      chips.push(['Mean absolute difference', (Math.round(g.meanAbs * 100) / 100).toString()]);
    }

    var chipsHtml = chips.length ? '<div class="fb-chips">' + chips.map(function (c) { return '<span class="fb-chip"><b>' + esc(c[0]) + ':</b> ' + esc(c[1]) + '</span>'; }).join('') + '</div>' : '';
    var note = '';
    if (q.answer.status === 'derived_from_discussion') {
      note += '<div class="callout amber" style="margin:12px 0 0"><strong>Key derived from source discussion:</strong> ' + esc(q.answer.note || 'No official printed answer key; ranking derived from the worked discussion.') + '</div>';
    } else if (q.answer.note) {
      note += '<div class="callout amber" style="margin:12px 0 0"><strong>Note:</strong> ' + esc(q.answer.note) + '</div>';
    }
    if (q.examFlag) {
      note += '<div class="callout red" style="margin:12px 0 0"><strong>Third-party claim:</strong> this question’s explanation says it featured in a previous actual exam. That is a third-party claim and is not independently verified.</div>';
    }
    return '<div class="feedback ' + bannerCls + '">' +
      '<div class="fb-banner"><div class="fb-icon">' + icon + '</div><div class="fb-head"><div class="fb-title">' + esc(title) + '</div><div class="fb-sub">' + esc(subline) + '</div></div><div class="fb-score">' + esc(scoreTxt) + '</div></div>' +
      chipsHtml + compare + note +
      '<div class="explanation"><h3>Explanation <span class="src-note">official rationale</span></h3><div class="prose">' + q.explanationHtml + '</div></div>' +
      '</div>';
  }

  function navHtml() {
    var n = run.questions.length;
    var out = '';
    for (var i = 0; i < n; i++) {
      var q = run.questions[i];
      var sub = run.subs[q.id];
      var cls = [];
      if (i === run.idx && ui.view === 'quiz') cls.push('cur');
      if (sub) cls.push('st-' + sub.status);
      var statusLabel = sub ? (sub.status === 'correct' ? 'correct' : sub.status === 'partial' ? 'partial' : 'incorrect') : 'not answered';
      out += '<button type="button" class="qnav-btn ' + cls.join(' ') + '" data-action="goto" data-idx="' + i + '" title="Question ' + (i + 1) + ' · ' + statusLabel + '">' + (i + 1) + '</button>';
    }
    return out;
  }

  function summarized() {
    var st = { answered: 0, total: run.questions.length, correct: 0, partial: 0, wrong: 0,
      marksEarned: 0, marksMax: 0, headline: [], types: {} };
    function T(name) {
      if (!st.types[name]) st.types[name] = { n: 0, exact: 0, pairSum: 0, top1: 0, bottom1: 0, marks: 0, max: 0, hits: 0, kSum: 0, exactRatings: 0, within1: 0, options: 0, mad: 0 };
      return st.types[name];
    }
    run.questions.forEach(function (q) {
      var sub = run.subs[q.id]; if (!sub) return;
      st.answered++;
      var g = sub.graded;
      if (sub.status === 'correct') st.correct++; else if (sub.status === 'partial') st.partial++; else st.wrong++;
      if (q.type === 'Ranking') {
        var t = T('Ranking'); t.n++;
        if (g.exact) t.exact++;
        t.pairSum += g.pairwise; if (g.top1) t.top1++; if (g.bottom1) t.bottom1++;
        t.marks += g.marks; t.max += g.maxMarks;
        if (q.markScheme === 'msra') { st.marksEarned += g.marks; st.marksMax += g.maxMarks; }
        st.headline.push(q.markScheme === 'msra' ? g.marks / g.maxMarks : g.pairwise);
      } else if (q.type === 'Select N') {
        var t2 = T('Select N'); t2.n++;
        if (g.exact) t2.exact++;
        t2.hits += g.hits.length; t2.kSum += q.selectK;
        t2.marks += g.marks; t2.max += g.maxMarks;
        if (q.markScheme === 'msra') { st.marksEarned += g.marks; st.marksMax += g.maxMarks; }
        st.headline.push(q.markScheme === 'msra' ? g.marks / g.maxMarks : g.hits.length / q.selectK);
      } else {
        var t3 = T('Rating'); t3.n++;
        t3.exactRatings += g.exactCount; t3.within1 += g.within1Count; t3.options += g.total; t3.mad += g.meanAbs;
        st.headline.push(g.exactCount / g.total);
      }
    });
    st.overallPct = st.headline.length ? st.headline.reduce(function (a, b) { return a + b; }, 0) / st.headline.length : 0;
    if (run.set.scoring === 'msra' && st.marksMax > 0) st.msraPct = st.marksEarned / st.marksMax;
    return st;
  }

  function scoreCardHtml(st) {
    var answered = st.answered;
    var line = '';
    if (run.set.scoring === 'msra' && st.marksMax > 0) {
      line = '<div class="score-main">' + st.marksEarned + ' <span>/ ' + st.marksMax + ' marks</span></div><div class="score-sub">' + pct(st.marksEarned / st.marksMax) + ' · MSRA-style marks</div>';
    } else {
      line = '<div class="score-main">' + pct(st.overallPct) + '</div><div class="score-sub">average score across answered questions</div>';
    }
    return '<div class="side-score"><div class="side-score-label">Your score so far</div>' + line +
      '<div class="score-sub">' + answered + ' / ' + st.total + ' answered</div>' +
      '<div class="score-dots"><span class="sd ok"><b>' + st.correct + '</b> correct</span><span class="sd part"><b>' + st.partial + '</b> partial</span><span class="sd bad"><b>' + st.wrong + '</b> incorrect</span></div></div>';
  }

  function renderQuiz(scrollTop) {
    var q = run.questions[run.idx];
    var i = run.idx, n = run.questions.length;
    var sub = run.subs[q.id];
    var submitted = !!sub;
    var draft = submitted ? sub.user : draftFor(q);
    var scenario = (q.scenario || q.stem || '').trim();
    var instr = (q.instruction || '').trim();
    var stemHtml = scenario.split(/\n\s*\n/).map(function (p) { return '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>'; }).join('');
    var optionsHtml = '';
    if (q.type === 'Ranking') optionsHtml = renderRanking(q, draft, sub);
    else if (q.type === 'Select N') optionsHtml = renderSelect(q, draft, sub);
    else optionsHtml = renderRating(q, draft, sub);
    var complete = submitted || isComplete(q, draft);
    var st = summarized();
    var keyBadge = q.answer.status === 'derived_from_discussion' ? '<span class="badge b-amber">Key derived from discussion</span>' : '';
    var flagBadge = q.examFlag ? '<span class="badge b-amber">Third-party: appeared in previous actual exam</span>' : '';
    var msraBadge = q.markScheme === 'msra' ? '<span class="badge b-teal">MSRA papers</span>' : (run.set.group === 'Third-party' ? '<span class="badge b-red">Third-party · third-party key</span>' : '<span class="badge b-slate">' + esc(run.set.title) + '</span>');
    var actions = '<div class="quiz-actions">' +
      '<button type="button" class="btn-quiz ghost" data-action="prev"' + (i === 0 ? ' disabled' : '') + '>← Previous</button>';
    if (!submitted) {
      actions += '<button type="button" class="btn-quiz primary big" data-action="submit"' + (complete ? '' : ' disabled') + '>Submit answer</button>';
      if (!complete) {
        var need = q.type === 'Select N' ? ('Select exactly ' + q.selectK + ' options to enable submit.') : (q.type === 'Rating' ? 'Rate every option to enable submit.' : '');
        actions += '<span class="action-hint">' + need + '</span>';
      }
    } else {
      if (i < n - 1) actions += '<button type="button" class="btn-quiz primary big" data-action="next">Next question →</button>';
      else actions += '<button type="button" class="btn-quiz gold big" data-action="results">Finish &amp; see results →</button>';
    }
    actions += '</div>';

    app.innerHTML =
      '<div class="quiz-header card">' +
        '<div><div class="kicker">' + esc(run.set.group) + ' · ' + esc(run.set.title) + '</div>' +
        '<div class="quiz-sub">' + esc(run.set.desc) + '</div></div>' +
        '<div class="quiz-header-actions"><button type="button" class="btn-quiz ghost" data-action="results">Results</button><button type="button" class="btn-quiz ghost" data-action="reset" title="Clear saved progress and attempt history">Reset progress</button><button type="button" class="btn-quiz ghost" data-action="exit">Change paper</button></div>' +
      '</div>' +
      '<div class="quiz-progress"><div class="bar"><span style="width:' + Math.round(((i + 1) / n) * 100) + '%"></span></div><div class="pstat">Question <strong>' + (i + 1) + '</strong> of ' + n + ' · ' + st.answered + ' answered</div></div>' +
      '<div class="quiz-grid"><div class="quiz-main">' +
        '<div class="q-card card">' +
          '<div class="q-meta"><span class="q-num">Question ' + (i + 1) + '</span><span class="badge b-violet">' + esc(typeBadge(q)) + '</span>' + msraBadge + keyBadge + flagBadge + '<span class="q-id">' + esc(q.id) + '</span></div>' +
          '<div class="q-stem">' + stemHtml + '</div>' +
          (instr ? '<div class="q-instruction">' + esc(instr).replace(/\n/g, '<br>') + '</div>' : '') +
          '<div class="q-options">' + optionsHtml + '</div>' + actions +
        '</div>' +
        (submitted ? feedbackHtml(q, sub) : '') +
      '</div>' +
      '<aside class="quiz-side">' +
        scoreCardHtml(st) +
        '<div class="qnav-wrap"><div class="qnav-title">Questions</div><div class="qnav">' + navHtml() + '</div>' +
        '<div class="qnav-legend"><span><i class="lg ok"></i>correct</span><span><i class="lg part"></i>partial</span><span><i class="lg bad"></i>incorrect</span></div></div>' +
      '</aside></div>';
    if (scrollTop) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ------------------------------------------------------------ results
  function renderResults() {
    var st = summarized();
    var pctVal = run.set.scoring === 'msra' && st.marksMax > 0 ? (st.marksEarned / st.marksMax) : st.overallPct;
    var headlineBig = pct(pctVal);
    var headlineTxt = run.set.scoring === 'msra' && st.marksMax > 0
      ? (st.marksEarned + ' / ' + st.marksMax + ' marks · MSRA-style marking')
      : ('Average score across ' + st.answered + ' answered question' + (st.answered === 1 ? '' : 's'));
    var typeCards = [];
    var R = st.types['Ranking'], S = st.types['Select N'], RT = st.types['Rating'];
    if (R && R.n) {
      typeCards.push('<div class="card res-card"><span class="tag">Ranking</span><div class="res-n">' + R.n + ' <span>answered</span></div>' +
        '<ul class="res-list"><li><span>Exact order</span><b>' + R.exact + ' / ' + R.n + ' (' + pct0(R.exact / R.n) + ')</b></li>' +
        '<li><span>Mean pairwise concordance</span><b>' + pct(R.pairSum / R.n) + '</b></li>' +
        '<li><span>Top-1 correct</span><b>' + R.top1 + ' / ' + R.n + ' (' + pct0(R.top1 / R.n) + ')</b></li>' +
        '<li><span>Bottom-1 correct</span><b>' + R.bottom1 + ' / ' + R.n + ' (' + pct0(R.bottom1 / R.n) + ')</b></li>' +
        (run.set.scoring === 'msra' && R.max ? '<li><span>Marks earned</span><b>' + R.marks + ' / ' + R.max + ' (' + pct(R.marks / R.max) + ')</b></li>' : '') +
        '</ul></div>');
    }
    if (S && S.n) {
      var maxK = S.kSum || 1;
      typeCards.push('<div class="card res-card"><span class="tag">Select ' + (S.kSum / S.n) + '</span><div class="res-n">' + S.n + ' <span>answered</span></div>' +
        '<ul class="res-list"><li><span>Exact set</span><b>' + S.exact + ' / ' + S.n + ' (' + pct0(S.exact / S.n) + ')</b></li>' +
        '<li><span>Mean correct options</span><b>' + (Math.round((S.hits / S.n) * 100) / 100) + ' / ' + (maxK / S.n) + '</b></li>' +
        '<li><span>Option precision</span><b>' + pct(S.hits / maxK) + '</b></li>' +
        (run.set.scoring === 'msra' && S.max ? '<li><span>Marks earned</span><b>' + S.marks + ' / ' + S.max + ' (' + pct(S.marks / S.max) + ')</b></li>' : '') +
        '</ul></div>');
    }
    if (RT && RT.n) {
      typeCards.push('<div class="card res-card"><span class="tag">Rating</span><div class="res-n">' + RT.n + ' <span>answered</span></div>' +
        '<ul class="res-list"><li><span>Mean exact agreement</span><b>' + pct(RT.exactRatings / RT.options) + '</b></li>' +
        '<li><span>Exact ratings</span><b>' + RT.exactRatings + ' / ' + RT.options + '</b></li>' +
        '<li><span>Within ±1</span><b>' + RT.within1 + ' / ' + RT.options + ' (' + pct0(RT.within1 / RT.options) + ')</b></li>' +
        '<li><span>Mean absolute difference</span><b>' + (Math.round((RT.mad / RT.n) * 100) / 100) + '</b></li>' +
        '</ul></div>');
    }
    var unans = st.total - st.answered;
    var firstUnans = run.questions.findIndex(function (q) { return !run.subs[q.id]; });
    var ringStyle = 'background:conic-gradient(var(--brand) ' + (pctVal * 360).toFixed(1) + 'deg, #1c2c47 0deg)';
    app.innerHTML =
      '<div class="quiz-header card"><div><div class="kicker">' + esc(run.set.group) + ' · results</div><div class="quiz-sub">' + esc(run.set.title) + '</div></div>' +
      '<div class="quiz-header-actions"><button type="button" class="btn-quiz ghost" data-action="back">← Back to questions</button><button type="button" class="btn-quiz ghost" data-action="restart">Practice again</button><button type="button" class="btn-quiz ghost" data-action="reset" title="Clear saved progress and attempt history">Reset progress</button><button type="button" class="btn-quiz ghost" data-action="exit">Change paper</button></div></div>' +
      '<div class="results-hero card">' +
        '<div class="ring" style="' + ringStyle + '"><div class="ring-in"><b>' + headlineBig + '</b><span>' + (run.set.scoring === 'msra' ? 'marks' : 'score') + '</span></div></div>' +
        '<div class="results-summary"><h2 style="margin:0 0 4px;border:none;padding:0">' + esc(run.set.title) + '</h2>' +
        '<div class="res-line">' + esc(headlineTxt) + '</div>' +
        '<div class="res-line">Answered <strong>' + st.answered + '</strong> of <strong>' + st.total + '</strong> · <span class="ok-t">' + st.correct + ' correct</span> · <span class="part-t">' + st.partial + ' partial</span> · <span class="bad-t">' + st.wrong + ' incorrect</span>' + (unans ? ' · ' + unans + ' unanswered' : '') + '</div>' +
        '<div class="res-note">' + (run.set.scoring === 'msra' ? 'MSRA-style marks applied to Ranking and Select questions; derived keys and tied ranks handled as noted per question.' : 'No official marks are published for this paper — standard metrics per question type are shown below.') + ' <strong>Unofficial practice score — no guarantee of accuracy; use at your own risk.</strong> <a href="licence.html">Licence &amp; disclaimer</a>.</div>' +
        (unans ? '<div style="margin-top:10px"><button type="button" class="btn-quiz gold" data-action="unanswered" data-idx="' + firstUnans + '">Continue unanswered (' + unans + ') →</button></div>' : '') +
        '</div></div>' +
      (typeCards.length ? '<div class="res-grid">' + typeCards.join('') + '</div>' : '') +
      '<div class="card res-nav-card"><h3 style="margin-top:0">Review questions</h3><p style="color:var(--muted);margin-top:0;font-size:.9rem">Click a number to review that question, your answer and the explanation.</p>' +
      '<div class="qnav big">' + navHtml() + '</div>' +
      '<div class="qnav-legend"><span><i class="lg ok"></i>correct</span><span><i class="lg part"></i>partial</span><span><i class="lg bad"></i>incorrect</span></div></div>' +
      '<div class="quiz-bottom-actions"><button type="button" class="btn-quiz ghost" data-action="restart">Practice this paper again</button><button type="button" class="btn-quiz primary" data-action="exit">Choose another paper</button></div>';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function render() {
    if (!run || ui.view === 'setup') { renderSetup(); return; }
    if (ui.view === 'results') { renderResults(); return; }
    renderQuiz();
  }

  // ------------------------------------------------------------ pointer drag & drop ranking
  var drag = null;
  function rankRows() { return Array.prototype.slice.call(app.querySelectorAll('.rank-list .rank-row')); }
  function refreshRankNumbers() {
    var rows = rankRows();
    rows.forEach(function (r, i) {
      var pos = r.querySelector('.rank-pos'); if (pos) pos.textContent = i + 1;
      var up = r.querySelector('[data-action="rank-up"]'); if (up) up.disabled = i === 0;
      var dn = r.querySelector('[data-action="rank-down"]'); if (dn) dn.disabled = i === rows.length - 1;
    });
  }
  app.addEventListener('pointerdown', function (e) {
    if (!run || ui.view !== 'quiz') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    var row = e.target.closest ? e.target.closest('.rank-row') : null;
    if (!row) return;
    if (e.target.closest('.ord-btn')) return;
    var q = run.questions[run.idx];
    if (!q || q.type !== 'Ranking' || run.subs[q.id]) return;
    // On touch/pen, only the handle starts a drag so normal page scrolling still works.
    if (e.pointerType !== 'mouse' && !e.target.closest('.drag-handle')) return;
    var letter = row.getAttribute('data-letter');
    if (!letter) return;
    drag = { letter: letter, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, moved: false, row: row };
    e.preventDefault();
  });
  document.addEventListener('pointermove', function (e) {
    if (!drag || (drag.pointerId != null && e.pointerId !== drag.pointerId)) return;
    var dx = e.clientX - drag.startX, dy = e.clientY - drag.startY;
    if (!drag.moved && (Math.abs(dx) + Math.abs(dy) < 4)) return;
    if (!drag.moved) {
      drag.moved = true;
      drag.row.classList.add('dragging');
      document.body.classList.add('dragging-rank');
    }
    if (!run || ui.view !== 'quiz') return;
    var q = run.questions[run.idx];
    if (!q || q.type !== 'Ranking' || run.subs[q.id]) return;
    var draft = draftFor(q);
    var el = document.elementFromPoint(e.clientX, e.clientY);
    var target = el && el.closest ? el.closest('.rank-row') : null;
    if (!target) return;
    var targetLetter = target.getAttribute('data-letter');
    if (!targetLetter || targetLetter === drag.letter) return;
    var list = app.querySelector('.rank-list');
    if (!list) return;
    var rows = rankRows();
    var rowEls = {};
    rows.forEach(function (r) { rowEls[r.getAttribute('data-letter')] = r; });
    var rect = target.getBoundingClientRect();
    var before = e.clientY < rect.top + rect.height / 2;
    var from = draft.order.indexOf(drag.letter);
    if (from === -1) return;
    draft.order.splice(from, 1);
    var ti = draft.order.indexOf(targetLetter);
    if (ti === -1) return;
    draft.order.splice(before ? ti : ti + 1, 0, drag.letter);
    draft.order.forEach(function (l) { if (rowEls[l]) list.appendChild(rowEls[l]); });
    drag.row = rowEls[drag.letter];
    refreshRankNumbers();
  });
  function endDrag(e) {
    if (!drag) return;
    if (e && drag.pointerId != null && e.pointerId !== undefined && e.pointerId !== drag.pointerId) return;
    var moved = drag.moved;
    drag = null;
    document.body.classList.remove('dragging-rank');
    if (moved && run && ui.view === 'quiz') renderQuiz();
  }
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);

  // ------------------------------------------------------------ events
  app.addEventListener('click', function (e) {
    var el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    var action = el.getAttribute('data-action');
    if (action === 'set') {
      ui.setId = el.getAttribute('data-id'); ui.typeFilter = 'all'; renderSetup(); return;
    }
    if (action === 'filter') {
      ui.typeFilter = el.getAttribute('data-filter'); renderSetup(); return;
    }
    if (action === 'start') {
      var set = setById(ui.setId);
      startRun(set, filteredQuestions(set, ui.typeFilter)); return;
    }
    if (action === 'resume') { restoreCurrent(); return; }
    if (action === 'reset') {
      var msg = 'Clear all saved quiz progress and attempt history from this browser? This cannot be undone.';
      if (typeof window.confirm === 'function' && !window.confirm(msg)) return;
      store = blankStore();
      if (storageOK) { try { localStorage.removeItem(STORAGE_KEY); } catch (e) {} }
      run = null; ui.view = 'setup'; renderSetup(); return;
    }
    if (!run) return;
    var q = run.questions[run.idx];
    var draft = q ? draftFor(q) : null;
    var submitted = q && !!run.subs[q.id];
    if (action === 'rank-up' && !submitted) {
      var l = el.getAttribute('data-letter'); var i = draft.order.indexOf(l);
      if (i > 0) { draft.order.splice(i, 1); draft.order.splice(i - 1, 0, l); saveCurrent(); renderQuiz(); } return;
    }
    if (action === 'rank-down' && !submitted) {
      var l2 = el.getAttribute('data-letter'); var i2 = draft.order.indexOf(l2);
      if (i2 < draft.order.length - 1) { draft.order.splice(i2, 1); draft.order.splice(i2 + 1, 0, l2); saveCurrent(); renderQuiz(); } return;
    }
    if (action === 'toggle-select' && !submitted) {
      var l3 = el.getAttribute('data-letter'); var pos = draft.selected.indexOf(l3);
      if (pos !== -1) draft.selected.splice(pos, 1);
      else if (draft.selected.length < q.selectK) draft.selected.push(l3);
      saveCurrent(); renderQuiz(); return;
    }
    if (action === 'rate' && !submitted) {
      var l4 = el.getAttribute('data-letter'); var v = parseInt(el.getAttribute('data-value'), 10);
      draft.ratings[l4] = v; saveCurrent(); renderQuiz(); return;
    }
    if (action === 'submit' && !submitted) {
      if (!isComplete(q, draft)) return;
      var userCopy = JSON.parse(JSON.stringify(draft));
      var graded = gradeQuestion(q, userCopy);
      var status = statusOf(q, graded);
      run.subs[q.id] = { user: userCopy, graded: graded, status: status };
      saveCurrent(); recordAttempt();
      renderQuiz();
      var fb = document.querySelector('.feedback'); if (fb && fb.scrollIntoView) fb.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    if (action === 'prev') { if (run.idx > 0) { run.idx--; saveCurrent(); renderQuiz(true); } return; }
    if (action === 'next') { if (run.idx < run.questions.length - 1) { run.idx++; saveCurrent(); renderQuiz(true); } return; }
    if (action === 'goto' || action === 'unanswered') {
      var idx = parseInt(el.getAttribute('data-idx'), 10);
      if (!isNaN(idx)) { run.idx = idx; ui.view = 'quiz'; saveCurrent(); renderQuiz(true); } return;
    }
    if (action === 'results') { ui.view = 'results'; saveCurrent(); renderResults(); return; }
    if (action === 'back') { ui.view = 'quiz'; saveCurrent(); renderQuiz(true); return; }
    if (action === 'restart') {
      var s = run.set, qs = run.questions; startRun(s, qs); return;
    }
    if (action === 'exit' || action === 'setup') { run = null; ui.view = 'setup'; renderSetup(); return; }
  });

  function initFromQuery() {
    try {
      var params = new URLSearchParams(window.location.search);
      var qid = params.get('q');
      if (!qid || !DATA.questions[qid]) return false;
      var q = DATA.questions[qid];
      var pref = {
        'msra-2022.md': 'msra-2022', 'msra-2023.md': 'msra-2023', 'msra-applicant-guide.md': 'msra-guide',
        'f2-standalone-practice-paper.md': 'f2-practice', 'fp-2023-sample.md': 'fp-2023',
        'fp-2017-part1.md': 'fp-2017-p1', 'fp-2017-part2.md': 'fp-2017-p2', 'fp-2012.md': 'fp-2012',
        'dct.md': 'dct', 'dft-2021.md': 'dft-2021', 'dft-2016.md': 'dft-2016', 'fmproc-2024.md': 'fmproc-2024'
      }[q.sourceFile];
      var set = pref ? setById(pref) : null;
      if (!set || set.ids.indexOf(qid) === -1) {
        set = DATA.sets.filter(function (s) { return s.ids.indexOf(qid) !== -1; })[0];
      }
      if (!set) return false;
      startRun(set, setAllQuestions(set));
      var idx = run.questions.map(function (x) { return x.id; }).indexOf(qid);
      if (idx >= 0) { run.idx = idx; ui.view = 'quiz'; saveCurrent(); renderQuiz(true); }
      return true;
    } catch (err) { return false; }
  }
  if (!initFromQuery()) {
    if (!restoreCurrent()) render();
  }
})();
