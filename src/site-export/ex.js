/* Exercícios de exames nacionais: accordion, answers, filters, progress and topic search. No dependencies. */
(function () {
  "use strict";
  var root = document.querySelector(".ex");
  if (!root) return;
  var BASE = root.getAttribute("data-base") || "/";

  function $all(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  function norm(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(); }
  function esc(s) { return String(s || "").replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }

  // ---------- MathJax: typeset a question when it is opened ----------
  function typeset(el, tries) {
    if (el.getAttribute("data-typeset")) return;
    if (window.MathJax && window.MathJax.typesetPromise) {
      el.setAttribute("data-typeset", "1");
      window.MathJax.typesetPromise([el]).catch(function () {});
    } else if ((tries || 0) < 40) setTimeout(function () { typeset(el, (tries || 0) + 1); }, 300);
  }

  // ---------- progress ----------
  var DONE = "ex-feito:";
  function isDone(q) { return store(DONE + q.getAttribute("data-qid")) === "1"; }
  function markDone(q) {
    store(DONE + q.getAttribute("data-qid"), "1");
    q.classList.add("is-done");
    updateProgress();
  }
  function updateProgress() {
    var visible = $all(".ex-q").filter(function (q) { return !q.parentNode.classList.contains("ex-hidden"); });
    var done = visible.filter(isDone).length;
    $all("[data-done]").forEach(function (el) { el.textContent = done; });
    $all("[data-total]").forEach(function (el) { el.textContent = visible.length; });
    $all(".ex-bar span").forEach(function (el) { el.style.width = (visible.length ? Math.round(100 * done / visible.length) : 0) + "%"; });
  }
  // Topic guides are open from the start: typeset their formulas once MathJax is there.
  $all(".ex-guide").forEach(function (g) { typeset(g); });
  $all(".ex-q").forEach(function (q) {
    if (isDone(q)) q.classList.add("is-done");
    q.addEventListener("toggle", function () { if (q.open) typeset(q); });
  });

  // ---------- answers ----------
  function ids(s) { return String(s || "").split(",").filter(Boolean); }
  function say(body, text, ok) {
    var v = body.querySelector(".ex-verdict");
    if (!v) return;
    v.textContent = text;
    v.className = "ex-verdict" + (ok === true ? " ok" : ok === false ? " no" : "");
  }
  // Options, sub-items, matching and true/false: each list is one choice (or several, data-multi), and the
  // answer is marked right or wrong as soon as it is given; the right option only shows with "Ver solução".
  function check(body, reveal) {
    var key = ids(body.getAttribute("data-answer"));
    if (!key.length) return false;
    var lists = $all(".ex-opts", body);
    var chosen = $all(".ex-opt[aria-pressed='true']", body).map(function (b) { return b.getAttribute("data-l"); });
    var needed = lists.length > 1 ? lists.length : key.length;
    var complete = chosen.length >= needed;
    $all(".ex-opt", body).forEach(function (b) {
      var l = b.getAttribute("data-l"), sel = b.getAttribute("aria-pressed") === "true", right = key.indexOf(l) >= 0;
      b.classList.toggle("is-key", right && (sel || !!reveal));
      b.classList.toggle("is-wrong", sel && !right);
    });
    if (!chosen.length) { say(body, "", null); return false; }
    var good = chosen.filter(function (c) { return key.indexOf(c) >= 0; }).length;
    if (!complete) {
      var left = needed - chosen.length, fine = good === chosen.length;
      say(body, (fine ? "Até aqui, certo. " : "") + (left === 1 ? "Falta 1." : "Faltam " + left + "."), fine ? null : false);
      return false;
    }
    var ok = good === key.length && chosen.length === key.length;
    say(body, ok ? "Certo!" : lists.length > 1 ? "Acertaste " + good + " de " + needed + "." : "Não é esta.", ok);
    return true;
  }

  // Ordering: click the options in order; clicking a numbered one undoes it and everything after it.
  function orderOf(list) {
    return $all(".ex-opt", list).filter(function (b) { return b.getAttribute("data-pos"); })
      .sort(function (a, b) { return a.getAttribute("data-pos") - b.getAttribute("data-pos"); })
      .map(function (b) { return b.getAttribute("data-l"); });
  }
  function checkOrder(body, list) {
    var key = ids(list.getAttribute("data-order")), seq = orderOf(list), nFixed = list.hasAttribute("data-fixed") ? ids(list.getAttribute("data-fixed")).length : 0;
    $all(".ex-opt", list).forEach(function (b) {
      var p = b.getAttribute("data-pos");
      b.querySelector(".ex-pos").textContent = p || "";
      b.setAttribute("aria-pressed", p ? "true" : "false");
      b.classList.remove("is-key", "is-wrong");
    });
    var s = body.querySelector(".ex-seq");
    if (s) s.textContent = seq.length ? "A tua ordem: " + seq.join(" → ") : "";
    if (seq.length < key.length) {
      var left = key.length - seq.length;
      say(body, seq.length > nFixed ? (left === 1 ? "Falta 1." : "Faltam " + left + ".") : "", null);
      return false;
    }
    var good = 0;
    $all(".ex-opt", list).forEach(function (b) {
      var ok = key[b.getAttribute("data-pos") - 1] === b.getAttribute("data-l");
      if (ok) good++;
      b.classList.add(ok ? "is-key" : "is-wrong");
    });
    say(body, good === key.length ? "Certo!" : "Acertaste " + good + " de " + key.length + " posições.", good === key.length);
    return true;
  }

  // Written answers stay in this browser, per question.
  var RESP = "ex-resp:", SELF = "ex-auto:";
  $all(".ex-q").forEach(function (q) {
    var qid = q.getAttribute("data-qid"), ta = q.querySelector(".ex-write textarea");
    if (ta) {
      ta.value = store(RESP + qid) || "";
      ta.addEventListener("input", function () { store(RESP + qid, ta.value); });
    }
    var self = store(SELF + qid);
    if (self) $all("[data-self]", q).forEach(function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-self") === self ? "true" : "false"); });
  });

  root.addEventListener("click", function (ev) {
    var opt = ev.target.closest(".ex-opt");
    if (opt) {
      var list = opt.closest(".ex-opts"), body = opt.closest(".ex-qbody"), q = opt.closest(".ex-q");
      if (list.hasAttribute("data-order")) {
        if (opt.hasAttribute("data-fixed")) return; // already placed by the statement
        var pos = +opt.getAttribute("data-pos");
        if (pos) $all(".ex-opt", list).forEach(function (b) { if (+b.getAttribute("data-pos") >= pos) b.removeAttribute("data-pos"); });
        else opt.setAttribute("data-pos", orderOf(list).length + 1);
        if (checkOrder(body, list)) markDone(q);
        return;
      }
      var multi = list.getAttribute("data-multi") === "1";
      if (!multi) $all(".ex-opt", list).forEach(function (b) { if (b !== opt) b.setAttribute("aria-pressed", "false"); });
      opt.setAttribute("aria-pressed", opt.getAttribute("aria-pressed") === "true" ? "false" : "true");
      if (check(body, !body.querySelector(".ex-sol").hidden)) markDone(q);
      return;
    }
    var act = ev.target.closest("[data-act]");
    if (act) {
      var b = act.closest(".ex-qbody");
      if (act.getAttribute("data-act") === "reset") {
        var ol = b.querySelector("[data-order]");
        $all(".ex-opt", ol).forEach(function (o) { if (!o.hasAttribute("data-fixed")) o.removeAttribute("data-pos"); });
        checkOrder(b, ol);
        return;
      }
      var sol = b.querySelector(".ex-sol");
      sol.hidden = !sol.hidden;
      act.lastChild.textContent = sol.hidden ? " Ver solução" : " Esconder solução";
      check(b, !sol.hidden);
      if (!sol.hidden) { typeset(sol); markDone(act.closest(".ex-q")); }
      return;
    }
    var selfBtn = ev.target.closest("[data-self]");
    if (selfBtn) {
      var qq = selfBtn.closest(".ex-q"), val = selfBtn.getAttribute("data-self");
      store(SELF + qq.getAttribute("data-qid"), val);
      $all("[data-self]", qq).forEach(function (x) { x.setAttribute("aria-pressed", x === selfBtn ? "true" : "false"); });
      say(qq.querySelector(".ex-qbody"), val === "ok" ? "Boa!" : "Fica para rever.", val === "ok");
      markDone(qq);
      return;
    }
    var pill = ev.target.closest(".ex-pill");
    if (pill) {
      $all(".ex-pill", pill.parentNode).forEach(function (p) { p.setAttribute("aria-pressed", p === pill ? "true" : "false"); });
      applyFilters();
    }
  });

  // ---------- home: subjects by school year and area ----------
  var hf = document.querySelector("[data-home-filters]");
  if (hf) {
    var fGrade = "", fArea = "";
    var rows = $all(".ex-row[data-grade]");
    var applyHome = function () {
      var shown = 0;
      rows.forEach(function (r) {
        var ok = (!fGrade || r.getAttribute("data-grade") === fGrade) && (!fArea || r.getAttribute("data-area") === fArea);
        r.classList.toggle("ex-hidden", !ok);
        if (ok) shown++;
      });
      $all("[data-group]").forEach(function (g) {
        var n = $all(".ex-row:not(.ex-hidden)", g).length;
        g.classList.toggle("ex-hidden", !n);
        var c = g.querySelector("[data-group-count]");
        if (c) c.textContent = n + (n === 1 ? " disciplina" : " disciplinas");
      });
      // Area counts follow the chosen year.
      $all("[data-fcount]", hf).forEach(function (el) {
        var id = el.getAttribute("data-fcount");
        el.textContent = rows.filter(function (r) { return (!fGrade || r.getAttribute("data-grade") === fGrade) && (!id || r.getAttribute("data-area") === id); }).length;
      });
      var empty = document.querySelector("[data-home-empty]");
      if (empty) empty.hidden = shown > 0;
    };
    hf.addEventListener("click", function (ev) {
      var b = ev.target.closest("button[data-fgrade], button[data-farea]");
      if (!b) return;
      var isGrade = b.hasAttribute("data-fgrade");
      if (isGrade) fGrade = b.getAttribute("data-fgrade"); else fArea = b.getAttribute("data-farea");
      $all(isGrade ? "button[data-fgrade]" : "button[data-farea]", hf).forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      applyHome();
    });
  }

  // ---------- topic filter on the subject page ----------
  var tf = document.querySelector("[data-filter-topics]");
  if (tf) tf.addEventListener("input", function () {
    var words = norm(tf.value).split(/\s+/).filter(Boolean);
    $all(".ex-topic").forEach(function (a) {
      var text = norm(a.getAttribute("data-search") + " " + a.textContent);
      a.classList.toggle("ex-hidden", !words.every(function (w) { return text.indexOf(w) >= 0; }));
    });
    $all(".ex-grid-topics").forEach(function (g) {
      var any = $all(".ex-topic", g).some(function (a) { return !a.classList.contains("ex-hidden"); });
      g.classList.toggle("ex-hidden", !any);
      if (g.previousElementSibling) g.previousElementSibling.classList.toggle("ex-hidden", !any);
    });
  });

  // ---------- year / type filters ----------
  function pressed(group, attr) {
    var p = document.querySelector("[data-group='" + group + "'] .ex-pill[aria-pressed='true']");
    return p ? p.getAttribute(attr) : "";
  }
  function applyFilters() {
    var period = pressed("period", "data-period");
    var kind = pressed("kind", "data-kind");
    var range = period ? period.split("-").map(Number) : null;
    $all(".ex-q").forEach(function (q) {
      var y = +q.getAttribute("data-year");
      var ok = (!range || (y >= range[0] && y <= range[1])) && (!kind || q.getAttribute("data-kind") === kind);
      q.parentNode.classList.toggle("ex-hidden", !ok);
    });
    // A group heading with every question of its group filtered out is hidden too.
    $all(".ex-group").forEach(function (g) {
      var n = g.nextElementSibling, any = false;
      while (n && !n.classList.contains("ex-group")) { if (!n.classList.contains("ex-hidden")) { any = true; break; } n = n.nextElementSibling; }
      g.classList.toggle("ex-hidden", !any);
    });
    updateProgress();
  }
  updateProgress();

  // ---------- open the question in the URL (#pergunta-3) ----------
  function openHash() {
    var id;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch (e) { return; }
    var el = id && document.getElementById(id);
    if (el && el.tagName === "DETAILS") { el.open = true; typeset(el); el.scrollIntoView({ block: "start" }); }
  }
  window.addEventListener("hashchange", openHash);
  openHash();

  // ---------- search (engine in search.js, bundled before this file) ----------
  var index = null, loading = null;
  function loadIndex() {
    if (index) return Promise.resolve(index);
    if (!loading) loading = fetch(BASE + "assets/pesquisa.json").then(function (r) { return r.json(); }).then(function (data) {
      index = ExSearch.prepare(data);
      return index;
    });
    return loading;
  }
  var KIND = { t: "Tema", d: "Disciplina", e: "Exame" };
  function search(q, scope) { return ExSearch.search(index, q, scope); }
  function resultHtml(e) {
    return '<a href="' + esc(e.u) + '" role="option"><span>' + esc(e.t) + "<small>" + esc(e.s) + (e.n ? " · " + e.n + " exercícios" : "") + '</small></span><span class="ex-kind">' + KIND[e.k] + "</span></a>";
  }
  function noneHtml(q) { return "Sem resultados para “" + esc(q) + "”. Experimenta outra palavra ou só o nome do tema."; }
  function approxHtml(res) { return res.approximate ? "<p class='ex-muted ex-approx'>Nenhum resultado tem todas as palavras; estes têm quase todas.</p>" : ""; }
  $all(".ex-search, .v7-search").forEach(function (form) {
    var input = form.querySelector("input");
    var box = form.querySelector(".ex-results");
    var scope = form.getAttribute("data-scope") || "";
    var cur = -1;
    function render() {
      var q = input.value.trim();
      if (q.length < 2) { box.hidden = true; return; }
      loadIndex().then(function () {
        var all = search(q, scope), res = all.slice(0, 8);
        cur = -1;
        box.innerHTML = res.length ? approxHtml(all) + res.map(resultHtml).join("") : "<p>" + noneHtml(q) + "</p>";
        box.hidden = false;
      });
    }
    // Waits for a pause in typing, so a slow phone does not search on every key.
    var timer = 0;
    input.addEventListener("input", function () { clearTimeout(timer); timer = setTimeout(render, 120); });
    input.addEventListener("focus", function () { loadIndex(); if (input.value.trim().length > 1) render(); });
    input.addEventListener("keydown", function (ev) {
      var links = $all("a", box);
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        if (!links.length) return;
        cur = (cur + (ev.key === "ArrowDown" ? 1 : -1) + links.length) % links.length;
        links.forEach(function (a, i) { a.setAttribute("aria-selected", i === cur ? "true" : "false"); });
      } else if (ev.key === "Enter" && cur >= 0 && links[cur]) { ev.preventDefault(); location.href = links[cur].href; }
      else if (ev.key === "Escape") box.hidden = true;
    });
    document.addEventListener("click", function (ev) { if (!form.contains(ev.target)) box.hidden = true; });
  });

  // full results page: /pesquisa/?q=
  var page = document.querySelector("[data-search-page]");
  if (page) {
    var q = new URLSearchParams(location.search).get("q") || "";
    var input = document.querySelector(".ex-search input, .v7-search input");
    if (input) input.value = q;
    if (q) loadIndex().then(function () {
      var res = search(q, "");
      page.innerHTML = res.length ? (res.approximate ? "<li>" + approxHtml(res) + "</li>" : "") + res.slice(0, 100).map(function (e) { return "<li>" + resultHtml(e) + "</li>"; }).join("") : "<li><p class='ex-muted' style='padding:12px'>" + noneHtml(q) + "</p></li>";
    });
  }
})();
