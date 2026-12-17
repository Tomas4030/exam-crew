/* v7 layout (exames-davinci-v7, 2026-12): menu, "continuar a estudar", hero suggestions, counters, the hero
   illustration's motion, the training card and the sticky archive bars. The search itself is ex.js. */
(function () {
  "use strict";
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var all = function (s, el) { return [].slice.call((el || document).querySelectorAll(s)); };
  var motion = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  function read(k, d) { try { var v = JSON.parse(localStorage[k]); return v == null ? d : v; } catch (e) { return d; } }
  function save(k, d) { try { localStorage[k] = JSON.stringify(d); } catch (e) { /* private mode */ } }

  // header menu (small screens)
  var menu = $("#menu"), nav = $(".v7-top nav");
  if (menu && nav) {
    menu.onclick = function () { nav.classList.toggle("open"); };
    // a link closes the phone menu; the Arquivo summary only opens its list
    nav.onclick = function (e) { if (e.target.closest("a")) nav.classList.remove("open"); };
  }
  // the Arquivo list closes when you click elsewhere or press Escape
  var drop = $(".v7-top .dv-drop");
  if (drop) {
    document.addEventListener("click", function (e) { if (drop.open && !drop.contains(e.target)) drop.open = false; });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") drop.open = false; });
  }

  var main = $("main.v7-main");
  if (!main) return;

  // "Continuar a estudar": the last topic, exam or subject opened from an archive list
  var resume = $("#resume"), last = read("dv7-last", null);
  function show(href, name) { if (!resume) return; resume.hidden = false; resume.href = href; resume.textContent = "Continuar a estudar · " + name + " →"; }
  if (last && last[0] !== location.href.split("#")[0]) show(last[0], last[1]);
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest(".v7-main .record");
    if (!a) return;
    var name = a.dataset.search || (a.querySelector("span") || a).textContent;
    save("dv7-last", [a.href, name]);
  });

  // hero search: shorter placeholder on phones, suggestion buttons fill the box
  var input = $(".hero .v7-search input");
  if (input) {
    var full = input.placeholder, page = +main.dataset.page;
    var fit = function () {
      input.placeholder = innerWidth < 600 ? (page ? (full.indexOf("fase") >= 0 && full.indexOf("tema") < 0 ? "Ano ou fase" : "Tema ou ano") : "Tema ou disciplina") : full;
    };
    fit();
    addEventListener("resize", fit);
    // an empty search goes to the archive of the page, as in the prototype
    input.form.addEventListener("submit", function (e) { if (!input.value.trim()) { e.preventDefault(); location.hash = "arquivo"; } });
    all(".suggest button").forEach(function (b) {
      b.type = "button";
      b.onclick = function () { input.value = b.textContent; input.focus(); input.dispatchEvent(new Event("input")); };
    });
  }

  // counters run up once when the stats band comes into view
  var stats = $(".stats");
  if (stats && motion && "IntersectionObserver" in window) {
    var observer = new IntersectionObserver(function (entries) {
      if (!entries.some(function (en) { return en.intersectionRatio >= 0.38; })) return;
      observer.disconnect();
      var counters = all(".stats b").filter(function (b) { return /^\d[ \d]*$/.test(b.textContent) && b.nextSibling && b.nextSibling.textContent.trim(); })
        .map(function (b) { return [b, Number(b.textContent.replace(/\s/g, "")), b.textContent]; });
      var start = performance.now();
      function frame(now) {
        var t = Math.max(0, Math.min(1, (now - start) / 1550));
        counters.forEach(function (c) { c[0].textContent = t === 1 ? c[2] : String(Math.round(c[1] * (1 - Math.pow(1 - t, 2)))).replace(/\B(?=(\d{3})+(?!\d))/g, c[1] >= 10000 ? " " : ""); });
        if (t < 1) requestAnimationFrame(frame); else stats.dataset.count = "done";
      }
      stats.dataset.count = "running";
      requestAnimationFrame(frame);
    }, { threshold: [0.38] });
    observer.observe(stats);
  }

  // the illustration follows the scroll and the mouse
  var scene = $(".scene"), hero = $(".hero");
  if (motion && scene && hero) {
    var move = function () {
      var p = Math.max(0, Math.min(1, -hero.getBoundingClientRect().top / hero.offsetHeight));
      scene.style.setProperty("--shift", p * 85 + "px");
      scene.style.setProperty("--turn", p * 19 + "deg");
    };
    move();
    addEventListener("scroll", move, { passive: true });
    scene.onpointermove = function (e) {
      if (e.pointerType !== "mouse") return;
      var r = scene.getBoundingClientRect();
      scene.style.setProperty("--tilt", ((e.clientX - r.left) / r.width - 0.5) * 8 + "deg");
    };
    scene.onpointerleave = function () { scene.style.setProperty("--tilt", "0deg"); };
  }

  // training card: three options, the first one in the data is right
  if (scene && scene.classList.contains("trainer")) {
    var questions = JSON.parse(scene.dataset.set), id = Number(scene.dataset.course), key = "dv7-q-" + id;
    var qIndex = (read(key, -1) + 1) % questions.length, correct = 0, attempted = 0, answered = false;
    var feedback = $(".response", scene), label = $(".prompt strong", scene), opts = $(".choices", scene), origin = $(".origin", scene);
    var letters = ["A", "B", "C"];
    var render = function () {
      var q = questions[qIndex], sentence = q[0], task = q[1], answers = q[2], why = q[3], source = q[4];
      save(key, qIndex);
      origin.textContent = "Treino · " + (qIndex + 1) + " de " + questions.length;
      if (source) {
        var ref = document.createElement("a");
        ref.href = source[1];
        ref.textContent = "Exame " + source[0] + " · Adaptação ↗";
        origin.replaceChildren(ref);
      }
      $(".tally", scene).textContent = attempted ? "Acertos · " + correct + " / " + attempted : "Escolhe uma opção";
      label.textContent = sentence;
      $(".prompt div", scene).textContent = task;
      feedback.textContent = "";
      $(".again", scene).disabled = true;
      opts.replaceChildren();
      var choices = answers.split("/");
      opts.classList.toggle("long", choices.some(function (x) { return x.length > 16; }));
      var order = [0, 1, 2];
      for (var j = 2; j > 0; j--) { var k = Math.floor(Math.random() * (j + 1)); var t = order[k]; order[k] = order[j]; order[j] = t; }
      var ink = $(".visual .motion", scene);
      if (motion && ink) ink.animate([{ opacity: 0.15, translate: "0 8px" }, { opacity: 1, translate: "0 0" }], { duration: 350 });
      scene.dataset.result = "";
      scene.dataset.step = qIndex % 3;
      if (id === 50 && ink) {
        var line = ink.querySelector('path[stroke="#e40c70"]');
        if (line) line.setAttribute("d", ["M-96 -48Q0 48 96 -48", "M-96 48Q0 -48 96 48", "M-96 -48L-96 32H-45V-10H0V-40H45V-25H96"][qIndex] || line.getAttribute("d"));
      }
      order.forEach(function (v, pos) {
        var b = document.createElement("button"), badge = document.createElement("b");
        b.type = "button";
        badge.textContent = letters[pos];
        b.append(badge, choices[v]);
        b.onclick = function () {
          if (scene.dataset.result) return;
          if (!answered) { attempted++; correct += Number(v === 0); answered = true; }
          scene.dataset.result = v === 0 ? "ok" : "wrong";
          var right = opts.children[order.indexOf(0)];
          for (var i = 0; i < opts.children.length; i++) opts.children[i].disabled = true;
          right.classList.add("right");
          right.firstChild.textContent = "✓";
          if (v) { b.classList.add("wrong"); badge.textContent = "×"; }
          var filled = sentence.replace("…", choices[0]);
          if (filled !== sentence) label.textContent = filled;
          feedback.textContent = (v === 0 ? "Certo! " : "Resposta correta: " + choices[0] + ". ") + why;
          $(".tally", scene).textContent = "Acertos · " + correct + " / " + attempted;
          $(".again", scene).disabled = false;
          if (motion && ink) ink.animate(v ? [{ translate: "-5px" }, { translate: "5px" }, { translate: "0" }] : [{ scale: 1 }, { scale: 1.08 }, { scale: 1 }], { duration: 380 });
        };
        opts.append(b);
      });
    };
    $(".next", scene).onclick = function () { qIndex = (qIndex + 1) % questions.length; answered = false; render(); opts.firstChild.focus({ preventScroll: true }); };
    $(".again", scene).onclick = function () { render(); opts.firstChild.focus({ preventScroll: true }); };
    render();
  }

  // subject page topics (#temas): ranking by period and order, "Ver todos", filter, year shortcuts, domain jump
  var temas = $("#temas.dv8");
  if (temas) {
    var smooth = motion ? "smooth" : "instant";
    var lists = all(".ex-rank-list", temas), more = $("[data-more]", temas), eyebrow = $("[data-eyebrow]", temas), sort = $("[data-rank-sort]", temas);
    var open = false;
    var current = function () { return lists.filter(function (l) { return !l.hidden; })[0]; };
    var collapse = function () {
      var list = current();
      if (!list || !more) return;
      var items = all("li", list);
      items.forEach(function (li, i) { li.hidden = !open && i >= 4; });
      more.hidden = items.length <= 4;
      more.setAttribute("aria-expanded", String(open));
      more.textContent = open ? "Mostrar menos ↑" : "Ver todos os temas (" + items.length + ") ↓";
    };
    var order = function () {
      var key = sort ? sort.value : "exams";
      lists.forEach(function (list) {
        var items = all("li", list);
        items.sort(function (a, b) {
          var k = function (li, f) { return +li.getAttribute("data-" + f); };
          return (k(b, key) - k(a, key)) || (k(b, "exams") - k(a, "exams")) || (k(b, "questions") - k(a, "questions"));
        });
        items.forEach(function (li, i) { list.appendChild(li); var pl = $(".dv-place", li); if (pl) pl.textContent = (i < 9 ? "0" : "") + (i + 1); });
      });
      collapse();
    };
    if (sort) sort.addEventListener("change", order);
    all(".dv-windows button", temas).forEach(function (b) {
      b.addEventListener("click", function () {
        all(".dv-windows button", temas).forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
        lists.forEach(function (l) { l.hidden = l.getAttribute("data-w") !== b.getAttribute("data-w"); });
        if (eyebrow && current()) eyebrow.textContent = current().getAttribute("data-eyebrow");
        collapse();
      });
    });
    if (more) more.addEventListener("click", function () {
      open = !open;
      collapse();
      if (!open) more.scrollIntoView({ block: "nearest" });
    });
    collapse();

    var navT = $(".dv-navgrade", temas), out = $(".dv-navgrade output", temas), empty = $(".dv-empty", temas);
    var blocks = all(".ex-grade-block", temas);
    var go = function (el) { el.scrollIntoView({ block: "start", behavior: smooth }); };
    all(".dv-navgrade a", temas).forEach(function (a) {
      a.addEventListener("click", function (e) {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        var el = document.getElementById(a.hash.slice(1));
        if (!el) return;
        e.preventDefault(); go(el); history.replaceState(null, "", a.hash);
      });
    });
    var jump = $("[data-domain-jump]", temas);
    if (jump) jump.addEventListener("change", function () {
      var el = jump.value && document.getElementById(jump.value);
      if (el) go(el);
      jump.value = "";
    });
    var activeT = function () {
      var shown = blocks.filter(function (b) { return !b.hidden; });
      var cur = shown.filter(function (b) { return b.getBoundingClientRect().top <= (navT ? navT.offsetHeight : 0) + 12; }).pop() || shown[0];
      blocks.forEach(function (b) {
        b.classList.toggle("dv-active", b === cur);
        var link = navT && $('a[href="#' + b.id + '"]', navT);
        if (link) { if (b === cur) link.setAttribute("aria-current", "location"); else link.removeAttribute("aria-current"); }
      });
    };
    var fold = function (x) { return String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(); };
    var filterT = $("[data-filter-topics]", temas);
    var runFilter = function () {
      var words = fold(filterT ? filterT.value : "").split(/\s+/).filter(Boolean), total = 0;
      blocks.forEach(function (b) {
        var start = total;
        all(".dv-group", b).forEach(function (g) {
          var before = total;
          all(".ex-topic", g).forEach(function (a) {
            var text = fold(a.getAttribute("data-search") + " " + ($("strong", a) || a).textContent);
            a.hidden = !words.every(function (w) { return text.indexOf(w) >= 0; });
            if (!a.hidden) total++;
          });
          g.hidden = before === total;
        });
        b.hidden = start === total;
        var link = navT && $('a[href="#' + b.id + '"]', navT);
        if (link) link.hidden = b.hidden;
      });
      if (out) out.textContent = total + (total === 1 ? " tema" : " temas");
      if (empty) empty.hidden = total > 0;
      activeT();
    };
    if (filterT) filterT.addEventListener("input", runFilter);
    addEventListener("scroll", activeT, { passive: true });
    addEventListener("resize", activeT);
    activeT();
  }

  // archive: the bar marks the group in view; "Detalhes" shows the second line of each record
  var archive = $("#arquivo");
  if (archive) {
    var panels = all(".collection", archive);
    if (!panels.length) panels.push(archive);
    panels.forEach(function (panel) {
      var groups = all(".year", panel), links = all(".years a:not(.switch)", panel), bar = $(".yearbar", panel), details = $(".yearbar button", panel);
      if (!groups.length || !bar || !details) return;
      var standalone = panel.classList.contains("single"), current = 0, waiting = false;
      details.title = "Mostrar detalhes";
      var track = function () {
        waiting = false;
        if (standalone) return;
        var next = 0;
        groups.forEach(function (g, i) { if (g.getBoundingClientRect().top <= bar.offsetHeight + 30) next = i; });
        if (current === next && groups[next].classList.contains("current")) return;
        current = next;
        groups.forEach(function (g, i) {
          g.classList.toggle("current", i === current);
          if (!links[i]) return;
          if (i === current) links[i].setAttribute("aria-current", "location"); else links[i].removeAttribute("aria-current");
        });
        var link = links[current];
        if (!link) return;
        var strip = link.parentElement, offset = link.getBoundingClientRect().left - strip.getBoundingClientRect().left;
        if (offset < 0 || offset + link.offsetWidth > strip.clientWidth) strip.scrollLeft += offset - strip.clientWidth / 2 + link.offsetWidth / 2;
      };
      var update = function () { if (!waiting) { waiting = true; requestAnimationFrame(track); } };
      details.onclick = function () {
        var anchor = all("a.record", groups[current]).filter(function (a) { return a.getBoundingClientRect().top > bar.offsetHeight; })[0] || groups[current];
        var y = anchor.getBoundingClientRect().top;
        var expanded = panel.classList.toggle("details");
        details.setAttribute("aria-pressed", String(expanded));
        details.title = (expanded ? "Ocultar" : "Mostrar") + " detalhes";
        window.scrollBy({ top: anchor.getBoundingClientRect().top - y, behavior: "instant" });
      };
      addEventListener("scroll", update, { passive: true });
      addEventListener("resize", update);
      addEventListener("load", update);
      track();
    });
  }
})();
