/* Site search: runs in the browser over assets/pesquisa.json, no server and no AI calls.
 * Understands the subject, the school year (of the content or of the exam), the exam year and phase,
 * ignores filler words, matches plurals, word variants, synonyms and small typos, and ranks by where
 * the words were found. Also loaded by Node for tests (module.exports). */
var ExSearch = (function () {
  "use strict";

  function norm(s) {
    // NFKD also turns º/ª into o/a, so "12.º ano" and "1.ª fase" read as "12.o ano" and "1.a fase".
    return String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
  }
  function words(s) { return norm(s).split(/[^a-z0-9]+/).filter(Boolean); }

  // Plural and a few regular endings of European Portuguese, so "funções" and "função" meet.
  var ENDINGS = [["oes", "ao"], ["aes", "ao"], ["ais", "al"], ["eis", "el"], ["ois", "ol"], ["uis", "ul"], ["ns", "m"], ["res", "r"], ["zes", "z"]];
  function stem(w) {
    if (w.length <= 3 || /^\d+$/.test(w)) return w;
    for (var i = 0; i < ENDINGS.length; i++) {
      var e = ENDINGS[i];
      // Two letters before the ending ("mais" stays), one for "-ões": "iões" → "ião", "ações" → "ação".
      if (w.length >= e[0].length + (e[0] === "oes" ? 1 : 2) && w.slice(-e[0].length) === e[0]) return w.slice(0, -e[0].length) + e[1];
    }
    return w.slice(-1) === "s" ? w.slice(0, -1) : w;
  }

  // Words that say nothing about the content: the site only has exam exercises, all with solutions.
  var STOP = {};
  ("a o e as os um uma uns umas de da do das dos em na no nas nos com sem para por pelo pela sobre ao aos à que qual quais " +
   "como onde exercicio exercicios resolvido resolvidos resolvida resolvidas resolucao resolucoes solucao solucoes " +
   "correcao correcoes criterio criterios questao questoes pergunta perguntas ficha fichas teste testes pdf online gratis " +
   "materia materias tema temas nacional nacionais prova provas ano anos ensino secundario fase escola treino treinar praticar pratica"
  ).split(" ").forEach(function (w) { STOP[w] = 1; STOP[stem(w)] = 1; });
  var EXAM = { exame: 1, exames: 1, prova: 1, provas: 1, enunciado: 1, enunciados: 1 };
  var ORDINAL = { primeira: "1", segunda: "2", terceira: "3" };

  function commonPrefix(a, b) {
    var n = Math.min(a.length, b.length), i = 0;
    while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
    return i;
  }
  // Damerau-Levenshtein, giving up past k.
  function within(a, b, k) {
    if (Math.abs(a.length - b.length) > k) return false;
    var prev2 = null, prev = [], cur, i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i];
      var best = i;
      for (j = 1; j <= b.length; j++) {
        var c = a[i - 1] === b[j - 1] ? 0 : 1;
        var v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + c);
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
        cur[j] = v;
        if (v < best) best = v;
      }
      if (best > k) return false;
      prev2 = prev; prev = cur;
    }
    return prev[b.length] <= k;
  }
  // Endings that only change the form of a word: logaritm|o ~ logaritm|ica, combinatori|a ~ combinatori|o.
  var VARIANT = { "": 1, a: 1, o: 1, e: 1, ia: 1, io: 1, ica: 1, ico: 1, ca: 1, co: 1, al: 1 };
  var TYPO = 0.6;
  /** How well a query stem q stands for an indexed stem t: 1 same, less for a prefix, a variant or a typo. */
  function similar(q, t) {
    if (q === t) return 1;
    if (q.length < 3) return 0;
    if (t.indexOf(q) === 0) return 0.85;
    if (q.length < 5) return 0;
    var cp = commonPrefix(q, t);
    if (cp >= 5 && VARIANT[q.slice(cp)] && VARIANT[t.slice(cp)]) return 0.75;
    // A typo keeps the first letter: "probabilidads", "exponencias", not "renascimento" for "nascimento".
    if (t.length >= 5 && q[0] === t[0] && within(q, t, q.length >= 8 ? 2 : 1)) return TYPO;
    return 0;
  }

  var FIELDS = [["tt", 3], ["ta", 2.5], ["ts", 1.5], ["tw", 1]];

  function prepare(data) {
    var list = Array.isArray(data) ? data : data.e;
    var vocab = {};
    function field(s) {
      var out = {};
      words(s).forEach(function (w) { var st = stem(w); out[st] = 1; vocab[st] = 1; });
      return out;
    }
    list.forEach(function (e) {
      e.tt = field(e.t); e.ta = field(e.a); e.ts = field(e.s); e.tw = field(e.w);
      e.ttk = Object.keys(e.tt); e.tak = Object.keys(e.ta); e.tsk = Object.keys(e.ts); e.twk = Object.keys(e.tw);
    });
    // Synonyms: each group, as stemmed phrases; a one-word term can stand for any phrase of its group.
    var syn = {};
    (data.syn || []).forEach(function (group) {
      var phrases = group.map(function (p) { return words(p).map(stem); }).filter(function (p) { return p.length; });
      phrases.forEach(function (p) {
        if (p.length !== 1) return;
        syn[p[0]] = (syn[p[0]] || []).concat(phrases.filter(function (o) { return o.join(" ") !== p[0]; }));
      });
    });
    // Subject aliases, longest first so "matematica a" wins over "matematica".
    var subj = Object.keys(data.sub || {}).filter(function (k) { return words(k).length; }).map(function (k) { return { re: new RegExp("(^|[^a-z0-9])" + norm(k).replace(/[^a-z0-9]+/g, "[^a-z0-9]+") + "(?=$|[^a-z0-9])"), len: k.length, names: data.sub[k] }; })
      .sort(function (a, b) { return b.len - a.len; });
    return { list: list, vocab: Object.keys(vocab), syn: syn, subj: subj, cache: {} };
  }

  /** What the query asks for: subjects, grade, exam year and phase, exam intent and the content words left. */
  /** opt.keepSubject: read subject names as plain words. opt.bareNumber: a lone 10/11/12 is a word, not the grade. */
  function parse(engine, q, opt) {
    opt = opt || {};
    // "12ºano", "2ªfase": split the number from what follows, so they read like "12 o ano", "2 a fase".
    var s = " " + norm(q).replace(/[^a-z0-9]+/g, " ").replace(/(\d)([a-z])/g, "$1 $2").replace(/(^| )(\d+) ([oa])(ano|fase)(?= |$)/g, "$1$2 $3 $4") + " ";
    var r = { subjects: null, grade: "", year: "", phase: "", exam: false, words: [], bareGrade: false };
    // Each pattern stops before the next space (lookahead), so "2025 2026" or "12 11" read both.
    s = s.replace(/ (19|20)(\d\d)(?= )/g, function (m, a, b) { r.year = a + b; return ""; });
    // Época especial is stored as phase 3.
    s = s.replace(/ (epoca )?especial(?= )/g, function () { r.phase = "3"; return ""; })
      .replace(/ (primeira|segunda|terceira) fase(?= )/g, function (m, o) { r.phase = ORDINAL[o]; return ""; })
      .replace(/ ([123])( a)? fase(?= )/g, function (m, n) { r.phase = n; return ""; })
      .replace(/ fase ([123])(?= )/g, function (m, n) { r.phase = n; return ""; });
    s = s.replace(/ (10|11|12)( o)? ano(?= )/g, function (m, g) { r.grade = g; return ""; })
      .replace(/ ano (10|11|12)(?= )/g, function (m, g) { r.grade = g; return ""; })
      .replace(/ (10|11|12) o(?= )/g, function (m, g) { r.grade = g; return ""; });
    if (!opt.bareNumber) s = s.replace(/ (10|11|12)(?= )/g, function (m, g) { r.grade = g; r.bareGrade = true; return ""; });
    if (!opt.keepSubject) {
      for (var i = 0; i < engine.subj.length; i++) {
        var a = engine.subj[i];
        if (a.re.test(s)) {
          s = s.replace(a.re, "$1 ");
          r.subjects = (r.subjects || []).concat(a.names);
        }
      }
    }
    s.split(" ").forEach(function (w) {
      if (!w) return;
      if (EXAM[w]) { r.exam = true; return; }
      var st = stem(w);
      if (STOP[w] || STOP[st]) return;
      if (w.length < 2 && !/\d/.test(w)) return;
      if (r.words.indexOf(st) < 0) r.words.push(st);
    });
    return r;
  }

  /** The indexed stems a query stem can stand for, with their weights (synonyms slightly lower). */
  function expand(engine, w) {
    if (engine.cache[w]) return engine.cache[w];
    var alts = [{ p: [w], f: 1 }].concat((engine.syn[w] || []).map(function (p) { return { p: p, f: 0.9 }; }));
    var out = alts.map(function (alt) {
      return { f: alt.f, parts: alt.p.map(function (x) {
        var m = {}, exact = false;
        engine.vocab.forEach(function (t) {
          var v = similar(x, t);
          // A synonym is a known word: only itself or a form of it ("log" must not become "lógico").
          if (alt.f < 1 && v !== 1 && !(v === 0.75 && x.length >= 5)) v = 0;
          if (v) { m[t] = v; if (v > TYPO) exact = true; }
        });
        // Typos only when the word itself is nowhere: "romantismo" must not also find "romanos".
        if (exact) for (var t in m) if (m[t] === TYPO) delete m[t];
        var k = Object.keys(m);
        return { m: m, k: k, n: k.length };
      }) };
    });
    engine.cache[w] = out;
    return out;
  }
  function fieldScore(e, parts, fields) {
    // A phrase counts in a field when every one of its words is there; it scores by its weakest word.
    // Walks whichever is smaller, the field's words or the stems the query word stands for ("con" stands for hundreds).
    var best = 0;
    fields.forEach(function (f) {
      var set = e[f[0]], keys = e[f[0] + "k"], low = 1;
      for (var i = 0; i < parts.length && low; i++) {
        var m = parts[i].m, top = 0, j, t;
        if (keys.length < parts[i].n) {
          for (j = 0; j < keys.length; j++) if (m[keys[j]] > top) top = m[keys[j]];
        } else {
          for (j = 0; j < parts[i].k.length; j++) { t = parts[i].k[j]; if (set[t] && m[t] > top) top = m[t]; }
        }
        low = Math.min(low, top);
      }
      if (low * f[1] > best) best = low * f[1];
    });
    return best;
  }
  function wordScore(engine, e, w, fields) {
    var best = 0;
    expand(engine, w).forEach(function (alt) { var v = fieldScore(e, alt.parts, fields || FIELDS) * alt.f; if (v > best) best = v; });
    return best;
  }
  var TITLE = [["tt", 1]];

  function run(engine, r, scope, needAll) {
    var hasFilter = r.subjects || r.grade || r.year || r.phase;
    if (!r.words.length && !hasFilter && !r.exam) return [];
    var out = [];
    engine.list.forEach(function (e) {
      // scope: "12" (a grade page) or "12|Matemática A" (a subject page)
      if (scope && (e.g !== scope.split("|")[0] || (scope.indexOf("|") > 0 && e.sj !== scope.slice(scope.indexOf("|") + 1)))) return;
      if (r.subjects && r.subjects.indexOf(e.sj) < 0) return;
      if (r.grade && e.g !== r.grade && e.c !== r.grade) return;
      if ((r.year || r.phase) && e.k !== "e" && !r.words.length) return;
      if (e.k === "e" && ((r.year && e.y !== r.year) || (r.phase && e.f !== r.phase))) return;
      var score = 0, found = 0;
      for (var i = 0; i < r.words.length; i++) {
        var v = wordScore(engine, e, r.words[i]);
        if (v) { found++; score += v; }
      }
      if (r.words.length && found < (needAll ? r.words.length : Math.max(1, r.words.length - 1))) return;
      if (!r.words.length && e.k === "t" && (r.exam || r.year || r.phase)) return;
      // Every word in the title: the page is about exactly this.
      if (r.words.length && r.words.every(function (w) { return wordScore(engine, e, w, TITLE) >= 0.75; })) score += 3;
      if (e.k === "t") score += r.exam ? 0 : 1 + Math.min(1, (e.n || 0) / 100);
      if (e.k === "d") score += r.words.length ? 0.5 : 6;
      if (e.k === "e") score += r.exam || r.year || r.phase ? 4 : -1;
      if (r.grade && e.c === r.grade) score += 2;
      if (!needAll) score -= 2;
      out.push({ e: e, score: score });
    });
    return out.sort(function (a, b) {
      return b.score - a.score || (b.e.n || 0) - (a.e.n || 0) || String(b.e.y || "").localeCompare(String(a.e.y || "")) || String(a.e.f || "").localeCompare(String(b.e.f || ""));
    }).map(function (x) { return x.e; });
  }

  /** Results for a query, best first; scope limits them to one grade page or one subject page. approximate: not every word matched. */
  function search(engine, q, scope) {
    var first = parse(engine, q), res = run(engine, first, scope, true);
    // When nothing matches, read the query more literally: a lone 10/11/12 may be content ("11 de setembro"),
    // and a subject name a plain word ("o caso português").
    [{ bareNumber: true }, { keepSubject: true }, { keepSubject: true, bareNumber: true }].forEach(function (opt) {
      if (res.length || (opt.bareNumber && !first.bareGrade) || (opt.keepSubject && !first.subjects)) return;
      res = run(engine, parse(engine, q, opt), scope, true);
    });
    // Nearly all the words, keeping what the query said about subject, grade and exam.
    if (!res.length && first.words.length > 1) { res = run(engine, first, scope, false); res.approximate = true; }
    return res;
  }

  return { norm: norm, stem: stem, prepare: prepare, parse: parse, search: search };
})();
if (typeof module !== "undefined" && module.exports) module.exports = ExSearch;
