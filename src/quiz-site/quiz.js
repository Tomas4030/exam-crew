/* Offline exam review quiz. Data: window.CATALOG (catalog.js) + exams/<key>/data.js loaded on demand. */
(function () {
  "use strict";

  var CATALOG = window.CATALOG || [];
  var cache = {};
  var waiting = {};
  var app = document.getElementById("app");
  var crumbs = document.getElementById("crumbs");

  var TYPE_LABEL = {
    multiple_choice: "Escolha múltipla",
    multi_select: "Seleção múltipla",
    true_false: "Verdadeiro ou falso",
    open_answer: "Resposta aberta",
    short_answer: "Resposta curta",
    fill_blank: "Completamento",
    essay: "Texto",
    calculation: "Cálculo",
    proof: "Demonstração",
    matching: "Associação",
    ordering: "Ordenação"
  };

  window.__loadExam = function (key, payload) {
    cache[key] = payload;
    (waiting[key] || []).forEach(function (fn) { fn(payload); });
    delete waiting[key];
  };

  function loadExam(key, done) {
    if (cache[key]) return done(cache[key]);
    if (waiting[key]) return waiting[key].push(done);
    waiting[key] = [done];
    var s = document.createElement("script");
    s.src = "exams/" + encodeURIComponent(key) + "/data.js";
    s.onerror = function () {
      delete waiting[key];
      app.innerHTML = '<div class="empty">Não foi possível abrir este exame. Confirma que extraíste o ZIP inteiro antes de abrir o index.html.</div>';
    };
    document.head.appendChild(s);
  }

  // ---------- helpers ----------
  function esc(v) {
    return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  /** Exam text: escape, keep math for MathJax, markdown **bold**, line breaks. */
  function fmt(text) {
    var parts = String(text || "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "").split(/(\$\$[\s\S]*?\$\$|\$[^$]*\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\])/);
    return parts.map(function (p, i) {
      if (i % 2) return esc(p);
      return esc(p)
        .replace(/\*\*([\s\S]+?)\*\*/g, "<strong>$1</strong>")
        .replace(/\n{2,}/g, "</p><p>")
        .replace(/\n/g, "<br>");
    }).join("");
  }

  function para(text) { return "<p>" + fmt(text) + "</p>"; }

  function uniq(list) { return list.filter(function (v, i) { return v && list.indexOf(v) === i; }); }

  function byNum(a, b) { return String(a).localeCompare(String(b), "pt", { numeric: true }); }

  function storeKey(key) { return "exam-quiz:" + key; }
  function loadState(key) {
    try { return JSON.parse(localStorage.getItem(storeKey(key)) || "{}"); } catch (e) { return {}; }
  }
  function saveState(key, st) {
    try { localStorage.setItem(storeKey(key), JSON.stringify(st)); } catch (e) { /* private mode: keep in memory */ }
  }

  function typeset(el) {
    if (window.MathJax && window.MathJax.typesetPromise) window.MathJax.typesetPromise([el]).catch(function () {});
    else setTimeout(function () { typeset(el); }, 300);
  }

  function setCrumbs(list) {
    crumbs.innerHTML = list.map(function (c, i) {
      return i === list.length - 1 ? '<span aria-current="page">' + esc(c[0]) + "</span>" : '<a href="' + c[1] + '">' + esc(c[0]) + "</a>";
    }).join('<span class="sep" aria-hidden="true">/</span>');
  }

  function link() { return "#/" + Array.prototype.map.call(arguments, encodeURIComponent).join("/"); }

  /** Same paper (school year, subject, year, phase, code); older exports have no group, so each entry stands alone. */
  function groupOf(e) { return e.group || "key:" + e.key; }

  /** Current entry of each version of a paper, versão 1 first. */
  function versionsIn(group) {
    return CATALOG.filter(function (o) { return groupOf(o) === group && !o.superseded; })
      .sort(function (p, q) { return byNum(p.version || "1", q.version || "1"); });
  }

  // ---------- browse ----------
  function schoolYears() { return uniq(CATALOG.map(function (e) { return e.schoolYear; })).sort(byNum); }

  function viewHome() {
    setCrumbs([]);
    var years = schoolYears();
    var nQ = CATALOG.reduce(function (s, e) { return s + e.questions; }, 0);
    app.innerHTML =
      '<section class="intro">' +
        "<h1>Revisão dos exames digitalizados</h1>" +
        "<p>Escolhe um exame, responde às perguntas e compara com os critérios oficiais. " +
        "O objetivo é confirmar que o texto, as imagens e as respostas foram bem extraídos do PDF.</p>" +
        '<p class="meta">' + CATALOG.length + " exames, " + nQ + " perguntas</p>" +
      "</section>" +
      '<h2 class="level">Ano de escolaridade</h2>' +
      '<div class="tiles">' + years.map(function (y) {
        var n = CATALOG.filter(function (e) { return e.schoolYear === y; }).length;
        return '<a class="tile tile-big" href="' + link("y", y) + '"><span class="num">' + esc(y) + '.º</span><span class="sub">' + n + " exames</span></a>";
      }).join("") + "</div>";
  }

  function viewSubjects(y) {
    setCrumbs([["Início", "#/"], [y + ".º ano", ""]]);
    var list = CATALOG.filter(function (e) { return e.schoolYear === y; });
    var subjects = uniq(list.map(function (e) { return e.subject; })).sort(byNum);
    app.innerHTML = '<h2 class="level">Disciplina</h2><div class="tiles">' + subjects.map(function (s) {
      var exs = list.filter(function (e) { return e.subject === s; });
      var yrs = exs.map(function (e) { return +e.year; }).filter(Boolean);
      var span = yrs.length ? Math.min.apply(null, yrs) + "–" + Math.max.apply(null, yrs) : "";
      return '<a class="tile" href="' + link("y", y, "s", s) + '"><span class="name">' + esc(s) + '</span><span class="sub">' + exs.length + " exames" + (span ? ", " + span : "") + "</span></a>";
    }).join("") + "</div>";
  }

  function viewYears(y, s) {
    setCrumbs([["Início", "#/"], [y + ".º ano", link("y", y)], [s, ""]]);
    var list = CATALOG.filter(function (e) { return e.schoolYear === y && e.subject === s; });
    var years = uniq(list.map(function (e) { return e.year || "Sem ano"; })).sort(byNum).reverse();
    app.innerHTML = '<h2 class="level">' + esc(s) + '</h2><div class="years">' + years.map(function (a) {
      var n = list.filter(function (e) { return (e.year || "Sem ano") === a; }).length;
      return '<a class="year" href="' + link("y", y, "s", s, "a", a) + '"><span class="num">' + esc(a) + '</span><span class="sub">' + n + (n === 1 ? " exame" : " exames") + "</span></a>";
    }).join("") + "</div>";
  }

  function viewPhases(y, s, a) {
    setCrumbs([["Início", "#/"], [y + ".º ano", link("y", y)], [s, link("y", y, "s", s)], [a, ""]]);
    var list = CATALOG.filter(function (e) { return e.schoolYear === y && e.subject === s && (e.year || "Sem ano") === a; });
    // One tile per paper (its versions are switched inside the quiz); older copies of a version get their own tile.
    var tiles = [];
    uniq(list.map(groupOf)).forEach(function (g) {
      var vs = versionsIn(g);
      if (vs.length) tiles.push({ e: vs[0], versions: vs });
      list.filter(function (e) { return groupOf(e) === g && e.superseded; }).forEach(function (e) { tiles.push({ e: e, old: true }); });
    });
    tiles.sort(function (p, q) { return byNum(p.e.phase + p.e.variant + (p.old ? "~" : ""), q.e.phase + q.e.variant + (q.old ? "~" : "")); });
    var dupPhase = function (e) { return uniq(list.filter(function (o) { return o.phase === e.phase; }).map(groupOf)).length > 1; };
    app.innerHTML = '<h2 class="level">' + esc(s) + " de " + esc(a) + '</h2><div class="tiles">' + tiles.map(function (t) {
      var e = t.e;
      var st = loadState(e.key);
      var seen = Object.keys(st.revealed || {}).length;
      var vlabel = t.old ? "Cópia anterior, versão " + (e.version || "1")
        : t.versions.length > 1 ? "Versões " + t.versions.map(function (v) { return v.version; }).join(" e ") : "";
      return '<a class="tile tile-exam" href="#/q/' + encodeURIComponent(e.key) + '">' +
        '<span class="name">' + esc(e.phase ? e.phase.charAt(0).toUpperCase() + e.phase.slice(1) : "Fase única") + "</span>" +
        (dupPhase(e) && e.variant ? '<span class="variant">' + esc(e.variant) + "</span>" : "") +
        (vlabel ? '<span class="variant">' + esc(vlabel) + "</span>" : "") +
        '<span class="sub">' + e.questions + " perguntas" + (e.examCode ? ", prova " + esc(e.examCode) : "") + "</span>" +
        '<span class="bar" aria-label="' + seen + " de " + e.questions + ' corrigidas"><span style="width:' + (e.questions ? Math.round(100 * seen / e.questions) : 0) + '%"></span></span>' +
      "</a>";
    }).join("") + "</div>";
  }

  // ---------- quiz ----------
  function figures(q, exam, key) {
    var base = "exams/" + key + "/";
    var out = [];
    var seen = {};
    function add(rel, caption) {
      if (!rel || seen[rel]) return;
      seen[rel] = true;
      out.push({ src: base + rel, caption: caption || "" });
    }
    function path(o) { return o && (o.relativePath || ""); }
    function assetPath(a) {
      if (!a) return "";
      var c = a.crops || {};
      return path(c.best) || path(a.crop) || path(c.visual) || path(c.context) || path(c.full) || a.relativePath || "";
    }
    function findAsset(id) { return (exam.assets || []).filter(function (a) { return a.id === id; })[0]; }

    (q.sourceRefs || []).forEach(function (ref) {
      var src = (exam.sources || []).filter(function (s) { return s.sourceId === ref.sourceId; })[0];
      if (!src) return;
      var c = src.crops || {};
      if (ref.childId) {
        var child = (src.childCrops || {})[ref.childId] || (c.children || {})[ref.childId];
        var p = path(child);
        if (!p && src.assetRefs && src.assetRefs.length) {
          var last = String(ref.childId).split("_").pop().toLowerCase();
          var idx = /^[a-z]$/.test(last) ? last.charCodeAt(0) - 97 : /^\d+$/.test(last) ? +last - 1 : -1;
          p = assetPath(findAsset(src.assetRefs[idx]));
        }
        if (p) return add(p, src.label);
      }
      var full = path(c.best) || path(c.full) || path(c.document) || path(c.visual);
      if (full) add(full, src.label);
      else if (src.text && !seen["text:" + src.sourceId]) {
        seen["text:" + src.sourceId] = true;
        out.push({ text: src.text, caption: src.label || "" });
      }
    });

    [].concat(q.imageRefs || [], q.assetRefs || []).forEach(function (id) {
      var a = findAsset(id);
      add(assetPath(a), a && a.label);
    });

    if (!out.length) (q.media || []).forEach(function (m) { add(m.relativePath); });
    return out;
  }

  function versionsOf(criteria) {
    var v = {};
    ((criteria && criteria.items) || []).forEach(function (it) {
      Object.keys(it.correctAnswer || {}).forEach(function (k) { v[k] = true; });
    });
    var list = Object.keys(v).sort(byNum);
    return list.length ? list : ["v1"];
  }

  function letters(text) {
    return uniq((String(text || "").toUpperCase().match(/\b[A-H]\b/g) || []));
  }

  function viewQuiz(key, index) {
    var meta = CATALOG.filter(function (e) { return e.key === key; })[0];
    if (!meta) { app.innerHTML = '<div class="empty">Exame não encontrado. <a href="#/">Voltar ao início</a></div>'; return; }
    setCrumbs([
      ["Início", "#/"],
      [meta.schoolYear + ".º ano", link("y", meta.schoolYear)],
      [meta.subject, link("y", meta.schoolYear, "s", meta.subject)],
      [meta.year || "Sem ano", link("y", meta.schoolYear, "s", meta.subject, "a", meta.year || "Sem ano")],
      [(meta.phase || "Fase única") + (versionsIn(groupOf(meta)).length > 1 ? ", versão " + (meta.version || "1") : ""), ""]
    ]);
    app.innerHTML = '<div class="empty">A abrir o exame…</div>';

    loadExam(key, function (data) {
      var exam = data.exam;
      var criteria = data.criteria;
      var questions = (exam.questions || []).filter(function (q) { return q.statement || (q.options && q.options.length); });
      var crit = {};
      ((criteria && criteria.items) || []).forEach(function (it) {
        if (it.questionId && it.status === "matched") crit[it.questionId] = it;
      });
      // The options shown are those of this version's PDF, so only its key applies; the other version is another
      // entry (its own PDF and key), reached with the switch below.
      var version = "v" + (((criteria || {}).metadata || {}).examVersion || meta.version || "1");
      var multiVersion = versionsOf(criteria).length > 1;
      var siblings = versionsIn(groupOf(meta));
      var st = loadState(key);
      st.answers = st.answers || {};
      st.revealed = st.revealed || {};
      var i = Math.max(0, Math.min(questions.length - 1, isNaN(index) ? (st.last || 0) : index));

      function save() { saveState(key, st); }

      function render() {
        var q = questions[i];
        st.last = i;
        save();
        if (!q) { app.innerHTML = '<div class="empty">Este exame não tem perguntas.</div>'; return; }
        var item = crit[q.questionId];
        var shown = !!st.revealed[q.questionId];
        var ans = st.answers[q.questionId];
        var keyText = item ? (item.answer || "") : "";
        var isChoice = (q.options || []).length >= 2 && /multiple_choice|multi_select|true_false/.test(q.type);
        var multi = q.type === "multi_select";
        var correct = isChoice ? letters(keyText) : [];
        var chosen = multi ? letters(ans) : ans ? [ans] : [];

        var figs = figures(q, exam, key);
        var figHtml = figs.map(function (f) {
          if (f.text) {
            return '<figure class="source-text">' + (f.caption ? "<figcaption>" + esc(f.caption) + "</figcaption>" : "") + '<div class="excerpt">' + para(f.text) + "</div></figure>";
          }
          return '<figure class="fig"><img src="' + esc(f.src) + '" alt="' + esc(f.caption || "Imagem da pergunta") + '" loading="lazy">' +
            (f.caption ? "<figcaption>" + esc(f.caption) + "</figcaption>" : "") + "</figure>";
        }).join("");

        var answerHtml;
        if (isChoice) {
          answerHtml = '<fieldset class="options"><legend class="sr">Opções</legend>' + q.options.map(function (o) {
            var L = String(o.letter || "").trim().toUpperCase();
            var isSel = chosen.indexOf(L) >= 0;
            var isKey = shown && correct.indexOf(L) >= 0;
            var cls = ["opt", isSel ? "sel" : "", isKey ? "key" : "", shown && isSel && correct.length && !isKey ? "wrong" : ""].join(" ");
            return '<label class="' + cls + '">' +
              '<input type="' + (multi ? "checkbox" : "radio") + '" name="opt" value="' + esc(L) + '"' + (isSel ? " checked" : "") + ">" +
              '<span class="letter">' + esc(L) + (isKey ? '<svg class="ring" viewBox="0 0 40 40" aria-hidden="true"><path d="M20 3C9 3 3 10 3.5 20.5S11 37 21 37s16-7 15.5-17S29 2.5 17 4.5"/></svg>' : "") + "</span>" +
              '<span class="otext">' + (o.text ? fmt(o.text) : "") +
                (o.imageRelativePath ? '<img src="' + esc("exams/" + key + "/" + o.imageRelativePath) + '" alt="' + esc(o.imageAlt || "Opção " + L) + '" loading="lazy">' : "") +
              "</span></label>";
          }).join("") + "</fieldset>";
        } else {
          answerHtml = '<label class="write"><span class="sr">A tua resposta</span><textarea rows="6" placeholder="Escreve a tua resposta…">' + esc(ans || "") + "</textarea></label>";
        }

        var verdict = "";
        if (shown && isChoice && chosen.length && correct.length) {
          var ok = chosen.length === correct.length && chosen.every(function (c) { return correct.indexOf(c) >= 0; });
          verdict = '<p class="verdict ' + (ok ? "ok" : "no") + '">' + (ok ? "A tua resposta coincide com a chave." : "A tua resposta não coincide com a chave.") + "</p>";
        }

        var marginBody;
        if (!shown) {
          marginBody = '<p class="hint">Responde primeiro, depois compara com os critérios oficiais.</p>' +
            '<button type="button" class="btn-red" data-act="reveal">Mostrar correção</button>';
        } else if (!item) {
          marginBody = '<p class="missing">Esta pergunta não ficou associada a nenhum item dos critérios. Vale a pena confirmar no PDF dos critérios.</p>';
        } else {
          marginBody =
            (keyText ? '<div class="keybox"><span class="klabel">Resposta' + (multiVersion ? ", versão " + esc(version.slice(1)) : "") + '</span><span class="kval">' + fmt(keyText) + "</span></div>" : "") +
            verdict +
            (item.rawText ? '<div class="criteria"><h3>Critério' + (item.points ? " (" + esc(item.points) + " pontos)" : "") + "</h3>" + para(String(item.rawText).replace(/;\s+/g, ";\n")) + "</div>" : "") +
            '<button type="button" class="btn-ghost" data-act="hide">Esconder correção</button>';
        }

        var groups = uniq(questions.map(function (x) { return x.group || ""; }));
        var nav = groups.map(function (g) {
          return '<div class="ngroup">' + (g ? "<h3>" + esc(g) + "</h3>" : "") + '<div class="nbtns">' + questions.map(function (x, j) {
            if ((x.group || "") !== g) return "";
            var c = ["nb", j === i ? "cur" : "", st.answers[x.questionId] ? "done" : "", st.revealed[x.questionId] ? "seen" : ""].join(" ");
            return '<button type="button" class="' + c + '" data-go="' + j + '" aria-label="Pergunta ' + esc(x.displayNumber || x.number) + '">' + esc(x.number) + "</button>";
          }).join("") + "</div></div>";
        }).join("");

        app.innerHTML =
          '<div class="quiz">' +
            '<aside class="qnav" aria-label="Perguntas">' +
              '<div class="exam-title"><strong>' + esc(meta.subject) + "</strong><span>" + esc([meta.year, meta.phase].filter(Boolean).join(", ")) + "</span></div>" +
              (siblings.length > 1
                ? '<div class="vswitch" role="group" aria-label="Versão da prova">' + siblings.map(function (o) {
                    var cur = o.key === key;
                    return '<a href="#/q/' + encodeURIComponent(o.key) + "/" + i + '"' + (cur ? ' aria-current="true"' : "") + ">Versão " + esc(o.version || "1") + "</a>";
                  }).join("") + "</div>"
                : multiVersion ? '<p class="version-note">Versão ' + esc(version.slice(1)) + " da prova</p>" : "") +
              nav +
              '<div class="legend"><span><i class="dot done"></i>respondida</span><span><i class="dot seen"></i>corrigida</span></div>' +
              (meta.sourceUrl ? '<a class="pdf" href="' + esc(meta.sourceUrl) + '" target="_blank" rel="noopener">Enunciado original (PDF)</a>' : "") +
              (meta.criteriaUrl ? '<a class="pdf" href="' + esc(meta.criteriaUrl) + '" target="_blank" rel="noopener">Critérios originais (PDF)</a>' : "") +
            "</aside>" +
            '<article class="paper">' +
              '<header class="qhead"><span class="qnum">' + esc(q.displayNumber || q.number) + "</span>" +
                '<span class="qmeta">' + esc([TYPE_LABEL[q.type] || q.type, q.points ? q.points + " pontos" : "", q.sourcePage ? "página " + q.sourcePage + " do PDF" : ""].filter(Boolean).join(", ")) + "</span></header>" +
              ((q.topics || []).length ? '<ul class="qtopics" aria-label="Tópicos das Aprendizagens Essenciais">' + q.topics.map(function (t) {
                return "<li>" + esc(t.theme) + " / " + esc(t.topic) + ' <span>' + esc(t.grade) + ".º ano</span></li>";
              }).join("") + "</ul>" : "") +
              figHtml +
              '<div class="statement">' + para(q.statement) + "</div>" +
              answerHtml +
              '<footer class="pager">' +
                '<button type="button" class="btn-ghost" data-go="' + (i - 1) + '"' + (i === 0 ? " disabled" : "") + ">Anterior</button>" +
                '<span class="count">' + (i + 1) + " de " + questions.length + "</span>" +
                '<button type="button" class="btn-blue" data-go="' + (i + 1) + '"' + (i === questions.length - 1 ? " disabled" : "") + ">Seguinte</button>" +
              "</footer>" +
            "</article>" +
            '<aside class="margin' + (shown ? " open" : "") + '" aria-live="polite"><h2>Correção</h2>' + marginBody + "</aside>" +
          "</div>";

        history.replaceState(null, "", "#/q/" + encodeURIComponent(key) + "/" + i);
        typeset(app);
      }

      app.onclick = function (ev) {
        var t = ev.target.closest("button");
        if (!t) return;
        var q = questions[i];
        if (t.hasAttribute("data-go")) {
          var j = +t.getAttribute("data-go");
          if (j >= 0 && j < questions.length) { i = j; render(); window.scrollTo(0, 0); }
        } else if (t.getAttribute("data-act") === "reveal") { st.revealed[q.questionId] = true; render(); }
        else if (t.getAttribute("data-act") === "hide") { delete st.revealed[q.questionId]; render(); }
      };
      app.onchange = function (ev) {
        var q = questions[i];
        if (ev.target.name !== "opt") return;
        if (ev.target.type === "checkbox") {
          st.answers[q.questionId] = Array.prototype.map.call(app.querySelectorAll('input[name="opt"]:checked'), function (x) { return x.value; }).join(",");
        } else st.answers[q.questionId] = ev.target.value;
        save();
        render();
      };
      app.oninput = function (ev) {
        if (ev.target.tagName !== "TEXTAREA") return;
        st.answers[questions[i].questionId] = ev.target.value;
        save();
      };
      document.onkeydown = function (ev) {
        if (/TEXTAREA|INPUT/.test(document.activeElement.tagName) && document.activeElement.type !== "radio" && document.activeElement.type !== "checkbox") return;
        if (!app.querySelector(".quiz")) return;
        if (ev.key === "ArrowRight" && i < questions.length - 1) { i++; render(); }
        if (ev.key === "ArrowLeft" && i > 0) { i--; render(); }
      };

      render();
    });
  }

  // ---------- router ----------
  function route() {
    app.onclick = app.onchange = app.oninput = document.onkeydown = null;
    var p = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
    if (p[0] === "q" && p[1]) return viewQuiz(p[1], parseInt(p[2], 10));
    if (p[0] === "y" && p[1] && p[2] === "s" && p[3] && p[4] === "a" && p[5]) return viewPhases(p[1], p[3], p[5]);
    if (p[0] === "y" && p[1] && p[2] === "s" && p[3]) return viewYears(p[1], p[3]);
    if (p[0] === "y" && p[1]) return viewSubjects(p[1]);
    viewHome();
  }

  window.addEventListener("hashchange", route);
  route();
})();
