/* Bom Aluno · treino e conta. JavaScript simples (ES2017), sem dependências nem bundler.
   Corre em /exercicios/treino/ (data-app="treino") e /exercicios/conta/ (data-app="conta").
   Organização: 1 utilitários e API · 2 navegação · 3 início do treino · 4 treino em curso (gravação, editor, entrega)
   · 5 resultado, revisão e histórico · 6 conta. Nenhuma correção chega ao navegador antes da entrega. */
(function () {
  "use strict";
  var root = document.getElementById("ba-app");
  if (!root) return;
  var APP = root.getAttribute("data-app") || "treino";
  var BASE = root.getAttribute("data-base") || "/exercicios/";
  var API = root.getAttribute("data-api") || (BASE + "treino/api.php");
  var MAXTXT = 20000;
  var PFX = "ba1:";
  var S = { names: {}, skew: 0, subjects: null, opts: {}, signup: null, signups: {}, from: "" };

  /* ================= 1. utilitários ================= */
  var mem = {};
  /** localStorage com salvaguarda (modo privado, quota). store(k) lê, store(k, v) grava, store(k, null) apaga. */
  function store(k, v) {
    var key = PFX + k;
    try {
      if (v === undefined) return localStorage.getItem(key);
      if (v === null) localStorage.removeItem(key); else localStorage.setItem(key, v);
      return null;
    } catch (e) {
      if (v === undefined) return mem[key] === undefined ? null : mem[key];
      if (v === null) delete mem[key]; else mem[key] = v;
      return null;
    }
  }
  function jget(k) { try { return JSON.parse(store(k)); } catch (e) { return null; } }
  function jset(k, v) { store(k, JSON.stringify(v)); }
  function noop() {}

  /* ---------- texto guardado no navegador: por dono e com prazo (C13-C) ----------
     Chaves: ba1:<dono>:att:<id>, ba1:<dono>:active, ba1:<dono>:log. Dono = «u<id da conta>» com sessão iniciada, senão
     «v<12 primeiros caracteres do visitante>». Cada registo de tentativa tem savedAt/expiresAt: 90 dias depois da última
     alteração (o registo local apaga-se à entrega; um rascunho não entregue nunca passa dos 90 dias). */
  var LOCAL_TTL = 90 * 86400;
  var OWNER = "x", VOWNER = "x";
  function nowLocal() { return Math.floor(Date.now() / 1000); }
  function visitorOwner() { return "v" + String(token || "").slice(0, 12); }
  function setOwner(me) {
    VOWNER = visitorOwner();
    OWNER = me && me.user && me.user.id ? "u" + String(me.user.id) : VOWNER;
  }
  function OK(name, owner) { return (owner || OWNER) + ":" + name; }
  function isExpired(rec) { return !!rec && typeof rec.expiresAt === "number" && rec.expiresAt <= nowLocal(); }
  /** Registo local de uma tentativa; se expirou (ou não tem prazo válido) apaga-o e devolve null. */
  function readAtt(id) {
    var r = jget(OK("att:" + id));
    if (!r || typeof r !== "object") return null;
    if (isExpired(r)) { store(OK("att:" + id), null); return null; }
    return r;
  }
  function getActive() {
    var a = jget(OK("active"));
    if (!a || !a.id) return null;
    if (!readAtt(a.id)) { store(OK("active"), null); return null; }
    return a;
  }
  function eachLocalKey(fn) {
    var keys = [];
    try { for (var i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i)); } catch (e) { /* sem acesso */ }
    Object.keys(mem).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
    keys.forEach(function (k) { if (k && k.indexOf(PFX) === 0) fn(k.slice(PFX.length)); });
  }
  /* Registos antigos (antes de existir prazo local): nunca recebem 90 dias novos.
     1) data própria do registo (savedAt/expiresAt ou equivalente), se existir; 2) senão ficam «dateUnknown» com um prazo curto
     (LEGACY_GRACE) e, na primeira abertura da tentativa, o prazo passa a ser no máximo a última atividade no servidor + 90 dias;
     3) um registo já migrado nunca volta a ser migrado nem prolongado (abrir, consultar ou sincronizar não mexem no prazo). */
  var LEGACY_GRACE = 7 * 86400;
  function ownDate(o) {
    var v = ["savedAt", "updatedAt", "changedAt", "ts"].map(function (k) { return Number(o[k]); }).filter(function (n) { return n > 0 && isFinite(n); })[0];
    if (!v) return 0;
    return v > 1e11 ? Math.floor(v / 1000) : Math.floor(v);
  }
  function stampLegacy(o) {
    if (typeof o.expiresAt === "number") { if (typeof o.savedAt !== "number") o.savedAt = o.expiresAt - LOCAL_TTL; return o; }
    var own = ownDate(o);
    if (own) { o.savedAt = own; o.expiresAt = own + LOCAL_TTL; return o; }
    delete o.savedAt; o.dateUnknown = true; o.expiresAt = nowLocal() + LEGACY_GRACE;
    return o;
  }
  /** Chaves antigas (ba1:att:…, ba1:active, ba1:log) passam para o dono-visitante deste dispositivo, uma só vez por tentativa. */
  function migrateLegacy() {
    var done = jget("migrated");
    if (!Array.isArray(done)) done = [];
    var changed = false;
    eachLocalKey(function (k) {
      if (!/^(att:|active$|log$)/.test(k)) return;
      var v = store(k), m = /^att:(.+)$/.exec(k), id = m ? m[1] : null;
      if (v !== null && store(OK(k, VOWNER)) === null && !(id && done.indexOf(id) >= 0)) {
        if (id) {
          try { var o = JSON.parse(v); if (o && typeof o === "object") { v = JSON.stringify(stampLegacy(o)); done.push(id); changed = true; } } catch (e) { /* mantém */ }
        }
        store(OK(k, VOWNER), v);
      }
      store(k, null);
    });
    if (changed) jset("migrated", done.slice(-200));
  }
  /** Apaga os registos locais expirados (de qualquer dono) e os que não se leem. Corre no arranque. */
  function sweepExpired() {
    eachLocalKey(function (k) {
      var m = /^[uvx][^:]*:att:/.exec(k);
      if (!m) return;
      var r = null;
      try { r = JSON.parse(store(k)); } catch (e) { r = null; }
      if (!r || typeof r !== "object" || isExpired(r)) store(k, null);
    });
  }
  /** Apaga TODO o texto local de um dono (terminar sessão da conta). */
  function wipeOwner(owner) {
    eachLocalKey(function (k) { if (k.indexOf(owner + ":") === 0) store(k, null); });
  }

  function add(e, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(e, x); }); return; }
    e.appendChild(c.nodeType ? c : document.createTextNode(String(c)));
  }
  /** h("div", {class:"x", onclick:fn}, filhos…). Texto sempre como nó de texto (sem HTML por acidente). */
  function h(tag, attrs) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === "class") e.className = v;
      else if (k === "html") e.innerHTML = v;
      else if (k.slice(0, 2) === "on") e.addEventListener(k.slice(2), v);
      else if (k === "value" || k === "checked" || k === "disabled" || k === "selected" || k === "readOnly") e[k] = v;
      else e.setAttribute(k, v === true ? "" : v);
    });
    for (var i = 2; i < arguments.length; i++) add(e, arguments[i]);
    return e;
  }
  function clear(e) { while (e.firstChild) e.removeChild(e.firstChild); return e; }
  function $(sel, el) { return (el || root).querySelector(sel); }
  function $$(sel, el) { return Array.prototype.slice.call((el || root).querySelectorAll(sel)); }
  function pl(n, one, many) { return n === 1 ? one : many; }
  function randKey() {
    var a = new Uint8Array(16), s = "";
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(a); else for (var i = 0; i < 16; i++) a[i] = Math.floor(Math.random() * 256);
    for (var j = 0; j < 16; j++) s += (a[j] < 16 ? "0" : "") + a[j].toString(16);
    return s;
  }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function fmtDur(sec) {
    sec = Math.max(0, Math.floor(sec));
    var hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = sec % 60;
    return (hh ? hh + ":" + pad2(mm) : mm) + ":" + pad2(ss);
  }
  function fmtDate(ts, withTime) {
    try {
      return new Date(ts * 1000).toLocaleString("pt-PT", withTime ? { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "long", year: "numeric" });
    } catch (e) { return new Date(ts * 1000).toISOString().slice(0, 10); }
  }
  /** Data curta DD-MM-AAAA (usada nos avisos de retificação). */
  function fmtDMY(ts) {
    var d = new Date(ts * 1000);
    return pad2(d.getDate()) + "-" + pad2(d.getMonth() + 1) + "-" + d.getFullYear();
  }
  function nowSrv() { return Date.now() / 1000 + S.skew; }
  function prettySubject(id) { var s = String(id || "").replace(/^\d+-/, "").replace(/-/g, " "); return s.charAt(0).toUpperCase() + s.slice(1); }
  function gradeOf(id) { var m = /^(\d+)-/.exec(id || ""); return m ? m[1] : ""; }
  function subjectName(id) { return S.names[id] || prettySubject(id); }
  /** Ferramentas de escrita por disciplina (a mesma barra para todas as perguntas da disciplina). */
  function toolKind(id) { id = String(id || ""); if (/matematica/.test(id)) return "math"; if (/fisica|quimica/.test(id)) return "fq"; return "words"; }
  function num(x) { var f = Number(x); return Math.round(f * 100) / 100; }
  function ptsText(p) { var n = num(p); return String(n).replace(".", ",") + (n === 1 ? " ponto" : " pontos"); }

  var liveEl = h("div", { class: "ba-live", "aria-live": "polite", "aria-atomic": "true" });
  function say(msg) { liveEl.textContent = ""; setTimeout(function () { liveEl.textContent = msg; }, 30); }

  /** MathJax (já carregado pelo site): composição de uma zona, com repetição enquanto ainda não existe. */
  function typeset(el, tries) {
    if (!el) return;
    if (window.MathJax && window.MathJax.typesetPromise) {
      try { window.MathJax.typesetPromise([el]).catch(noop); } catch (e) { /* sem MathJax */ }
    } else if ((tries || 0) < 40) setTimeout(function () { typeset(el, (tries || 0) + 1); }, 300);
  }
  function mathReady() { return !!(window.MathJax && window.MathJax.typesetPromise); }

  /* ---------- API ---------- */
  function ApiError(o) {
    this.status = o.status || 0; this.code = o.code || ""; this.message = o.message || "Ocorreu um erro."; this.data = o.data || null; this.network = !!o.network;
  }
  ApiError.prototype = Object.create(Error.prototype);
  function isUnavailable(e) { return !!e && (e.code === "acao_inexistente" || e.code === "acao_desconhecida"); }
  var token = store("visitor");
  var visitorP = null;
  function rawApi(action, o, noToken) {
    o = o || {};
    var post = o.body !== undefined;
    var url = API + (API.indexOf("?") < 0 ? "?" : "&") + "a=" + encodeURIComponent(action);
    if (o.query) Object.keys(o.query).forEach(function (k) {
      if (o.query[k] !== undefined && o.query[k] !== null) url += "&" + encodeURIComponent(k) + "=" + encodeURIComponent(o.query[k]);
    });
    var headers = { "X-Requested-With": "bomaluno" };
    if (post) headers["Content-Type"] = "application/json";
    if (token && !noToken) headers["X-BA-Visitor"] = token;
    var init = { method: post ? "POST" : "GET", headers: headers, credentials: "same-origin", cache: "no-store" };
    if (post) init.body = JSON.stringify(o.body);
    if (o.keepalive) init.keepalive = true;
    return fetch(url, init).then(function (r) {
      var d = r.headers.get("Date");
      if (d) { var t = Date.parse(d); if (t) S.skew = Math.round(t / 1000 - Date.now() / 1000); }
      return r.text().then(function (t) {
        var j = null;
        try { j = JSON.parse(t); } catch (e) { j = null; }
        if (!j || typeof j !== "object") throw new ApiError({ status: r.status, code: r.status === 404 ? "acao_inexistente" : "resposta_invalida", message: "Resposta inesperada do servidor." });
        if (!r.ok || j.ok === false) throw new ApiError({ status: r.status, code: j.error, message: j.message, data: j });
        return j;
      });
    }, function () { throw new ApiError({ network: true, message: "Sem ligação. Verifica a internet e tenta de novo." }); });
  }
  function ensureVisitor() {
    if (token) return Promise.resolve(token);
    if (!visitorP) visitorP = rawApi("visitor", { body: {} }, true).then(function (r) {
      token = r.visitor; store("visitor", token); visitorP = null; return token;
    }, function (e) { visitorP = null; throw e; });
    return visitorP;
  }
  /** Chamada à API com identificação de visitante. Perda do visitante (401): pede outro e repete uma vez. */
  function api(action, o) {
    return ensureVisitor().then(function () { return rawApi(action, o); }).catch(function (e) {
      if (e && e.status === 401 && /^visitante_/.test(e.code) && !(o && o._retried)) {
        token = null; store("visitor", null); S.visitorLost = true;
        var o2 = Object.assign({}, o || {}, { _retried: true });
        return ensureVisitor().then(function () { return rawApi(action, o2); });
      }
      throw e;
    });
  }
  /** Medição: só o nome do evento e a disciplina; o servidor decide se guarda. Nunca bloqueia nem mostra erros. */
  /* Contadores agregados (o servidor só conta com metrics_enabled). Com Global Privacy Control ou «Do Not Track» ligados no
     navegador, nada é enviado. */
  function noTrack() { try { return navigator.globalPrivacyControl === true || navigator.doNotTrack === "1" || window.doNotTrack === "1"; } catch (e) { return false; } }
  function track(name, sid) { if (noTrack()) return; try { api("event", { body: sid ? { name: name, subject: sid } : { name: name } }).catch(noop); } catch (e) { /* ignorar */ } }

  /* ---------- vista e foco ---------- */
  var viewEl = h("div", { class: "ba-view" });
  var overlayEl = h("div", { class: "ba-overlays" });
  var cleanups = [];
  root.classList.add("ba-root");
  root.appendChild(liveEl);
  root.appendChild(viewEl);
  root.appendChild(overlayEl);
  // O ex.js do site trata cliques em .ex-opt, .ex-pill, [data-act]…; aqui são da aplicação: não deixar subir.
  root.addEventListener("click", function (ev) { ev.stopPropagation(); });

  function onLeave(fn) { cleanups.push(fn); }
  function setView(node, o) {
    cleanups.splice(0).forEach(function (f) { try { f(); } catch (e) { /* ignorar */ } });
    clear(viewEl);
    viewEl.appendChild(node);
    if (!o || o.focus !== false) {
      var hd = $("h2, h1", node) || node;
      hd.setAttribute("tabindex", "-1");
      try { hd.focus({ preventScroll: true }); } catch (e) { hd.focus(); }
    }
    if (!o || !o.keepScroll) { var top = root.getBoundingClientRect().top + window.pageYOffset - 12; if (window.pageYOffset > top) window.scrollTo(0, Math.max(0, top)); }
  }
  function loading(msg) { return h("p", { class: "ba-loading", role: "status" }, msg || "A carregar…"); }
  function backLink(label, href) { return h("a", { class: "ex-btn-light", href: href }, label); }
  function errorView(err, retry, extra) {
    var box = h("section", { class: "ba-panel", role: "alert" },
      h("h2", null, "Não foi possível continuar"),
      h("p", null, err && err.message ? err.message : "Ocorreu um erro. Tenta de novo."),
      h("div", { class: "ba-row" },
        retry ? h("button", { type: "button", class: "ex-btn", onclick: retry }, "Tentar de novo") : null,
        extra || null,
        h("a", { class: "ex-btn-light", href: "#" }, "Voltar ao início")));
    setView(box);
  }
  function notAvailable(what) {
    setView(h("section", { class: "ba-panel" },
      h("h2", null, what || "Ainda não disponível"),
      h("p", null, "Esta parte do treino ainda não está disponível. Os exercícios continuam abertos nas páginas de cada disciplina."),
      h("a", { class: "ex-btn-light", href: BASE }, "Ir para os exercícios")));
  }
  function setBusy(btn, on, label) {
    if (!btn) return;
    if (on) { btn._lab = btn.textContent; btn.disabled = true; btn.setAttribute("aria-busy", "true"); if (label) btn.textContent = label; }
    else { btn.disabled = false; btn.removeAttribute("aria-busy"); if (btn._lab) btn.textContent = btn._lab; }
  }

  /* ================= 2. navegação (#d=…&t=…&p=…&a=…&x=…) ================= */
  function parseHash() {
    var o = {};
    String(location.hash || "").replace(/^#/, "").split("&").forEach(function (kv) {
      if (!kv) return;
      var i = kv.indexOf("="), k = i < 0 ? kv : kv.slice(0, i), v = i < 0 ? "" : kv.slice(i + 1);
      try { o[decodeURIComponent(k)] = decodeURIComponent(v); } catch (e) { o[k] = v; }
    });
    return o;
  }
  function hashOf(p) {
    var parts = [];
    ["d", "t", "p", "a", "x", "s", "y", "verificar", "recuperar"].forEach(function (k) { if (p[k]) parts.push(k + "=" + encodeURIComponent(p[k])); });
    return parts.length ? "#" + parts.join("&") : "";
  }
  /** Muda o fragmento sem acrescentar histórico nem disparar rota (usado dentro de uma vista). */
  function replaceHash(p) {
    try { history.replaceState(null, "", location.pathname + location.search + hashOf(p)); } catch (e) { /* ignorar */ }
  }
  function go(p) { var nh = hashOf(p); if (nh === (location.hash || "")) route(); else location.hash = nh || "#"; }
  window.addEventListener("hashchange", function () { route(); });

  var routeTok = 0;
  function route() {
    var tok = ++routeTok;
    var p = parseHash();
    if (APP === "conta") { viewConta(p, tok); return; }
    stopSession();
    if (!p.a) S.from = "";
    if (p.x === "hist") { viewHistory(p, tok); return; }
    if (p.x === "prog" && p.d) { viewProgress(p, tok); return; }
    if (p.a) { openAttempt(p, tok); return; }
    if (p.d) { viewStart(p, tok); return; }
    viewHome(tok);
  }

  /** Ligação para a conta, com o separador; nada se o servidor disser que não é de mostrar (contas desligadas e sem sessão aberta). */
  function contaLink(label) { return S.accounts === false ? null : [" · ", h("a", { href: BASE + "conta/" }, label)]; }
  function setAccounts(r) { if (r && typeof r.accounts === "boolean") S.accounts = r.accounts; }

  /* ================= 3. início do treino ================= */
  function loadSubjects() {
    if (S.subjects) return Promise.resolve(S.subjects);
    return api("options").then(function (r) {
      setAccounts(r);
      S.subjects = Array.isArray(r.subjects) ? r.subjects : [];
      S.subjects.forEach(function (s) { if (s && s.id && s.name) S.names[s.id] = s.name; });
      return S.subjects;
    }).catch(function (e) { if (e && e.network) throw e; S.subjects = []; return S.subjects; });
  }
  /** Opções da disciplina; com «year» devolve também o programa desse ano (a omissão é o ano do exame). */
  function loadOptions(sid, year) {
    var ck = year ? sid + "|" + year : sid;
    if (S.opts[ck]) return Promise.resolve(S.opts[ck]);
    return api("options", { query: { subject: sid, year: year || null } }).then(function (r) {
      S.opts[ck] = r;
      setAccounts(r);
      if (r.subject && typeof r.subject === "object" && r.subject.name) S.names[sid] = r.subject.name;
      return r;
    });
  }
  function continueCard(act) {
    return h("div", { class: "ba-continue" },
      h("div", null, h("strong", null, "Tens um treino por terminar"), h("div", { class: "ex-muted" }, subjectName(act.subject))),
      h("button", { type: "button", class: "ex-btn", onclick: function () { go({ d: act.subject, a: act.id }); } }, "Continuar"));
  }

  function viewHome(tok) {
    setView(loading());
    loadSubjects().then(function (list) {
      if (tok !== routeTok) return;
      var act = getActive();
      var box = h("section", { class: "ba-panel" },
        h("h2", null, "Treino de exames nacionais"),
        h("p", { class: "ex-muted" }, "Escolhe a disciplina, carrega em «Começar» e treina com perguntas de exames anteriores. Corriges no fim, depois de entregar. Não precisas de conta."));
      if (act && act.id) box.appendChild(continueCard(act));
      if (list.length) {
        var byGrade = {};
        list.forEach(function (s) { (byGrade[s.grade || gradeOf(s.id) || "?"] = byGrade[s.grade || gradeOf(s.id) || "?"] || []).push(s); });
        Object.keys(byGrade).sort(function (a, b) { return Number(b) - Number(a); }).forEach(function (g) {
          box.appendChild(h("h3", { class: "ba-h3" }, g + ".º ano"));
          box.appendChild(h("ul", { class: "ba-subjects" }, byGrade[g].map(function (s) {
            return h("li", null, h("a", { class: "ex-btn-light", href: "#d=" + encodeURIComponent(s.id) }, s.name || prettySubject(s.id)));
          })));
        });
      } else {
        box.appendChild(h("p", { class: "ex-note" }, "Escolhe a disciplina numa página de exercícios e carrega em «Treinar»."));
        box.appendChild(h("a", { class: "ex-btn-light", href: BASE }, "Ver as disciplinas"));
      }
      box.appendChild(h("p", { class: "ba-links" }, h("a", { href: "#x=hist" }, "O meu histórico neste dispositivo"), contaLink("Conta (opcional)")));
      setView(box);
    }).catch(function (e) { if (tok === routeTok) errorView(e, function () { viewHome(tok); }); });
  }

  /** Programa validado do ano do exame (options.program.current) ou null. */
  function currentProgram(O) { var pr = O && O.program; return pr && pr.current && pr.current.year ? pr.current : null; }
  function programYears(O) {
    var pr = O && O.program, ys = [];
    if (pr && pr.current && pr.current.year) ys.push({ year: pr.current.year, archive: false, prog: pr.current });
    if (pr && Array.isArray(pr.archive)) pr.archive.forEach(function (a) { if (a && a.year) ys.push({ year: a.year, archive: true, prog: a }); });
    return ys;
  }
  var LEVELS = [["facil", "Fácil"], ["intermedia", "Intermédia"], ["dificil", "Difícil"], ["muito_dificil", "Muito difícil"]];
  function levelName(l) { var n = l; LEVELS.forEach(function (x) { if (x[0] === l) n = x[1]; }); return n; }
  function progLabel(p) { return "Programa de " + p.year + (p.archive ? " (arquivo)" : ""); }
  function modeFor(req) {
    if (req.source === "dificeis") return "treino";
    if (req.source === "prova") return "prova";
    if (req.source === "erros" || req.source === "revisoes") return "erros";
    if (req.source === "novas") return "novas";
    if (req.source === "guardadas") return "guardadas";
    return req.topics && req.topics.length ? "tema" : "treino";
  }
  function paperFor(O, slug, sid) {
    var list = (O && O.papers) || [], f = null;
    list.forEach(function (x) {
      if (f) return;
      if (x.file === slug || x.file === sid + "-" + slug || String(x.file).slice(-(slug.length + 1)) === "-" + slug) f = x;
    });
    return f;
  }
  function topicCount(t, fmt) {
    var c = (t && t.counts) || {};
    var v = fmt === "escolha" ? c.escolha : fmt === "escrita" ? c.escrita : c.usable;
    return typeof v === "number" ? v : (typeof c.usable === "number" ? c.usable : 0);
  }

  function viewStart(p, tok) {
    var sid = p.d;
    setView(loading("A preparar o treino…"));
    Promise.all([
      loadOptions(sid),
      api("recommend", { query: { subject: sid } }).catch(function (e) { if (e && e.network) throw e; return null; })
    ]).then(function (rs) {
      if (tok !== routeTok) return;
      var mv = rs[0] && rs[0].moved; // ligação antiga: a disciplina, ou esta prova, faz agora parte de outra
      var mp = mv && p.p && mv.papers && mv.papers[p.p];
      if (mp) { p.d = mp.to; p.p = mp.file; replaceHash(p); if (p.d !== mv.to) return viewStart(p, tok); sid = p.d; }
      else if (mv && mv.to && mv.to !== sid) { sid = mv.to; p.d = sid; replaceHash(p); }
      buildStart(sid, p, rs[0], rs[1]);
    }).catch(function (e) {
      if (tok !== routeTok) return;
      if (isUnavailable(e)) return notAvailable("O treino ainda não está disponível");
      errorView(e, function () { viewStart(p, tok); });
    });
  }

  function radio(name, value, label, checked, disabled, onchange, hint) {
    var inp = h("input", { type: "radio", name: name, value: value, checked: !!checked, disabled: !!disabled, onchange: onchange });
    return h("label", { class: "ba-check" + (disabled ? " is-off" : "") }, inp, h("span", null, label, hint ? h("small", { class: "ex-muted" }, " " + hint) : null));
  }

  function buildStart(sid, p, O, R) {
    var name = (O.subject && O.subject.name) || subjectName(sid);
    var topics = Array.isArray(O.topics) ? O.topics : [];
    var papers = Array.isArray(O.papers) ? O.papers : [];
    var mine = O.mine || {};
    var cur = currentProgram(O), pyears = programYears(O);
    var examYear = O.program && O.program.examYear;
    var prog = !!cur;
    var OO = O; // opções do ano de programa escolhido (contagens, notas, simulação)
    var req0 = (R && R.request) || {};
    var F = { scope: req0.scope === "programa" && !prog ? "livre" : (req0.scope || (prog ? "programa" : "livre")), year: req0.year || (cur ? cur.year : null),
      fmt: req0.fmt || "ambos", n: Number(req0.n) || 10, source: req0.source || "misto", topics: {}, paper: req0.paper || "", other: false, levels: {} };
    if (F.scope === "programa" && !F.year) F.scope = "livre";
    (req0.topics || []).forEach(function (t) { F.topics[t] = true; });
    function withYear(r) { var o = Object.assign({}, r); if (o.scope === "programa") o.year = o.year || F.year; else delete o.year; return o; }
    var quick = withYear(Object.assign({ subject: sid, scope: F.scope, topics: [], fmt: "ambos", source: "misto", n: 10 }, req0, { subject: sid, scope: F.scope }));
    var quickLabel = "Começar treino de " + quick.n + " " + pl(quick.n, "pergunta", "perguntas");
    var quickWhy = (R && R.reason) || "Treino misto com perguntas variadas" + (F.scope === "programa" ? " do programa de " + F.year + "." : ".");
    var tCard = null, pCard = null;
    if (p.p) {
      pCard = paperFor(O, p.p, sid);
      if (pCard) {
        F.source = "prova"; F.paper = pCard.file; F.n = Math.min(120, pCard.count || 10);
        quick = { subject: sid, scope: "livre", topics: [], fmt: "ambos", source: "prova", paper: pCard.file, n: F.n };
        quickLabel = "Resolver a prova «" + pCard.label + "»";
        quickWhy = "Todas as perguntas desta prova, pela ordem original (" + pCard.count + ").";
      }
    } else if (p.t) {
      topics.forEach(function (t) { if (t.id === p.t) tCard = t; });
      if (tCard) {
        F.topics = {}; F.topics[tCard.id] = true; F.scope = "livre";
        quick = { subject: sid, scope: "livre", topics: [tCard.id], fmt: "ambos", source: "misto", n: 10 };
        quickLabel = "Começar treino sobre «" + tCard.title + "»";
        quickWhy = "10 perguntas variadas só deste tema.";
      }
    }
    if (p.p && !pCard) quickWhy = "Não encontrámos essa prova. Usa «Mais opções» para escolher uma.";

    var msg = h("div", { class: "ba-msg", role: "alert", "aria-live": "assertive" });
    var shortHost = h("div", { class: "ba-shorthost" });
    var ctx = { msg: msg, shortHost: shortHost, sid: sid };
    var act = getActive();

    var quickBtn = h("button", { type: "button", class: "ex-btn ba-big", onclick: function () { begin(quick, quickBtn, ctx); } }, quickLabel);
    var whyEl = h("p", null, quickWhy);
    /** Mudou o âmbito: o botão principal passa a recomendar dentro desse âmbito (o mesmo que o plano). */
    function reloadQuick(sel) {
      if (p.p || p.t) return; // botão de uma prova ou de um tema: não depende do âmbito
      var q = { subject: sid, scope: sel.scope };
      if (sel.scope === "programa" && sel.year) q.year = sel.year;
      var qtok = (quickBtn.baTok = (quickBtn.baTok || 0) + 1);
      quickBtn.disabled = true;
      var apply = function (r2) {
        if (qtok !== quickBtn.baTok) return;
        quickBtn.disabled = false;
        var rq = (r2 && r2.request) || {};
        quick = withYear(Object.assign({ subject: sid, scope: sel.scope, topics: [], fmt: "ambos", source: "misto", n: 10 }, rq, { subject: sid, scope: sel.scope }));
        quickBtn.textContent = "Começar treino de " + quick.n + " " + pl(quick.n, "pergunta", "perguntas");
        whyEl.textContent = (r2 && r2.reason) || "Treino misto com perguntas variadas" + (sel.scope === "programa" ? " do programa de " + sel.year + "." : ".");
      };
      api("recommend", { query: q }).then(apply, function () { apply(null); });
    }
    var box = h("section", { class: "ba-panel ba-start" },
      h("p", { class: "ba-kicker" }, (gradeOf(sid) ? gradeOf(sid) + ".º ano · " : "") + "Treino"),
      h("h2", null, name),
      act && act.id && act.subject === sid ? continueCard(act) : null,
      whyEl,
      h("div", { class: "ba-row" }, quickBtn, h("a", { class: "ex-btn-light", href: "#x=hist" }, "O meu histórico")),
      msg, shortHost);

    /* --- Plano de hoje (abaixo do botão principal; o treino começa sempre num clique) --- */
    var planHost = h("div", { class: "ba-planhost" });
    box.appendChild(planHost);
    /** O plano e o progresso seguem o âmbito e o ano escolhidos (programa de um ano ou estudo livre). */
    function planSel() { return F.scope === "programa" && F.year ? { scope: "programa", year: F.year } : { scope: "livre" }; }
    loadPlan(planHost, sid, O, ctx, planSel());

    /* --- Mais opções (um único painel) --- */
    var more = h("details", { class: "ex-box ba-more" }, h("summary", null, "Mais opções"));
    var body = h("div", { class: "ba-more-body" });
    more.appendChild(body);

    var nPills = h("div", { class: "ex-pills", role: "group", "aria-label": "Número de perguntas" });
    var nInput = h("input", { type: "number", min: "1", max: "120", inputmode: "numeric", class: "ba-num", "aria-label": "Número de perguntas (outro valor)", value: String(F.n) });
    var availEl = h("p", { class: "ex-muted ba-avail", "aria-live": "polite" });
    var topicHost = h("div", { class: "ba-topics" });
    var paperSel = h("select", { class: "ba-select", "aria-label": "Prova" });
    var paperRow = h("div", { class: "ba-paper" }, paperSel);
    var topicBlock = h("fieldset", { class: "ba-fs" }, h("legend", null, "Temas"));
    var scopeNote = h("p", { class: "ex-muted ba-sm ba-scopenote", "aria-live": "polite" });
    var diffNote = h("p", { class: "ex-muted ba-sm ba-diffnote", "aria-live": "polite" });
    var diffBlock = h("fieldset", { class: "ba-fs ba-diff" }, h("legend", null, "Dificuldade (segundo os outros alunos)"));
    var diffBoxes = {}, diffCounts = {};
    var hardInput = null, hardCount = null;
    var simHost = h("div", { class: "ba-fs ba-simhost" });
    var fmtBlock, nBlock;

    function selectedTopics() { return Object.keys(F.topics).filter(function (k) { return F.topics[k]; }); }
    function selectedLevels() { return LEVELS.map(function (x) { return x[0]; }).filter(function (l) { return F.levels[l]; }); }
    function available() {
      if (!topics.length) return null;
      var sel = selectedTopics(), tot = 0;
      topics.forEach(function (t) { if (!sel.length || sel.indexOf(t.id) >= 0) tot += topicCount(t, F.fmt); });
      return tot;
    }
    function maxN() { var a = available(); return Math.max(1, Math.min(120, a === null ? 120 : a)); }
    function diffInfo() {
      var d = (OO && OO.difficulty) || O.difficulty || null;
      if (!d) return { available: false, min: 50, levels: {}, unclassified: 0 };
      return F.scope === "programa" && d.program ? d.program : d;
    }
    function refreshScope() {
      var mp = F.scope === "programa" && OO.program ? Number(OO.program.mixedPending) || 0 : 0;
      scopeNote.textContent = mp > 0 ? (mp === 1 ? "1 pergunta fica de fora por misturar temas do programa de " + F.year + " com temas que não são desse programa."
        : mp + " perguntas ficam de fora por misturarem temas do programa de " + F.year + " com temas que não são desse programa.") + " Entram quando os temas forem revistos." : "";
    }
    function refreshDiff() {
      var d = diffInfo(), on = !!d.available, lv = d.levels || {};
      LEVELS.forEach(function (x) {
        var n = Number(lv[x[0]]) || 0, cb = diffBoxes[x[0]];
        diffCounts[x[0]].textContent = "(" + n + ")";
        cb.disabled = !on || n < 1;
        if (cb.disabled) { cb.checked = false; F.levels[x[0]] = false; }
        cb.parentNode.classList.toggle("is-off", cb.disabled);
      });
      var hard = (Number(lv.dificil) || 0) + (Number(lv.muito_dificil) || 0);
      hardCount.textContent = "(" + hard + ")";
      hardInput.disabled = !on || hard < 1;
      hardInput.parentNode.classList.toggle("is-off", hardInput.disabled);
      if (hardInput.disabled && F.source === "dificeis") { F.source = "misto"; var mi = $("input[name=ba-src][value=misto]", srcBlock); if (mi) mi.checked = true; }
      diffNote.textContent = on ? "Só entram as perguntas com pelo menos " + d.min + " alunos; " + (Number(d.unclassified) || 0) + " ainda não têm nível."
        : "Ainda sem dados suficientes (mínimo " + (d.min || 50) + " alunos).";
    }
    function refresh() {
      var isProva = F.source === "prova";
      topicBlock.hidden = isProva || !topics.length;
      fmtBlock.hidden = isProva; nBlock.hidden = isProva; paperRow.hidden = !isProva;
      diffBlock.hidden = isProva;
      var a = available();
      availEl.textContent = !isProva && a !== null ? a + " " + pl(a, "pergunta disponível", "perguntas disponíveis") + " com estas escolhas." : "";
      $$("button", nPills).forEach(function (b) { b.setAttribute("aria-pressed", String(!F.other && Number(b.getAttribute("data-n")) === F.n)); });
      $$("button[data-n]", nPills).forEach(function (b) { b.disabled = a !== null && Number(b.getAttribute("data-n")) > a; });
      nInput.hidden = !F.other;
      nInput.max = String(maxN());
      $$("[data-tcount]", topicHost).forEach(function (el) {
        var t = null; topics.forEach(function (x) { if (x.id === el.getAttribute("data-tcount")) t = x; });
        el.textContent = "(" + topicCount(t, F.fmt) + ")";
      });
      refreshScope(); refreshDiff(); refreshSim();
    }
    /** Mudou o ano de programa: pede as opções desse ano (notas e estatísticas dependem do programa). */
    function onScope() {
      var sel = planSel();
      var still = function () { var s = planSel(); return s.scope === sel.scope && s.year === sel.year; };
      stalePlan(planHost); // o plano da escolha anterior deixa de valer já (e não pode ser começado)
      reloadQuick(sel);
      if (F.scope !== "programa" || (cur && F.year === cur.year)) { OO = O; refresh(); loadPlan(planHost, sid, O, ctx, sel); return; }
      loadOptions(sid, F.year).then(function (r) { if (!still()) return; OO = r; refresh(); loadPlan(planHost, sid, r, ctx, sel); })
        .catch(function () { if (!still()) return; OO = O; refresh(); loadPlan(planHost, sid, O, ctx, sel); });
    }

    // Âmbito: sempre com o ano visível
    var scopeBlock = h("fieldset", { class: "ba-fs ba-scope" }, h("legend", null, "O que queres treinar"));
    pyears.forEach(function (py) {
      scopeBlock.appendChild(radio("ba-scope", "programa:" + py.year,
        py.archive ? "Programa de " + py.year + " (arquivo)" : "Programa do exame de " + py.year,
        F.scope === "programa" && F.year === py.year, false, function () { F.scope = "programa"; F.year = py.year; onScope(); },
        py.archive ? "(matéria de um programa de arquivo)" : "(matéria do programa em vigor)"));
    });
    if (!prog) scopeBlock.appendChild(h("p", { class: "ex-note ba-sm" }, "Ainda não há programa validado para o exame de " + (examYear || "este ano") + "." + (pyears.length ? " Podes treinar com um programa de arquivo ou em estudo livre." : " Usa o estudo livre.")));
    scopeBlock.appendChild(radio("ba-scope", "livre", "Estudo livre (toda a matéria desta disciplina)", F.scope !== "programa", false, function () { F.scope = "livre"; onScope(); }));
    scopeBlock.appendChild(scopeNote);
    body.appendChild(scopeBlock);
    // Formato
    fmtBlock = h("fieldset", { class: "ba-fs" }, h("legend", null, "Tipo de perguntas"),
      radio("ba-fmt", "escolha", "Escolha múltipla", F.fmt === "escolha", false, function () { F.fmt = "escolha"; refresh(); }),
      radio("ba-fmt", "escrita", "Resposta escrita", F.fmt === "escrita", false, function () { F.fmt = "escrita"; refresh(); }),
      radio("ba-fmt", "ambos", "Ambas", F.fmt === "ambos", false, function () { F.fmt = "ambos"; refresh(); }));
    body.appendChild(fmtBlock);
    // Número
    [5, 10, 15, 20].forEach(function (n) {
      nPills.appendChild(h("button", { type: "button", class: "ex-pill", "data-n": String(n), "aria-pressed": "false", onclick: function () { F.other = false; F.n = n; nInput.value = String(n); refresh(); } }, String(n)));
    });
    nPills.appendChild(h("button", { type: "button", class: "ex-pill", "data-other": "1", "aria-pressed": "false", onclick: function () { F.other = true; refresh(); nInput.focus(); } }, "Outro"));
    nInput.addEventListener("input", function () {
      var v = parseInt(nInput.value, 10);
      if (isNaN(v)) return;
      F.n = Math.max(1, Math.min(maxN(), v));
    });
    nInput.addEventListener("change", function () { nInput.value = String(F.n); });
    nBlock = h("fieldset", { class: "ba-fs" }, h("legend", null, "Quantas perguntas"), nPills, nInput, availEl);
    body.appendChild(nBlock);
    // Temas
    if (topics.length) {
      var byTheme = {}, order = [];
      topics.forEach(function (t) { var k = t.theme || "Temas"; if (!byTheme[k]) { byTheme[k] = []; order.push(k); } byTheme[k].push(t); });
      order.forEach(function (th) {
        topicHost.appendChild(h("div", { class: "ba-theme" }, th));
        byTheme[th].forEach(function (t) {
          var cb = h("input", { type: "checkbox", value: t.id, checked: !!F.topics[t.id], onchange: function () { F.topics[t.id] = cb.checked; refresh(); } });
          topicHost.appendChild(h("label", { class: "ba-check" }, cb, h("span", null, t.title + " ", h("small", { class: "ex-muted", "data-tcount": t.id }, ""))));
        });
      });
      topicBlock.appendChild(h("p", { class: "ex-muted ba-hint" }, "Sem escolher nenhum, entram todos os temas."));
      topicBlock.appendChild(topicHost);
      topicBlock.appendChild(h("button", { type: "button", class: "ex-btn-light ba-sm", onclick: function () { F.topics = {}; $$("input[type=checkbox]", topicHost).forEach(function (c) { c.checked = false; }); refresh(); } }, "Limpar temas"));
      body.appendChild(topicBlock);
    }
    // Dificuldade (quatro níveis; só ativa com estatísticas suficientes)
    LEVELS.forEach(function (x) {
      var cb = h("input", { type: "checkbox", value: x[0], disabled: true, onchange: function () { F.levels[x[0]] = cb.checked; } });
      diffBoxes[x[0]] = cb; diffCounts[x[0]] = h("small", { class: "ex-muted" }, "");
      diffBlock.appendChild(h("label", { class: "ba-check is-off" }, cb, h("span", null, x[1] + " ", diffCounts[x[0]])));
    });
    diffBlock.appendChild(diffNote);
    body.appendChild(diffBlock);
    // Fonte
    var srcBlock = h("fieldset", { class: "ba-fs" }, h("legend", null, "De onde vêm as perguntas"));
    function src(v, label, count, hint) {
      var off = typeof count === "number" && count < 1;
      srcBlock.appendChild(radio("ba-src", v, label, F.source === v, off, function () { F.source = v; refresh(); }, typeof count === "number" ? "(" + count + ")" : hint));
    }
    src("misto", "Misto (recomendado)");
    src("novas", "Só perguntas que ainda não fiz");
    src("erros", "Os meus erros por rever", Number(mine.pendingErrors) || 0);
    src("guardadas", "As que guardei", Number(mine.saved) || 0);
    src("revisoes", "Revisões previstas", Number(mine.dueReviews) || 0);
    hardCount = h("small", { class: "ex-muted" }, "");
    hardInput = h("input", { type: "radio", name: "ba-src", value: "dificeis", disabled: true, onchange: function () { F.source = "dificeis"; refresh(); } });
    srcBlock.appendChild(h("label", { class: "ba-check is-off" }, hardInput, h("span", null, "Difíceis para a comunidade ", hardCount)));
    if (papers.length) {
      srcBlock.appendChild(radio("ba-src", "prova", "Uma prova de um ano, completa", F.source === "prova", false, function () { F.source = "prova"; if (!F.paper) F.paper = papers[0].file; paperSel.value = F.paper; refresh(); }));
      papers.forEach(function (x) {
        paperSel.appendChild(h("option", { value: x.file, selected: x.file === F.paper }, x.label + " · " + x.count + " " + pl(x.count, "pergunta", "perguntas")));
      });
      paperSel.addEventListener("change", function () { F.paper = paperSel.value; });
      srcBlock.appendChild(paperRow);
    }
    body.appendChild(srcBlock);
    // Simulação: só se o servidor a der como disponível (estrutura validada e perguntas suficientes)
    body.appendChild(simHost);
    function refreshSim() {
      clear(simHost);
      var sm = (F.scope === "programa" ? OO.simulation : O.simulation) || null;
      if (!sm || !sm.available) return;
      var simBtn = h("button", { type: "button", class: "ex-btn-light", onclick: function () { viewSimIntro(sid, sm); } }, "Simular prova de " + sm.year);
      simHost.appendChild(h("p", { class: "ba-legend" }, "Simulação"));
      simHost.appendChild(h("p", { class: "ex-muted" }, "Uma prova completa nas condições do exame, com o tempo oficial" + (sm.synthetic ? " (" + (sm.label || "ensaio") + ")" : "") + "."));
      simHost.appendChild(simBtn);
    }
    var goBtn = h("button", { type: "button", class: "ex-btn", onclick: function () { begin(buildReq(), goBtn, ctx); } }, "Começar com estas opções");
    body.appendChild(h("div", { class: "ba-row" }, goBtn));
    function buildReq() {
      var r = { subject: sid, scope: F.scope, topics: selectedTopics(), fmt: F.fmt, source: F.source, n: F.n };
      if (F.scope === "programa") r.year = F.year;
      var lv = selectedLevels();
      if (lv.length && F.source !== "prova") r.difficulty = lv;
      if (F.source === "prova") {
        var pp = null; papers.forEach(function (x) { if (x.file === F.paper) pp = x; });
        r.paper = F.paper; r.topics = []; r.fmt = "ambos"; r.n = Math.min(120, (pp && pp.count) || F.n);
        delete r.difficulty;
      }
      return r;
    }
    box.appendChild(more);
    box.appendChild(h("p", { class: "ba-links" }, h("a", { href: "#" }, "Outras disciplinas"), contaLink("Conta (opcional)")));
    refresh();
    if (p.t || p.p) more.open = false;
    setView(box);
  }

  /** O plano mostrado deixa de valer: respostas pendentes são ignoradas e os botões ficam desativados até chegar o novo. */
  function stalePlan(host) {
    host.baPlanTok = (host.baPlanTok || 0) + 1;
    host.setAttribute("aria-busy", "true");
    $$("button", host).forEach(function (b) { b.disabled = true; });
    return host.baPlanTok;
  }
  /** «Plano de hoje»: blocos do servidor, cada um começa com um clique. Sem plano (API em falta ou erro) não mostra nada. */
  function loadPlan(host, sid, O, ctx, sel) {
    sel = sel || {};
    var q = { subject: sid };
    if (sel.scope) q.scope = sel.scope;
    if (sel.scope === "programa" && sel.year) q.year = sel.year;
    var ptok = stalePlan(host);
    api("plan", { query: q }).then(function (pl0) {
      if (ptok !== host.baPlanTok) return; // um pedido mais recente (outra escolha) já substituiu este
      clear(host); host.removeAttribute("aria-busy");
      if (!host.isConnected || !pl0 || !Array.isArray(pl0.blocks)) return;
      var blocks = pl0.blocks, skippedL = Array.isArray(pl0.skipped) ? pl0.skipped : [];
      var items = blocks.map(function (b, i) {
        var btn = h("button", { type: "button", class: "ex-btn-light", "aria-label": "Começar: " + (b.label || "bloco " + (i + 1)), onclick: function () { planStart(b, btn, sid, O, ctx); } }, b.kind === "continuar" ? "Continuar" : "Começar");
        return h("li", { class: "ba-planitem" },
          h("div", null, h("strong", null, b.label || "Treino"),
            b.reason ? h("div", { class: "ex-muted ba-sm" }, b.reason) : null,
            h("div", { class: "ex-muted ba-sm" }, (b.n ? b.n + " " + pl(b.n, "pergunta", "perguntas") + " · " : "") + (b.minutes ? "cerca de " + b.minutes + " min" : ""))),
          btn);
      });
      host.appendChild(h("section", { class: "ba-plan", "aria-labelledby": "ba-plan-h" },
        h("h3", { class: "ba-h3", id: "ba-plan-h" }, "Plano de hoje"),
        items.length ? h("p", { class: "ex-muted ba-sm" }, "Cerca de " + (pl0.minutes || 25) + " minutos. Podes fazer só o primeiro bloco.") : h("p", { class: "ex-muted" }, "Hoje não há blocos para esta disciplina."),
        items.length ? h("ol", { class: "ba-planlist" }, items) : null,
        skippedL.length ? h("ul", { class: "ba-sm ex-muted ba-planskip", "aria-label": "O que ficou de fora do plano" }, skippedL.map(function (x) { return h("li", null, x.why || x.kind); })) : null,
        h("p", { class: "ba-links" }, h("a", { href: hashOf({ x: "prog", d: sid, s: sel.scope, y: sel.scope === "programa" ? sel.year : null }) }, "O meu progresso nesta disciplina"))));
    }).catch(function () { if (ptok === host.baPlanTok) { clear(host); host.removeAttribute("aria-busy"); } });
  }
  function planStart(b, btn, sid, O, ctx) {
    var rq = b.request || {};
    if (b.kind === "continuar" && rq.attempt) { go({ d: sid, a: rq.attempt }); return; }
    if (b.kind === "continuar") { var act = getActive(); if (act && act.id) { go({ d: sid, a: act.id }); return; } }
    if (b.kind === "simulacao") {
      var sm = O.simulation && O.simulation.available ? O.simulation : null;
      if (!sm && rq.year) sm = { year: rq.year, durationMin: b.minutes || 0, toleranceMin: 0, materials: [], totalPoints: 0, structure: null };
      if (sm) { viewSimIntro(sid, sm); return; }
    }
    begin(Object.assign({}, rq, { subject: sid }), btn, ctx);
  }
  function flash(ctx, text) { if (ctx && ctx.msg) { ctx.msg.textContent = text; } }
  function begin(req, btn, ctx) {
    if (ctx.shortHost) clear(ctx.shortHost);
    flash(ctx, "");
    setBusy(btn, true, "A escolher as perguntas…");
    say("A escolher as perguntas…");
    api("select", { body: req }).then(function (r) {
      setBusy(btn, false);
      if (r.enough === false) { showShortfall(r, req, btn, ctx); return null; }
      return createAttempt(req, r, btn, ctx);
    }).catch(function (e) {
      setBusy(btn, false);
      flash(ctx, isUnavailable(e) ? "A escolha das perguntas ainda não está disponível." : e.message);
    });
  }
  function showShortfall(r, req, btn, ctx) {
    var av = r.available || {};
    var host = ctx.shortHost; clear(host);
    var alts = Array.isArray(r.alternatives) ? r.alternatives : [];
    host.appendChild(h("div", { class: "ba-short", role: "alert" },
      h("h3", null, "Não há perguntas suficientes com estas escolhas"),
      h("p", null, r.message || "Não temos perguntas suficientes para este pedido."),
      typeof av.total === "number" ? h("p", { class: "ex-muted" }, "Disponíveis: " + (av.escolha || 0) + " de escolha, " + (av.escrita || 0) + " escritas (" + av.total + " no total).") : null,
      alts.length ? h("p", { class: "ex-muted" }, "Escolhe tu o que preferes. Não completamos o treino sozinhos.") : null,
      alts.length ? h("div", { class: "ba-row" }, alts.map(function (a) {
        return h("button", { type: "button", class: "ex-btn-light", onclick: function () { begin(Object.assign({}, a.request || {}, { subject: ctx.sid }), btn, ctx); } }, a.label || "Alternativa");
      })) : null));
    var hd = $("h3", host); if (hd) { hd.setAttribute("tabindex", "-1"); hd.focus(); }
  }
  /** Ecrã prévio da simulação: regras da prova antes de o relógio começar. */
  function viewSimIntro(sid, sm) {
    var msg = h("div", { class: "ba-msg", role: "alert", "aria-live": "assertive" });
    var go = h("button", { type: "button", class: "ex-btn ba-big", onclick: function () { simulate(sid, sm, go, msg); } }, "Começar a simulação");
    var mats = Array.isArray(sm.materials) && sm.materials.length ? sm.materials.join(", ") : "nenhum material indicado";
    setView(h("section", { class: "ba-panel ba-simintro" },
      h("p", { class: "ba-kicker" }, subjectName(sid) + " · Simulação · Programa de " + sm.year),
      h("h2", null, "Simular a prova de " + sm.year),
      sm.synthetic ? h("p", { class: "ex-note", role: "note" }, (sm.label || "Ensaio") + ": estrutura de teste, não é a prova oficial.") : null,
      h("ul", { class: "ba-facts" },
        h("li", null, h("strong", null, "Duração: "), sm.durationMin + " " + pl(sm.durationMin, "minuto", "minutos")),
        h("li", null, h("strong", null, "Tolerância: "), sm.toleranceMin + " " + pl(sm.toleranceMin, "minuto", "minutos") + " depois do fim do tempo. Dentro da tolerância ainda podes entregar; ao fim dela a prova é entregue automaticamente com as respostas guardadas."),
        h("li", null, h("strong", null, "Materiais: "), mats),
        h("li", null, h("strong", null, "Cotação total: "), ptsText(sm.totalPoints)),
        h("li", null, h("strong", null, "Grupos e cotações: "), simStructText(sm.structure))),
      h("p", { class: "ex-muted" }, "O relógio só começa quando carregares em «Começar a simulação». A correção só aparece depois de entregares. A classificação de 0 a 20 só aparece quando não houver respostas por avaliar."),
      h("div", { class: "ba-row" }, go, h("a", { class: "ex-btn-light", href: "#d=" + encodeURIComponent(sid) }, "Voltar")),
      msg));
  }
  function simStructText(st) {
    if (!st || !Array.isArray(st.groups) || !st.groups.length) return "a prova tem grupos com cotações por pergunta. O quadro «Estrutura da prova» mostra tudo no topo da sessão.";
    var parts = st.groups.map(function (g) {
      var s = g.label + ": " + g.questions + " " + pl(g.questions, "questão", "questões") + ", " + ptsText(g.points);
      if (g.choose) s += " (respondes a " + g.choose.answer + " de " + g.choose.of + ")";
      return s;
    });
    var out = parts.join("; ") + ".";
    if (st.bestOf) out += " Contam as " + st.bestOf.count + " melhores de " + st.bestOf.from + " questões" + (st.bestOf.note ? " (" + st.bestOf.note + ")" : "") + ".";
    if (st.scale && st.scale.max) out += " Classificação final de 0 a " + String(num(st.scale.max)).replace(".", ",") + ".";
    return out;
  }
  function simulate(sid, sm, btn, msg) {
    setBusy(btn, true, "A preparar a simulação…");
    api("simulate", { body: { subject: sid, year: sm.year } }).then(function (r) {
      setBusy(btn, false);
      if (r && Array.isArray(r.items) && r.items.length) return startedAttempt(r, sid, null);
      msg.textContent = "A simulação não devolveu perguntas.";
      return null;
    }).catch(function (e) {
      setBusy(btn, false);
      msg.textContent = e.code === "simulacao_indisponivel" ? e.message : (e.message || "Não foi possível preparar a simulação.");
    });
  }
  function createAttempt(req, sel, btn, ctx) {
    var meta = sel.meta && typeof sel.meta === "object" ? Object.assign({}, sel.meta) : { source: req.source, scope: req.scope, fmt: req.fmt, n: (sel.items || []).length, topics: (req.topics || []).slice(0, 15) };
    if (req.paper) meta.paper = req.paper;
    var body = { subject: req.subject, mode: sel.mode || modeFor(req), items: sel.items, meta: meta };
    if (req.scope === "programa" && req.year) { meta.scope = "programa"; meta.year = req.year; body.program = { year: req.year }; }
    var explain = sel.explain || "";
    return api("start", { body: body }).then(function (res) {
      startedAttempt(res, req.subject, explain);
    }).catch(function (e) {
      setBusy(btn, false);
      var m = e.message;
      if (e.code === "programa_indisponivel") m += " Escolhe «Estudo livre» ou um programa de arquivo.";
      if (ctx) flash(ctx, m);
      else errorView(e);
    });
  }
  /** Tentativa criada (treino ou simulação): regista o registo local e abre a sessão. */
  function startedAttempt(res, subject, explain) {
    var sid = res.subject || subject;
    jset(OK("active"), { id: res.attempt, subject: sid });
    var lg = jget(OK("log")) || []; lg.push({ id: res.attempt, subject: sid, ts: nowLocal() }); jset(OK("log"), lg.slice(-100));
    var t0 = nowLocal();
    jset(OK("att:" + res.attempt), { id: res.attempt, subject: sid, seq: 0, cur: 1, recs: {}, savedAt: t0, expiresAt: t0 + LOCAL_TTL });
    track("treino_inicio", sid);
    replaceHash({ d: sid, a: res.attempt });
    openSession({ attempt: res.attempt, subject: sid, createdAt: res.createdAt, items: res.items, answers: [], lastSeq: 0, program: res.program, simulation: res.simulation }, { explain: explain || "", fresh: true });
  }

  /* ================= 4. treino em curso ================= */
  var A = null; // tentativa aberta
  var ST = {
    answered: { sym: "●", txt: "respondida" },
    blank: { sym: "○", txt: "em branco" },
    partial: { sym: "◐", txt: "incompleta" },
    paper: { sym: "✎", txt: "resolvida no papel" }
  };

  /** Estado de uma resposta: blank | partial | answered | paper (sem correção: só se há ou não resposta). */
  function ansStatus(it, a) {
    if (!a || a.kind === "blank") return "blank";
    if (a.kind === "paper") return "paper";
    var ui = it.ui || {}, tot, got;
    if (a.kind === "text" || a.kind === "numeric") return String(a.text || "").trim() ? "answered" : "blank";
    if (a.kind === "choice") return a.sel && a.sel.length ? "answered" : "blank";
    if (a.kind === "parts") {
      tot = (ui.parts || []).length;
      got = Object.keys(a.sel || {}).filter(function (k) { return (a.sel[k] || []).length; }).length;
      return got === 0 ? "blank" : got < tot ? "partial" : "answered";
    }
    if (a.kind === "tf") { tot = (ui.statements || []).length; got = Object.keys(a.map || {}).length; }
    else if (a.kind === "pairs") { tot = (ui.slots || []).length; got = Object.keys(a.map || {}).length; }
    else if (a.kind === "order") { tot = (ui.items || []).length; got = (a.seq || []).length; }
    else return "answered";
    return got === 0 ? "blank" : got < tot ? "partial" : "answered";
  }
  function rec(pos) { return A.recs[pos] || (A.recs[pos] = { a: null, f: false, seq: 0, dirty: false }); }
  function statusOf(pos) { return ansStatus(A.byPos[pos], A.recs[pos] ? A.recs[pos].a : null); }
  function tally() {
    var t = { answered: 0, blank: 0, partial: 0, paper: 0, flagged: 0 };
    A.items.forEach(function (it) {
      t[statusOf(it.pos)]++;
      if (A.recs[it.pos] && A.recs[it.pos].f) t.flagged++;
    });
    return t;
  }

  /* ---------- persistência local (fila pendente) ---------- */
  function persistNow() {
    if (!A) return;
    clearTimeout(A.pt);
    var recs = {};
    Object.keys(A.recs).forEach(function (k) {
      var r = A.recs[k];
      if (r.a || r.f || r.d || r.dirty) recs[k] = { a: r.a, f: !!r.f, seq: r.seq, dirty: !!r.dirty, d: r.d || undefined };
    });
    jset(OK("att:" + A.id), { id: A.id, subject: A.subject, seq: A.seq, cur: A.cur, deliverKey: A.deliverKey, deliverPending: !!A.deliverPending, unsent: A.unsentAtDeliver && A.unsentAtDeliver.length ? A.unsentAtDeliver : undefined, recs: recs, savedAt: A.stamp.savedAt, expiresAt: A.stamp.expiresAt, dateUnknown: A.stamp.dateUnknown ? true : undefined });
  }
  function persistSoon() { if (!A) return; clearTimeout(A.pt); A.pt = setTimeout(persistNow, 250); }

  function stopSession() {
    if (!A) return;
    persistNow();
    clearTimeout(A.ft); clearTimeout(A.rt); clearTimeout(A.dt); clearInterval(A.tick);
    A = null;
  }

  function setStatus(kind, text) {
    if (!A || !A.el) return;
    A.el.save.className = "ba-save is-" + kind;
    A.el.save.textContent = text;
    if (kind === "offline" && !A.wasOffline) { A.wasOffline = true; say("Sem ligação. As respostas ficam guardadas neste dispositivo."); }
    if (kind === "saved" && A.wasOffline) { A.wasOffline = false; say("Ligação recuperada. Respostas guardadas."); }
  }

  /** Aplica uma alteração (resposta, marca, rascunho): grava local e agenda o envio. */
  function change(pos, patch, delay) {
    if (!A || A.locked || A.frozen) return;
    var r = rec(pos);
    if ("d" in patch) r.d = patch.d;
    if ("a" in patch) r.a = patch.a;
    if ("f" in patch) r.f = patch.f;
    if ("a" in patch || "f" in patch) { r.seq = ++A.seq; r.dirty = true; }
    A.stamp = { savedAt: nowLocal(), expiresAt: nowLocal() + LOCAL_TTL }; // só uma alteração real renova o prazo
    persistSoon();
    refreshNav(pos);
    refreshProgress();
    syncPane(pos);
    clearTimeout(A.ft);
    setStatus("saving", "A guardar…");
    A.ft = setTimeout(flush, delay || 0);
  }

  var flushChain = Promise.resolve();
  function flush() { flushChain = flushChain.then(doFlush, doFlush); return flushChain; }
  function doFlush() {
    var me = A;
    if (!me) return Promise.resolve(true);
    var dirty = Object.keys(me.recs).filter(function (k) { return me.recs[k].dirty; }).map(Number).sort(function (a, b) { return a - b; });
    if (!dirty.length) { if (!me.locked) setStatus("saved", "Guardado ✓"); return Promise.resolve(true); }
    var i = 0, bumped = 0;
    function next() {
      if (me !== A || me.locked) return Promise.resolve(false);
      if (i >= dirty.length) return Promise.resolve(true);
      var pos = dirty[i], r = me.recs[pos], sent = r.seq;
      if (!r.dirty) { i++; return next(); }
      var body = { attempt: me.id, pos: pos, seq: sent, flagged: !!r.f };
      if (r.a) body.answer = r.a;
      return api("save", { body: body, keepalive: !!me.unload }).then(function (res) {
        if (res.ignored) {
          // outro separador gravou com um número de sequência igual ou superior: esta alteração é a mais recente, repete com número maior
          me.seq = Math.max(me.seq, res.seq || 0);
          if (r.seq === sent && bumped < 5) { r.seq = ++me.seq; bumped++; return next(); }
        } else if (r.seq === sent) r.dirty = false;
        i++;
        return next();
      }, function (e) {
        var act = saveFailed(me, e, pos);
        if (act === "skip") { r.dirty = false; i++; return next(); }
        if (act === "delivered") {
          // a tentativa já está entregue: deixa attemptDeliver confirmar com a mesma chave; se a entrega não for desta
          // chave (outro separador), as posições por enviar voltam a ficar marcadas e o aluno é avisado (ownDelivery)
          me.unsentAtDeliver = Object.keys(me.recs).filter(function (k) { return me.recs[k].dirty; });
          me.unsentAtDeliver.forEach(function (k) { me.recs[k].dirty = false; });
          return true;
        }
        return false;
      });
    }
    return next().then(function (ok) {
      if (ok && me === A && !me.locked) { me.backoff = 0; setStatus("saved", "Guardado ✓"); }
      persistSoon();
      return ok;
    });
  }
  /** Falha ao gravar: devolve "skip" (esta posição não volta a ser enviada) ou "retry". */
  function saveFailed(me, e, pos) {
    if (me !== A) return "retry";
    if (e.network) { setStatus("offline", "Sem ligação: guardado neste dispositivo"); schedRetry(); return "retry"; }
    if (e.status === 409 && e.code === "tempo_esgotado") { setTimeout(function () { if (me === A) autoDeliver(); }, 0); return "skip"; }
    // com uma entrega pendente DESTE dispositivo, «entregue» quer dizer que essa entrega chegou ao servidor (a resposta perdeu-se):
    // não é outro separador. Pára de gravar e deixa attemptDeliver confirmar o estado e repetir com a mesma chave.
    if (e.status === 409 && e.code === "entregue" && me.deliverPending && me.deliverKey) return "delivered";
    if (e.status === 409 && e.code === "entregue") { lockSession("delivered"); return "retry"; }
    if (e.status === 409 && e.code === "expirada") { lockSession("expired"); return "retry"; }
    if (e.status === 404 && e.code === "tentativa_inexistente") { lockSession("lost"); return "retry"; }
    if (e.status === 400 || e.status === 413 || e.status === 422) {
      setStatus("error", "Não foi possível guardar a pergunta " + pos + ": " + e.message);
      say("Não foi possível guardar a pergunta " + pos + ". " + e.message);
      return "skip";
    }
    setStatus("offline", "A guardar falhou: vamos tentar de novo");
    schedRetry(e.status === 429 ? 60000 : 0);
    return "retry";
  }
  function schedRetry(ms) {
    if (!A || A.rt) return;
    var me = A;
    me.backoff = ms || Math.min(30000, (me.backoff || 2000) * 2);
    me.rt = setTimeout(function () { me.rt = null; if (me === A) { if (me.deliverPending) retryDeliver(); else flush(); } }, me.backoff);
  }

  window.addEventListener("online", function () { if (A && !A.locked) { if (A.deliverPending) retryDeliver(); else flush(); } });
  document.addEventListener("visibilitychange", function () {
    if (!A) return;
    if (document.hidden) { persistNow(); return; }
    if (!A.locked && !A.delivering) checkState();
  });
  window.addEventListener("pagehide", function () {
    if (!A) return;
    persistNow();
    if (!A.locked) { A.unload = true; doFlush(); }
  });
  /** Ao voltar a este separador: se entretanto a tentativa foi entregue (noutro separador), fecha-a aqui. */
  function checkState() {
    var me = A;
    api("state", { query: { attempt: me.id } }).then(function (st) {
      if (me !== A) return;
      if (st.status === "delivered") lockSession("delivered");
      else if (st.status === "expired") lockSession("expired");
    }).catch(noop);
  }

  /* ---------- abrir ---------- */
  /**
   * Tentativa já entregue quando se abre. Se este dispositivo ainda tinha alterações por enviar, confirma com a sua chave se a
   * entrega foi dele (ownDelivery): se foi, as marcas eram antigas e o registo local sai; se não foi (outro separador ou fim do
   * tempo), o resultado avisa que essas alterações não contam e o texto local fica até ao seu prazo.
   */
  function resumeDelivered(st, p, tok) {
    var act = jget(OK("active")); if (act && act.id === st.attempt) store(OK("active"), null); // já entregue: deixa de ser «por terminar»
    var lo = readAtt(st.attempt);
    var had = !!lo && ((Array.isArray(lo.unsent) && lo.unsent.length > 0) || Object.keys(lo.recs || {}).some(function (k) { return lo.recs[k] && lo.recs[k].dirty; }));
    var show = function (unsent) { if (tok === routeTok) viewResult(st.attempt, null, { d: st.subject || p.d, a: st.attempt, unsent: unsent }); };
    if (!had) { show(false); return; }
    if (!(lo.deliverPending && lo.deliverKey)) { show(true); return; }
    api("deliver", { body: { attempt: st.attempt, deliverKey: lo.deliverKey } }).then(function (res) {
      if (res && res.ownDelivery === false) { show(true); return; }
      store(OK("att:" + st.attempt), null);
      show(false);
    }, function () { show(true); });
  }
  function openAttempt(p, tok) {
    setView(loading("A retomar o treino…"));
    // os nomes das disciplinas (com acentos) vêm da lista; sem ela o título seria feito a partir do identificador
    Promise.all([api("state", { query: { attempt: p.a } }), loadSubjects().catch(function () { return []; })]).then(function (rs) {
      var st = rs[0];
      if (tok !== routeTok) return;
      if (st.status === "delivered") { resumeDelivered(st, p, tok); return; }
      if (st.status === "expired") {
        store(OK("att:" + st.attempt), null);
        var act = jget(OK("active")); if (act && act.id === st.attempt) store(OK("active"), null);
        setView(h("section", { class: "ba-panel", role: "alert" }, h("h2", null, "Este treino expirou"),
          h("p", null, "Esta tentativa expirou por inatividade e já não pode ser retomada."), h("a", { class: "ex-btn", href: "#d=" + encodeURIComponent(st.subject || p.d || "") }, "Começar outro treino")));
        return;
      }
      openSession(st, { resume: true });
    }).catch(function (e) {
      if (tok !== routeTok) return;
      if (e.code === "tentativa_inexistente") {
        store(OK("att:" + p.a), null);
        var a2 = jget(OK("active")); if (a2 && a2.id === p.a) store(OK("active"), null);
        setView(h("section", { class: "ba-panel", role: "alert" }, h("h2", null, "Treino não encontrado"),
          h("p", null, "Esta tentativa não existe neste dispositivo. Pode ter sido feita noutro browser ou ter sido apagada."),
          h("a", { class: "ex-btn", href: p.d ? "#d=" + encodeURIComponent(p.d) : "#" }, "Começar um treino")));
        return;
      }
      errorView(e, function () { openAttempt(p, tok); });
    });
  }

  /** Prazo local de uma tentativa que se abre: nunca prolonga. Sem registo, parte da última atividade conhecida no servidor. */
  function stampOf(local, st) {
    if (typeof local.expiresAt === "number") {
      var e = local.expiresAt;
      if (local.dateUnknown && typeof st.lastActivity === "number") e = Math.min(e, st.lastActivity + LOCAL_TTL);
      return { savedAt: typeof local.savedAt === "number" ? local.savedAt : undefined, expiresAt: e, dateUnknown: !!local.dateUnknown && typeof st.lastActivity !== "number" };
    }
    var base = typeof st.lastActivity === "number" ? st.lastActivity : (typeof st.createdAt === "number" ? st.createdAt : nowLocal());
    return { savedAt: base, expiresAt: base + LOCAL_TTL };
  }
  function openSession(st, o) {
    stopSession();
    o = o || {};
    var local = readAtt(st.attempt) || {};
    if (local.dateUnknown && typeof st.lastActivity === "number" && st.lastActivity + LOCAL_TTL <= nowLocal()) { store(OK("att:" + st.attempt), null); local = {}; } // o servidor já considera esta atividade expirada
    var me = A = {
      id: st.attempt, subject: st.subject, createdAt: st.createdAt, items: st.items, byPos: {}, recs: {}, seq: 0, cur: 1,
      deliverKey: local.deliverKey || null, deliverPending: !!local.deliverPending, unsentAtDeliver: Array.isArray(local.unsent) && local.unsent.length ? local.unsent : null, locked: false, frozen: false,
      panes: {}, navBtns: {}, scroll: {}, syncs: {}, el: {}, stamp: stampOf(local, st),
      program: st.program || null, sim: st.simulation || null
    };
    st.items.forEach(function (it) { me.byPos[it.pos] = it; });
    var maxSeq = Math.max(local.seq || 0, st.lastSeq || 0);
    (st.answers || []).forEach(function (a) {
      // texto expirado no servidor (90 dias): nunca se restaura; a pergunta fica em branco
      me.recs[a.pos] = { a: a.textExpired ? { kind: "blank" } : a.answer, f: !!a.flagged, seq: a.seq, dirty: false };
      maxSeq = Math.max(maxSeq, a.seq || 0);
    });
    // O local fica se tem alterações ainda por enviar e mais recentes que o servidor.
    Object.keys(local.recs || {}).forEach(function (k) {
      var lr = local.recs[k], sr = me.recs[k];
      if (!sr) { me.recs[k] = { a: lr.a, f: !!lr.f, seq: lr.seq || 0, dirty: !!lr.dirty, d: lr.d }; }
      else if (lr.dirty && (lr.seq || 0) > sr.seq) { me.recs[k] = { a: lr.a, f: !!lr.f, seq: lr.seq, dirty: true, d: lr.d }; }
      else if (lr.d) sr.d = lr.d;
      maxSeq = Math.max(maxSeq, lr.seq || 0);
    });
    me.seq = maxSeq;
    me.cur = Math.min(Math.max(1, local.cur || 1), st.items.length);
    jset(OK("active"), { id: me.id, subject: me.subject });
    var node = buildSession(o);
    setView(node, { focus: false });
    me.tick = setInterval(updTimer, 1000);
    updTimer();
    gotoQ(me.cur, { initial: true });
    refreshProgress();
    if (o.resume) { var hd = $(".ba-bar h2"); if (hd) { hd.setAttribute("tabindex", "-1"); hd.focus({ preventScroll: true }); } }
    if (Object.keys(me.recs).some(function (k) { return me.recs[k].dirty; })) { setStatus("saving", "A guardar…"); flush(); }
    else setStatus("saved", "Guardado ✓");
    if (me.deliverPending) retryDeliver();
  }

  function updTimer() {
    if (!A || !A.el.timer) return;
    var sm = A.sim;
    if (!sm || !sm.endsAt) { A.el.timer.textContent = fmtDur(nowSrv() - A.createdAt); return; }
    // simulação: contagem decrescente até endsAt; depois, tolerância até deadlineAt; no prazo, entrega automática
    var now = nowSrv(), left = sm.endsAt - now;
    if (left > 0) {
      A.el.timer.textContent = fmtDur(left);
      A.el.timer.setAttribute("aria-label", "Tempo restante da simulação");
      A.el.timer.classList.toggle("is-warn", left <= 300);
      if (left <= 300 && !A.warned5) { A.warned5 = true; say("Faltam 5 minutos."); }
      return;
    }
    var tol = Math.max(0, (sm.deadlineAt || sm.endsAt) - now);
    A.el.timer.classList.add("is-warn");
    A.el.timer.setAttribute("aria-label", "Tolerância restante");
    if (tol > 0) {
      A.el.timer.textContent = "+" + fmtDur(tol);
      if (!A.tolShown) {
        A.tolShown = true;
        clear(A.el.simnote);
        A.el.simnote.appendChild(h("div", { class: "ba-lock", role: "alert" }, h("p", null, h("strong", null, "O tempo terminou."),
          " Estás na tolerância: tens mais " + sm.toleranceMin + " " + pl(sm.toleranceMin, "minuto", "minutos") + " (contagem junto ao cronómetro) para acabar e entregar. Ao fim da tolerância a prova é entregue sozinha com as respostas guardadas.")));
        say("O tempo terminou. Estás na tolerância; a prova é entregue automaticamente quando ela acabar.");
      }
      return;
    }
    A.el.timer.textContent = "0:00";
    autoDeliver();
  }

  function buildSession(o) {
    var N = A.items.length, el = A.el;
    el.timer = h("span", { class: "ba-timer", role: "timer", "aria-label": A.sim ? "Tempo restante da simulação" : "Tempo decorrido" }, "0:00");
    el.simnote = h("div", { class: "ba-simnote" });
    el.save = h("span", { class: "ba-save is-saved" }, "");
    el.prog = h("span", { class: "ba-progtext" });
    el.bar = h("span", { class: "ex-bar ba-progbar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(N), "aria-valuenow": "0", "aria-label": "Perguntas respondidas" }, h("span"));
    el.finish = h("button", { type: "button", class: "ex-btn ba-finish", onclick: finishClick }, "Terminar e entregar");
    el.confirm = h("div", { class: "ba-confirmhost", hidden: true });
    el.lock = h("div", { class: "ba-lockhost" });
    el.pending = h("div", { class: "ba-pendinghost" });
    el.qwrap = h("div", { class: "ba-qwrap" });
    el.prev = h("button", { type: "button", class: "ex-btn-light", onclick: function () { gotoQ(A.cur - 1); } }, "← Anterior");
    el.next = h("button", { type: "button", class: "ex-btn-light", onclick: function () { gotoQ(A.cur + 1); } }, "Seguinte →");
    var ol = h("ol", { class: "ba-navlist" });
    A.items.forEach(function (it) {
      var b = h("button", { type: "button", class: "ba-navbtn", "data-pos": String(it.pos), onclick: function () { gotoQ(it.pos); } },
        h("span", { class: "ba-nn" }, String(it.pos)), h("span", { class: "ba-ns", "aria-hidden": "true" }), h("span", { class: "ba-nf", "aria-hidden": "true" }));
      A.navBtns[it.pos] = b;
      ol.appendChild(h("li", null, b));
      refreshNav(it.pos);
    });
    var legend = h("p", { class: "ba-legend ex-muted" }, "● respondida · ○ em branco · ◐ incompleta · ✎ no papel · ⚑ marcada para rever · contorno grosso: pergunta atual");
    var explain = o.explain ? h("details", { class: "ba-explain" }, h("summary", null, "Porquê estas perguntas?"), h("p", null, o.explain)) : null;
    return h("section", { class: "ba-session" },
      h("div", { class: "ba-bar" },
        h("div", { class: "ba-bar-t" }, h("h2", null, subjectName(A.subject)), h("span", { class: "ex-muted" }, " · " + (A.sim ? "Simulação" : "Treino") + (A.program ? " · " + progLabel(A.program) : ""))),
        h("div", { class: "ba-bar-p" }, el.prog, el.bar),
        h("div", { class: "ba-bar-r" }, el.timer, el.save, el.finish)),
      el.lock, el.simnote, el.pending, el.confirm,
      A.sim ? simStructure(A.sim) : null,
      explain,
      h("nav", { class: "ba-nav", "aria-label": "Navegar entre perguntas" }, ol, legend),
      el.qwrap,
      h("div", { class: "ba-foot" }, el.prev, el.next));
  }

  /** Quadro da estrutura da prova: grupos, cotações, escolha e melhores N (vem do servidor). */
  function simStructure(sm) {
    var rows = (sm.groups || []).map(function (g) {
      var tot = 0; (g.slots || []).forEach(function (x) { tot += Number(x.points) || 0; });
      var line = g.label + " · " + (g.slots || []).length + " " + pl((g.slots || []).length, "pergunta", "perguntas") + " · " + ptsText(tot) + " no total";
      if (g.choose) line += " · responde a " + g.choose.answer + " (contam as " + g.choose.answer + " primeiras que responderes)";
      return h("li", null, line);
    });
    var best = sm.bestOf ? h("p", { class: "ex-muted ba-sm" }, "Melhores " + sm.bestOf.count + ": só contam as " + sm.bestOf.count + " melhores cotações entre " + sm.bestOf.from.length + " perguntas (" + sm.bestOf.from.join(", ") + ").") : null;
    return h("details", { class: "ba-explain ba-simstruct", open: true },
      h("summary", null, "Estrutura da prova"),
      h("p", null, (sm.label ? sm.label + " · " : "") + "Duração " + sm.durationMin + " min · tolerância " + sm.toleranceMin + " min · cotação total " + ptsText(sm.totalPoints) +
        (sm.materials && sm.materials.length ? " · materiais: " + sm.materials.join(", ") : "") + "."),
      h("ul", null, rows), best);
  }
  /** Fim do prazo (fim + tolerância): entrega com o que está guardado; o servidor entrega por nós se já passou. */
  function autoDeliver() {
    var me = A;
    if (!me || me.locked || me.autoing) return;
    me.autoing = true;
    freeze(true);
    clear(me.el.pending);
    me.el.pending.appendChild(h("p", { class: "ba-pending", role: "status" }, "O tempo terminou. A entregar a prova com as respostas guardadas…"));
    say("O tempo terminou. A prova está a ser entregue.");
    if (!me.deliverKey) me.deliverKey = randKey();
    flush().then(function () {
      if (me !== A || me.locked) return null;
      return api("deliver", { body: { attempt: me.id, deliverKey: me.deliverKey, auto: true } });
    }).then(function (result) {
      if (!result || me !== A) return;
      (S.autoIds = S.autoIds || {})[me.id] = true;
      if (result.simulation) result.simulation.autoDelivered = true;
      onDelivered(result);
    }).catch(function (e) {
      me.autoing = false;
      if (me !== A) return;
      if (e.status === 409 && e.code === "expirada") { lockSession("expired"); return; }
      if (e.network) { clear(me.el.pending); me.el.pending.appendChild(h("p", { class: "ba-lock", role: "alert" }, "Sem ligação: a entrega automática repete-se assim que houver.")); return; }
      clear(me.el.pending); me.el.pending.appendChild(h("p", { class: "ba-lock", role: "alert" }, "Não foi possível entregar: " + e.message));
    });
  }

  function refreshNav(pos) {
    var b = A.navBtns[pos];
    if (!b) return;
    var s = statusOf(pos), fl = !!(A.recs[pos] && A.recs[pos].f);
    b.setAttribute("data-state", s);
    b.setAttribute("data-flag", fl ? "1" : "0");
    b.querySelector(".ba-ns").textContent = ST[s].sym;
    b.querySelector(".ba-nf").textContent = fl ? "⚑" : "";
    b.setAttribute("aria-label", "Pergunta " + pos + ", " + ST[s].txt + (fl ? ", marcada para rever" : ""));
    if (pos === A.cur) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
  }
  function refreshProgress() {
    if (!A || !A.el.prog) return;
    var t = tally(), N = A.items.length, done = t.answered + t.paper + t.partial;
    A.el.prog.textContent = "Pergunta " + A.cur + " de " + N + " · " + t.answered + " " + pl(t.answered, "respondida", "respondidas") +
      (t.paper ? " · " + t.paper + " no papel" : "") + (t.flagged ? " · " + t.flagged + " para rever" : "");
    A.el.bar.setAttribute("aria-valuenow", String(done));
    A.el.bar.firstChild.style.width = Math.round(100 * done / N) + "%";
  }

  function gotoQ(pos, o) {
    o = o || {};
    if (!A || pos < 1 || pos > A.items.length) return;
    var prev = A.cur;
    if (A.panes[prev] && !A.panes[prev].hidden) A.scroll[prev] = window.pageYOffset;
    A.cur = pos;
    if (!A.panes[pos]) { A.panes[pos] = buildPane(pos); A.el.qwrap.appendChild(A.panes[pos]); if (A.locked || A.frozen) lockControls(A.panes[pos]); }
    Object.keys(A.panes).forEach(function (k) { A.panes[k].hidden = Number(k) !== pos; });
    A.items.forEach(function (it) { refreshNav(it.pos); });
    A.el.prev.disabled = pos <= 1; A.el.next.disabled = pos >= A.items.length;
    refreshProgress();
    persistSoon();
    syncPane(pos);
    typeset(A.panes[pos]);
    if (!o.initial) {
      var h3 = $("h3", A.panes[pos]);
      if (h3) { try { h3.focus({ preventScroll: true }); } catch (e) { h3.focus(); } }
      var y = A.scroll[pos];
      if (y === undefined) { var nv = $(".ba-nav"); y = nv ? nv.getBoundingClientRect().top + window.pageYOffset - 70 : 0; }
      window.scrollTo(0, Math.max(0, y));
      say("Pergunta " + pos + " de " + A.items.length);
    }
  }
  function syncPane(pos) { var fn = A && A.syncs[pos]; if (fn) fn.forEach(function (f) { f(); }); }

  /* ---------- a pergunta ---------- */
  function optList(opts, getSel, setSel, multi, label) {
    var ol = h("ol", { class: "ex-opts", "data-multi": multi ? "1" : "0", role: "group", "aria-label": label || "Opções" }), btns = {};
    opts.forEach(function (o) {
      var b = h("button", { type: "button", class: "ex-opt", "data-l": o.l, "aria-pressed": "false", onclick: function () { toggle(o.l); } },
        h("span", { class: "ex-l" }, o.l), h("span", { class: "ex-otext", html: o.html }));
      btns[o.l] = b; ol.appendChild(h("li", null, b));
    });
    function toggle(l) {
      if (A.locked || A.frozen) return;
      var sel = getSel().slice(), i = sel.indexOf(l);
      if (multi) { if (i >= 0) sel.splice(i, 1); else sel.push(l); } else sel = i >= 0 ? [] : [l];
      setSel(sel);
    }
    return { el: ol, render: function () { var sel = getSel(); Object.keys(btns).forEach(function (l) { btns[l].setAttribute("aria-pressed", String(sel.indexOf(l) >= 0)); }); } };
  }
  /** Linha de botões pequenos (V/F e associações): uma escolha por linha. */
  function rowChoices(choices, getVal, setVal, label) {
    var ol = h("ol", { class: "ex-opts ex-opts-row", role: "group", "aria-label": label }), btns = {};
    choices.forEach(function (c) {
      var b = h("button", { type: "button", class: "ex-opt ex-opt-sm", "aria-pressed": "false", "data-l": c.v, onclick: function () { if (!A.locked && !A.frozen) setVal(getVal() === c.v ? null : c.v); } }, h("span", { class: "ex-l" }, c.t));
      btns[c.v] = b; ol.appendChild(h("li", null, b));
    });
    return { el: ol, render: function () { var v = getVal(); Object.keys(btns).forEach(function (k) { btns[k].setAttribute("aria-pressed", String(v === k)); }); } };
  }

  function buildPane(pos) {
    var it = A.byPos[pos], ui = it.ui || {}, N = A.items.length;
    var pane = h("section", { class: "ba-q", id: "ba-q-" + pos, "aria-labelledby": "ba-qh-" + pos, hidden: true, "data-tab": "q" });
    var syncs = A.syncs[pos] = [];
    var flagBtn = h("button", { type: "button", class: "ex-btn-light ba-flagbtn", "aria-pressed": "false", onclick: function () { change(pos, { f: !rec(pos).f }); } }, "⚑ Marcar para rever");
    syncs.push(function () {
      var f = !!(A.recs[pos] && A.recs[pos].f);
      flagBtn.setAttribute("aria-pressed", String(f));
      flagBtn.textContent = f ? "⚑ Marcada para rever (desmarcar)" : "⚑ Marcar para rever";
    });
    pane.appendChild(h("div", { class: "ba-qhead" },
      h("h3", { id: "ba-qh-" + pos, tabindex: "-1" }, "Pergunta " + pos + " de " + N),
      it.slot && it.slot.groupLabel ? h("span", { class: "ba-pts ba-group" }, it.slot.groupLabel) : null,
      h("span", { class: "ba-pts" }, ptsText(it.points)),
      flagBtn));

    // documento e enunciado
    var tmp = h("div", { html: it.html || "" }), doc = h("div", { class: "ba-doc" }), stmt = h("div", { class: "ba-stmt" }), found = false;
    Array.prototype.slice.call(tmp.childNodes).forEach(function (n) {
      if (n.nodeType === 1 && n.classList.contains("ex-statement")) { stmt.appendChild(n); found = true; } else doc.appendChild(n);
    });
    if (!found) { while (doc.firstChild) stmt.appendChild(doc.firstChild); }
    var hasDoc = !!doc.children.length;
    $$("img", doc).forEach(function (img) {
      var open = function (ev) { ev.preventDefault(); zoomFigure(img.currentSrc || img.src, img.alt, img); };
      img.setAttribute("tabindex", "0"); img.setAttribute("role", "button"); img.classList.add("ba-zoomable");
      img.setAttribute("aria-label", "Ampliar figura" + (img.alt ? ": " + img.alt : ""));
      img.addEventListener("click", open);
      img.addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.key === " ") open(ev); });
    });
    var grid = h("div", { class: "ba-qgrid" + (hasDoc ? " has-doc" : "") });
    if (hasDoc) {
      var tabDoc = h("button", { type: "button", role: "tab", "aria-selected": "false", onclick: function () { tab("doc"); } }, "Documento");
      var tabQ = h("button", { type: "button", role: "tab", "aria-selected": "true", onclick: function () { tab("q"); } }, "Pergunta e resposta");
      var tab = function (t) {
        pane.setAttribute("data-tab", t);
        tabDoc.setAttribute("aria-selected", String(t === "doc")); tabQ.setAttribute("aria-selected", String(t === "q"));
        say(t === "doc" ? "Documento" : "Pergunta e resposta");
      };
      pane.appendChild(h("div", { class: "ba-tabs", role: "tablist", "aria-label": "Alternar entre documento e pergunta" }, tabDoc, tabQ));
      doc.setAttribute("aria-label", "Documento da pergunta"); doc.setAttribute("role", "region");
      grid.appendChild(doc);
    }
    var ans = h("div", { class: "ba-ans" });
    // telemóvel: o documento fica noutra aba; o enunciado diz onde ele está (só visível em ecrãs estreitos)
    var docHint = hasDoc ? h("button", { type: "button", class: "ba-dochint", onclick: function () { tab("doc"); tabDoc.focus(); } }, "Esta pergunta tem um documento (figura, tabela ou texto). Ver o documento") : null;
    grid.appendChild(h("div", { class: "ba-main" }, docHint, stmt, ans));
    pane.appendChild(grid);

    var ev = it.eval;
    if (ev === "choice" && ui.parts) {
      ans.appendChild(h("p", { class: "ex-hint" }, "Escolhe uma opção em cada alínea."));
      var wrap = h("div", { class: "ex-parts" });
      ui.parts.forEach(function (pt) {
        var get = function () { var a = rec(pos).a; return a && a.kind === "parts" && a.sel && a.sel[pt.n] ? a.sel[pt.n] : []; };
        var set = function (sel) {
          var a = rec(pos).a, m = {};
          if (a && a.kind === "parts") Object.keys(a.sel || {}).forEach(function (k) { if ((a.sel[k] || []).length) m[k] = a.sel[k]; });
          if (sel.length) m[pt.n] = sel; else delete m[pt.n];
          change(pos, { a: Object.keys(m).length ? { kind: "parts", sel: m } : { kind: "blank" } });
        };
        var ol = optList(pt.options || [], get, set, !!pt.multi, "Alínea " + pt.n);
        syncs.push(ol.render);
        wrap.appendChild(h("div", { class: "ex-part" }, h("div", { class: "ex-part-n" }, h("b", null, pt.n + "."), pt.stem ? h("div", { class: "ex-part-stem", html: pt.stem }) : null), ol.el));
      });
      ans.appendChild(wrap);
    } else if (ev === "choice") {
      ans.appendChild(h("p", { class: "ex-hint" }, ui.multi ? "Escolhe as opções que consideras certas." : "Escolhe uma opção."));
      var ol1 = optList(ui.options || [], function () { var a = rec(pos).a; return a && a.kind === "choice" && a.sel ? a.sel : []; },
        function (sel) { change(pos, { a: sel.length ? { kind: "choice", sel: sel } : { kind: "blank" } }); }, !!ui.multi, "Opções");
      syncs.push(ol1.render);
      ans.appendChild(ol1.el);
    } else if (ev === "tf" || ev === "pairs") {
      var isTf = ev === "tf", kind = ev;
      var getMap = function () { var a = rec(pos).a; return a && a.kind === kind && a.map ? a.map : {}; };
      var setOne = function (k, v) {
        var m = Object.assign({}, getMap());
        if (v) m[k] = v; else delete m[k];
        change(pos, { a: Object.keys(m).length ? { kind: kind, map: m } : { kind: "blank" } });
      };
      var rows = h("div", { class: "ex-parts" });
      if (isTf) {
        ans.appendChild(h("p", { class: "ex-hint" }, "Marca cada afirmação como verdadeira (V) ou falsa (F)."));
        (ui.statements || []).forEach(function (s) {
          var rc = rowChoices([{ v: "V", t: "V" }, { v: "F", t: "F" }], function () { return getMap()[s.l] || null; }, function (v) { setOne(s.l, v); }, "Afirmação " + s.l + ": verdadeira ou falsa");
          syncs.push(rc.render);
          rows.appendChild(h("div", { class: "ex-part" }, h("div", { class: "ex-part-n" }, h("b", null, s.l + "."), h("div", { class: "ex-part-stem", html: s.html })), rc.el));
        });
      } else {
        ans.appendChild(h("p", { class: "ex-hint" }, "Associa cada elemento à opção certa."));
        ans.appendChild(h("ol", { class: "ex-colb" }, (ui.values || []).map(function (v) {
          return h("li", null, h("span", { class: "ex-l" }, v.l), h("span", { class: "ex-otext", html: v.html }));
        })));
        (ui.slots || []).forEach(function (s) {
          var rc = rowChoices((ui.values || []).map(function (v) { return { v: v.l, t: v.l }; }), function () { return getMap()[s.id] || null; }, function (v) { setOne(s.id, v); }, "Elemento " + s.id);
          syncs.push(rc.render);
          rows.appendChild(h("div", { class: "ex-part" }, h("div", { class: "ex-part-n" }, h("b", null, s.id), s.html ? h("div", { class: "ex-part-stem", html: s.html }) : null), rc.el));
        });
      }
      ans.appendChild(rows);
    } else if (ev === "numeric") {
      ans.appendChild(buildNumeric(it, pos, syncs));
    } else if (ev === "order") {
      ans.appendChild(h("p", { class: "ex-hint" }, "Clica nas opções pela ordem certa. Clica numa já numerada para a desfazer, e as seguintes também." + (Array.isArray(ui.fixed) && ui.fixed.length ? " " + (ui.fixed.length === 1 ? "A opção " + ui.fixed[0] + " já está colocada" : "As opções " + ui.fixed.join(", ") + " já estão colocadas") + ", como no enunciado." : "")));
      var olo = h("ol", { class: "ex-opts", "data-order": "1", role: "group", "aria-label": "Ordenar" }), obtn = {};
      var seqEl = h("p", { class: "ex-seq", "aria-live": "polite" });
      // ui.fixed: the first items, already placed by the statement; they start the sequence and cannot be moved
      var fixed = (Array.isArray(ui.fixed) ? ui.fixed : []).map(function (l) { return String(l).toUpperCase(); });
      var fixedOf = function (l) { return fixed.indexOf(String(l).toUpperCase()) >= 0; };
      // a saved sequence (e.g. from before the fixed items existed) always restarts from them, keeping the student's other choices
      var getSeq = function () {
        var a = rec(pos).a, s = a && a.kind === "order" && a.seq ? a.seq : [];
        if (!fixed.length) return s;
        var ok = fixed.every(function (l, i) { return String(s[i] || "").toUpperCase() === l; });
        if (ok) return s;
        var lettersOf = {}; (ui.items || []).forEach(function (o) { lettersOf[String(o.l).toUpperCase()] = o.l; });
        return fixed.map(function (l) { return lettersOf[l] || l; }).concat(s.filter(function (l) { return !fixedOf(l); }));
      };
      (ui.items || []).forEach(function (o) {
        var isFixed = fixedOf(o.l);
        var b = h("button", { type: "button", class: "ex-opt" + (isFixed ? " is-fixed" : ""), "data-l": o.l, "data-fixed": isFixed ? "1" : null, "aria-pressed": "false", disabled: isFixed ? "disabled" : null, title: isFixed ? "Já colocada no enunciado" : null, onclick: function () {
          if (A.locked || A.frozen || isFixed) return;
          var s = getSeq().slice(), i = s.indexOf(o.l);
          if (i >= 0) s = s.slice(0, Math.max(i, fixed.length)); else s.push(o.l);
          change(pos, { a: s.length > fixed.length ? { kind: "order", seq: s } : { kind: "blank" } });
        } }, h("span", { class: "ex-l" }, o.l), h("span", { class: "ex-otext", html: o.html }), h("span", { class: "ex-pos", "aria-hidden": "true" }));
        obtn[o.l] = b; olo.appendChild(h("li", null, b));
      });
      syncs.push(function () {
        var s = getSeq();
        Object.keys(obtn).forEach(function (l) {
          var i = s.indexOf(l), b = obtn[l];
          if (i >= 0) b.setAttribute("data-pos", String(i + 1)); else b.removeAttribute("data-pos");
          b.setAttribute("aria-pressed", String(i >= 0));
          b.querySelector(".ex-pos").textContent = i >= 0 ? String(i + 1) : "";
        });
        seqEl.textContent = s.length ? "A tua ordem: " + s.join(" → ") + (s.length < (ui.items || []).length ? " (faltam " + ((ui.items || []).length - s.length) + ")" : "") : "";
      });
      ans.appendChild(olo); ans.appendChild(seqEl);
      ans.appendChild(h("button", { type: "button", class: "ex-btn-light ba-sm", onclick: function () { change(pos, { a: { kind: "blank" } }); } }, "Recomeçar a ordem"));
    } else {
      ans.appendChild(buildWriter(it, pos, syncs));
    }
    if (ui.options && ui.options.length && ev === "self") {
      stmt.appendChild(h("ol", { class: "ex-colb" }, ui.options.map(function (o) { return h("li", null, h("span", { class: "ex-l" }, o.l), h("span", { class: "ex-otext", html: o.html })); })));
    }
    ans.appendChild(h("div", { class: "ba-qerr", role: "alert" }));
    return pane;
  }

  /* ---------- resposta numérica: campo curto, unidade opcional (a correção é determinística no servidor) ---------- */
  function buildNumeric(it, pos, syncs) {
    var ui = it.ui || {}, units = Array.isArray(ui.units) ? ui.units.filter(function (u) { return typeof u === "string" && u; }) : [], id = "ba-num-" + pos;
    var inp = h("input", { type: "text", id: id, class: "ba-num ba-numinput", inputmode: "decimal", maxlength: "64", autocomplete: "off", spellcheck: "false", "aria-describedby": id + "-help" });
    var sel = null;
    if (units.length) {
      sel = h("select", { class: "ba-select ba-unitsel", "aria-label": "Unidade" }, units.map(function (u) { return h("option", { value: u }, u); }), h("option", { value: "" }, "sem unidade"));
    }
    function compose() {
      var v = inp.value.trim();
      if (v === "") return { kind: "blank" };
      var u = sel ? sel.value : "";
      return { kind: "numeric", text: u ? v + " " + u : v };
    }
    function push() { if (A.locked || A.frozen) return; change(pos, { a: compose() }, 500); }
    inp.addEventListener("input", push);
    if (sel) sel.addEventListener("change", push);
    var help = h("p", { id: id + "-help", class: "ex-muted ba-sm" }, "Escreve só o número (por exemplo 2,5 ou 3,0 × 10^-2). " +
      (units.length ? "Escolhe a unidade ao lado. " : "") + "Também podes usar frações (1/2). Fica guardada automaticamente.");
    syncs.push(function () {
      var a = A.recs[pos] ? A.recs[pos].a : null, want = a && a.kind === "numeric" ? String(a.text || "") : "", u = "";
      if (sel && want) {
        var best = "";
        units.forEach(function (x) { if (want.slice(-(x.length + 1)) === " " + x && x.length > best.length) best = x; });
        if (best) { u = best; want = want.slice(0, want.length - best.length - 1); }
      }
      if (document.activeElement !== inp && inp.value.trim() !== want.trim()) inp.value = want;
      if (sel && document.activeElement !== sel && (want || u)) sel.value = u;
    });
    return h("div", { class: "ba-numeric" }, h("label", { class: "ba-lab", for: id }, "A tua resposta (número)"), h("div", { class: "ba-row" }, inp, sel), help);
  }

  /* ---------- resposta escrita: editor livre com ferramentas por disciplina ---------- */
  var BOX = "□";
  var TOOLS = {
    math: [
      { name: "Escrever", items: [{ l: "Fórmula", t: "$□$", tip: "Escrever uma fórmula dentro do texto" }] },
      { name: "Matemática", items: [
        { l: "Fração", t: "$\\frac{□}{□}$", tip: "Fração com dois espaços por preencher" },
        { l: "Potência", t: "$□^{□}$", tip: "Potência: base e expoente" },
        { l: "Índice", t: "$□_{□}$", tip: "Índice inferior" },
        { l: "Raiz", t: "$\\sqrt{□}$", tip: "Raiz quadrada" },
        { l: "Módulo", t: "$|□|$", tip: "Módulo" },
        { l: "Integral", t: "$\\int_{□}^{□} □ \\, dx$", tip: "Integral com limites" },
        { l: "Vetor", t: "$\\vec{□}$", tip: "Vetor" }] },
      { name: "Desigualdades", items: [
        { l: "≤", t: "≤", sym: 1, tip: "Menor ou igual" }, { l: "≥", t: "≥", sym: 1, tip: "Maior ou igual" },
        { l: "≠", t: "≠", sym: 1, tip: "Diferente" }, { l: "<", t: "<", sym: 1, tip: "Menor" }, { l: ">", t: ">", sym: 1, tip: "Maior" }] }
    ],
    fq: [
      { name: "Escrever", items: [{ l: "Fórmula", t: "$□$", tip: "Escrever uma fórmula dentro do texto" }] },
      { name: "Física e Química", items: [
        { l: "Notação científica", t: "$□ \\times 10^{□}$", tip: "Número × 10 elevado a um expoente" },
        { l: "Unidade com expoente", t: "$\\mathrm{□^{□}}$", tip: "Unidade com expoente (por exemplo m²)" },
        { l: "Índice químico", t: "$\\mathrm{□_{□}}$", tip: "Índice inferior de uma fórmula química" },
        { l: "Carga +", t: "$\\mathrm{□^{□+}}$", tip: "Carga positiva" },
        { l: "Carga −", t: "$\\mathrm{□^{□-}}$", tip: "Carga negativa" }] },
      { name: "Setas", items: [
        { l: "→", t: "→", sym: 1, tip: "Seta" }, { l: "⇌", t: "⇌", sym: 1, tip: "Equilíbrio" }, { l: "↑", t: "↑", sym: 1, tip: "Gás libertado" }, { l: "↓", t: "↓", sym: 1, tip: "Precipitado" }] },
      { name: "Letras gregas", items: ["α", "β", "γ", "δ", "Δ", "ε", "θ", "λ", "μ", "ν", "π", "ρ", "σ", "τ", "φ", "ω", "Ω"].map(function (g) { return { l: g, t: g, sym: 1, tip: "Letra grega " + g }; }) }
    ],
    words: []
  };
  function inMath(prefix) {
    var t = prefix.replace(/\\\$/g, "").replace(/\$\$/g, "");
    return (t.split("$").length - 1) % 2 === 1;
  }
  /** Insere um modelo no cursor, mantendo o «desfazer» do browser; deixa o primeiro □ selecionado para preencher. */
  function insertTpl(ta, tpl, isSym) {
    ta.focus();
    var s = ta.selectionStart, e = ta.selectionEnd, val = ta.value, sel = val.slice(s, e), text = tpl;
    if (!isSym && inMath(val.slice(0, s)) && /^\$[^$][\s\S]*\$$/.test(text)) text = text.slice(1, -1); // já dentro de uma fórmula: sem novos $
    if (sel && text.indexOf(BOX) >= 0) text = text.replace(BOX, sel);
    var ok = false;
    try { ok = document.execCommand("insertText", false, text); } catch (x) { ok = false; }
    if (!ok) { ta.setRangeText(text, s, e, "end"); ta.dispatchEvent(new Event("input", { bubbles: true })); }
    var rel = text.indexOf(BOX), c = rel >= 0 ? s + rel : s + text.length;
    ta.setSelectionRange(c, rel >= 0 ? c + 1 : c);
  }
  function nextBox(ta) {
    var i = ta.value.indexOf(BOX, ta.selectionEnd);
    if (i < 0) i = ta.value.indexOf(BOX);
    ta.focus();
    if (i >= 0) ta.setSelectionRange(i, i + 1); else say("Não há espaços por preencher.");
  }

  function buildWriter(it, pos, syncs) {
    var kind = toolKind(A.subject), id = "ba-ta-" + pos, lines = (it.ui && it.ui.lines) || 5;
    var ta = h("textarea", { id: id, class: "ba-ta", rows: String(Math.max(4, Math.min(16, lines + 2))), maxlength: String(MAXTXT), "aria-describedby": id + "-help", spellcheck: "true", lang: "pt", autocomplete: "off" });
    var count = h("span", { class: "ba-count" });
    var preview = h("div", { class: "ba-preview", hidden: true, "aria-label": "Pré-visualização da resposta" });
    var prevBtn = null, prevOn = false, pt = 0;
    function updCount() {
      var v = ta.value, w = (v.trim().match(/\S+/g) || []).length, t = "";
      if (kind === "words") t = w + " " + pl(w, "palavra", "palavras");
      if (v.length > MAXTXT - 1500) t += (t ? " · " : "") + "faltam " + (MAXTXT - v.length) + " caracteres";
      count.textContent = t;
    }
    function renderPreview() {
      if (!prevOn) return;
      clear(preview);
      preview.appendChild(h("p", { class: "ba-prevh" }, "Pré-visualização"));
      var body = h("div", { class: "ba-prevbody" });
      ta.value.split(/\n/).forEach(function (ln) { body.appendChild(h("p", null, ln === "" ? " " : ln)); });
      preview.appendChild(body);
      if (!mathReady()) preview.appendChild(h("p", { class: "ex-muted ba-sm" }, "As fórmulas aparecem compostas quando o MathJax estiver carregado."));
      typeset(body);
    }
    ta.addEventListener("input", function () {
      if (A.locked || A.frozen) return;
      var v = ta.value;
      change(pos, { a: v.trim() === "" ? { kind: "blank" } : { kind: "text", text: v } }, 700);
      updCount();
      clearTimeout(pt); pt = setTimeout(renderPreview, 400);
    });
    // barra de ferramentas (a mesma em todas as perguntas da disciplina)
    var tools = TOOLS[kind] || [];
    var bar = null;
    if (tools.length) {
      bar = h("div", { class: "ba-tools", role: "toolbar", "aria-label": "Ferramentas de escrita" });
      tools.forEach(function (g) {
        var grp = h("div", { class: "ba-tgroup", role: "group", "aria-label": g.name });
        g.items.forEach(function (t) {
          grp.appendChild(h("button", { type: "button", class: "ba-tool" + (t.sym ? " is-sym" : ""), title: t.tip || t.l, "aria-label": t.tip || t.l, onclick: function () { if (!A.locked && !A.frozen) insertTpl(ta, t.t, !!t.sym); } }, t.l));
        });
        bar.appendChild(grp);
      });
      var extra = h("div", { class: "ba-tgroup", role: "group", "aria-label": "Espaços e pré-visualização" });
      extra.appendChild(h("button", { type: "button", class: "ba-tool", title: "Ir para o próximo espaço por preencher (□)", "aria-label": "Ir para o próximo espaço por preencher", onclick: function () { nextBox(ta); } }, "Seguinte □"));
      prevBtn = h("button", { type: "button", class: "ba-tool", "aria-pressed": "false", title: "Mostrar as fórmulas já compostas por baixo da caixa", onclick: function () {
        prevOn = !prevOn; prevBtn.setAttribute("aria-pressed", String(prevOn)); preview.hidden = !prevOn; renderPreview();
      } }, "Pré-visualizar");
      extra.appendChild(prevBtn);
      bar.appendChild(extra);
    }
    var help = h("p", { id: id + "-help", class: "ex-muted ba-sm" },
      kind === "words" ? "Escreve a tua resposta. Fica guardada automaticamente." : "Escreve a tua resposta. Podes usar as ferramentas para fórmulas, mas não és obrigado: escreve como te for mais natural. Fica guardada automaticamente.");
    var editor = h("div", { class: "ba-editor" },
      h("label", { class: "ba-lab", for: id }, "A tua resposta"), bar, ta, h("div", { class: "ba-editfoot" }, help, count), preview);
    var paperBtn = h("button", { type: "button", class: "ex-btn-light ba-paperbtn", onclick: function () { paperClick(); } }, "✎ Resolvi no papel");
    var paperOn = h("div", { class: "ba-paperon", hidden: true },
      h("p", null, h("strong", null, "✎ Resolvida no papel."), " Não precisas de escrever nada aqui. Depois de entregares, comparas o teu caderno com os critérios."),
      h("button", { type: "button", class: "ex-btn-light", onclick: function () { backToText(); } }, "Escrever aqui em vez disso"));
    var ask = h("div", { class: "ba-ask", hidden: true, role: "alertdialog", "aria-labelledby": id + "-ask" });
    var box = h("div", { class: "ba-writer" }, editor, h("div", { class: "ba-paperrow" }, paperBtn), paperOn, ask);

    function paperClick() {
      if (A.locked || A.frozen) return;
      var v = ta.value;
      if (v.trim() === "") { change(pos, { a: { kind: "paper" }, d: undefined }); return; }
      // há texto escrito: pergunta qual fica, nunca apaga em silêncio
      clear(ask); ask.hidden = false;
      var keep = h("button", { type: "button", class: "ex-btn-light", onclick: function () { ask.hidden = true; ta.focus(); } }, "Ficar com o texto");
      var drop = h("button", { type: "button", class: "ex-btn", onclick: function () {
        ask.hidden = true; change(pos, { a: { kind: "paper" }, d: v }); say("Marcada como resolvida no papel. O texto fica guardado só neste dispositivo, caso queiras voltar a ele.");
      } }, "Ficar com «Resolvi no papel»");
      ask.appendChild(h("p", { id: id + "-ask" }, h("strong", null, "Já escreveste texto nesta pergunta. "), "Qual é a tua resposta final? Se escolheres o papel, o texto deixa de ser enviado e fica guardado só neste dispositivo até entregares."));
      ask.appendChild(h("div", { class: "ba-row" }, keep, drop));
      keep.focus();
    }
    function backToText() {
      if (A.locked || A.frozen) return;
      var d = rec(pos).d || "";
      change(pos, { a: d.trim() ? { kind: "text", text: d } : { kind: "blank" }, d: undefined });
      ta.focus();
    }
    syncs.push(function () {
      var a = A.recs[pos] ? A.recs[pos].a : null, isPaper = !!(a && a.kind === "paper");
      editor.hidden = isPaper; paperBtn.parentNode.hidden = isPaper; paperOn.hidden = !isPaper;
      if (isPaper) ask.hidden = true;
      var want = a && a.kind === "text" ? a.text || "" : "";
      if (!isPaper && ta.value !== want && document.activeElement !== ta) ta.value = want;
      if (!isPaper && a && a.kind === "blank" && document.activeElement !== ta && ta.value !== "") ta.value = "";
      updCount(); if (document.activeElement !== ta) renderPreview();
      if (isPaper && paperOn.hidden === false) { var d = A.recs[pos].d; paperOn.querySelector("button").textContent = d ? "Escrever aqui em vez disso (recupera o texto)" : "Escrever aqui em vez disso"; }
    });
    return box;
  }

  /* ---------- ampliar figura ---------- */
  function zoomFigure(src, alt, opener) {
    var big = false;
    var img = h("img", { src: src, alt: alt || "Figura ampliada", class: "ba-zoomimg" });
    var tog = h("button", { type: "button", class: "ex-btn-light", onclick: function () { big = !big; img.classList.toggle("is-big", big); tog.textContent = big ? "Ajustar ao ecrã" : "Tamanho real"; } }, "Tamanho real");
    var close = h("button", { type: "button", class: "ex-btn", onclick: shut }, "Fechar");
    var dlg = h("div", { class: "ba-zoom", role: "dialog", "aria-modal": "true", "aria-label": "Figura ampliada" },
      h("div", { class: "ba-zoombar" }, tog, close), h("div", { class: "ba-zoombody" }, img));
    function key(ev) {
      if (ev.key === "Escape") { ev.preventDefault(); shut(); }
      else if (ev.key === "Tab") {
        var f = [tog, close], i = f.indexOf(document.activeElement);
        ev.preventDefault();
        f[(i + (ev.shiftKey ? -1 : 1) + f.length) % f.length].focus();
      }
    }
    function shut() { document.removeEventListener("keydown", key, true); clear(overlayEl); if (opener && opener.focus) opener.focus(); }
    document.addEventListener("keydown", key, true);
    clear(overlayEl); overlayEl.appendChild(dlg);
    close.focus();
  }

  /* ---------- bloqueio ---------- */
  function lockControls(scope) {
    $$("button, textarea, input, select", scope).forEach(function (c) {
      if (c.closest(".ba-lockhost") || c.classList.contains("ba-navbtn") || c.closest(".ba-foot") || c.closest(".ba-tabs")) return;
      if (c.tagName === "TEXTAREA") c.readOnly = true; else c.disabled = true;
    });
  }
  function lockSession(kind) {
    if (!A || A.locked) return;
    A.locked = true;
    clearTimeout(A.ft); clearTimeout(A.rt); clearInterval(A.tick);
    A.el.finish.hidden = true;
    A.el.confirm.hidden = true; clear(A.el.pending);
    lockControls(A.el.qwrap);
    var id = A.id, subj = A.subject, box;
    if (kind === "delivered" || kind === "timeup") {
      box = h("div", { class: "ba-lock", role: "alert" },
        kind === "timeup"
          ? h("p", null, h("strong", null, "Esta simulação foi entregue automaticamente quando o tempo terminou."), " As alterações que ainda não tinham chegado ao servidor não contam.")
          : h("p", null, h("strong", null, "Esta tentativa já foi entregue."), " Isto acontece quando a entregaste noutro separador. Já não podes alterar as respostas, e as alterações que ainda não tinham sido enviadas não foram guardadas."),
        h("button", { type: "button", class: "ex-btn", onclick: function () { route(); } }, "Ver o resultado"));
      store(OK("active"), null);
    } else if (kind === "expired") {
      box = h("div", { class: "ba-lock", role: "alert" }, h("p", null, h("strong", null, "Esta tentativa expirou por inatividade."), " Já não pode ser alterada."), h("a", { class: "ex-btn", href: "#d=" + encodeURIComponent(subj) }, "Começar outro treino"));
      store(OK("active"), null);
    } else {
      box = h("div", { class: "ba-lock", role: "alert" }, h("p", null, h("strong", null, "Esta tentativa já não existe."), " Pode ter sido apagada ou pertencer a outro visitante."), h("a", { class: "ex-btn", href: "#d=" + encodeURIComponent(subj) }, "Começar outro treino"));
    }
    clear(A.el.lock); A.el.lock.appendChild(box);
    setStatus("error", kind === "delivered" || kind === "timeup" ? "Já entregue" : "Bloqueada");
    say(kind === "timeup" ? "A simulação foi entregue automaticamente no fim do tempo." : kind === "delivered" ? "Esta tentativa já foi entregue. Já não podes alterar." : "Esta tentativa já não pode ser alterada.");
    var b = $("button, a", box); if (b) b.focus();
  }

  /* ---------- terminar e entregar ---------- */
  function finishClick() {
    if (!A || A.locked || A.delivering) return;
    var t = tally(), miss = t.blank + t.partial;
    if (miss > 0) { showConfirm(t); return; }
    deliverNow();
  }
  function showConfirm(t) {
    var host = A.el.confirm, miss = t.blank + t.partial;
    clear(host); host.hidden = false;
    var back = h("button", { type: "button", class: "ex-btn-light", onclick: function () {
      host.hidden = true;
      var first = null;
      A.items.forEach(function (it) { var s = statusOf(it.pos); if (!first && (s === "blank" || s === "partial")) first = it.pos; });
      if (first) gotoQ(first);
    } }, "Voltar às perguntas");
    var ok = h("button", { type: "button", class: "ex-btn", onclick: function () { host.hidden = true; deliverNow(); } }, "Terminar e entregar");
    host.appendChild(h("div", { class: "ba-confirm", role: "alertdialog", "aria-labelledby": "ba-conf-p" },
      h("p", { id: "ba-conf-p", class: "ba-conf-main" }, (miss === 1 ? "Falta 1 resposta." : "Faltam " + miss + " respostas.") + " Depois de entregares, já não podes alterar."),
      t.partial ? h("p", { class: "ex-muted" }, t.partial + " " + pl(t.partial, "pergunta tem só uma parte respondida", "perguntas têm só uma parte respondida") + " (incluída" + (t.partial === 1 ? "" : "s") + " na contagem).") : null,
      t.paper ? h("p", { class: "ex-muted" }, "Respostas em papel: " + t.paper + ", contadas à parte. Avalias" + (t.paper === 1 ? "-a" : "-as") + " depois de entregar.") : null,
      h("div", { class: "ba-row" }, back, ok)));
    back.focus();
    say(miss === 1 ? "Falta 1 resposta." : "Faltam " + miss + " respostas.");
  }

  function freeze(on) {
    A.frozen = on; A.delivering = on;
    A.el.finish.disabled = on;
    if (on) lockControls(A.el.qwrap); else $("button, input, select", A.el.qwrap).forEach(function (c) { c.disabled = c.hasAttribute("data-fixed"); });
    $$("textarea", A.el.qwrap).forEach(function (c) { c.readOnly = on; });
  }
  function deliverNow() {
    if (!A || A.locked) return;
    if (!A.deliverKey) { A.deliverKey = randKey(); }
    A.deliverPending = true; persistNow();
    freeze(true);
    clear(A.el.pending);
    A.el.pending.appendChild(h("p", { class: "ba-pending", role: "status" }, "A entregar…"));
    attemptDeliver();
  }
  /** Guarda o que falta e entrega com a mesma chave. Em falha de rede fica pendente e repete mais tarde. */
  function attemptDeliver() {
    var me = A;
    if (!me || me.locked) return Promise.resolve();
    me.retrying = true;
    return flush().then(function (ok) {
      if (me !== A || me.locked) return null;
      if (!ok) throw new ApiError({ network: true, message: "Há respostas por enviar." });
      return api("state", { query: { attempt: me.id } }).then(function (st) {
        if (st.status === "expired") throw new ApiError({ status: 409, code: "expirada", message: "Esta tentativa expirou por inatividade." });
        // «delivered» (a entrega anterior chegou mesmo ao servidor): repetir com a mesma chave devolve o mesmo resultado
        return api("deliver", { body: { attempt: me.id, deliverKey: me.deliverKey } });
      });
    }).then(function (result) {
      if (!result || me !== A) return;
      var unsent = me.unsentAtDeliver || [];
      me.unsentAtDeliver = null;
      if (unsent.length && result.ownDelivery === false) {
        // entregue noutro separador com alterações deste ainda por enviar: não mostrar como entrega própria nem apagar o texto local
        me.retrying = false; me.deliverPending = false;
        unsent.forEach(function (k) { if (me.recs[k]) me.recs[k].dirty = true; });
        persistNow();
        lockSession(result.deliveredBy === "tempo" ? "timeup" : "delivered");
        return;
      }
      onDelivered(result);
    }).catch(function (e) {
      me.retrying = false;
      if (me !== A) return;
      if (e.network) { showPending(); return; }
      me.deliverPending = false; persistNow();
      if (e.status === 409 && e.code === "expirada") { lockSession("expired"); return; }
      freeze(false);
      clear(me.el.pending);
      me.el.pending.appendChild(h("p", { class: "ba-lock", role: "alert" }, "Não foi possível entregar: " + e.message + " Podes tentar de novo."));
    });
  }
  function showPending() {
    var me = A;
    if (!me) return;
    clear(me.el.pending);
    me.el.pending.appendChild(h("div", { class: "ba-lock", role: "alert" },
      h("p", null, h("strong", null, "Entrega pendente: sem ligação."), " As tuas respostas estão guardadas neste dispositivo. Vamos repetir a entrega automaticamente, com a mesma chave, assim que houver ligação. Nada se perde nem se entrega duas vezes."),
      h("button", { type: "button", class: "ex-btn", onclick: function () { retryDeliver(); } }, "Tentar agora")));
    setStatus("offline", "Entrega pendente");
    if (!me.dt) { me.backoff = Math.min(30000, (me.backoff || 3000) * 1.7); me.dt = setTimeout(function () { me.dt = null; if (me === A) retryDeliver(); }, me.backoff); }
  }
  function retryDeliver() {
    var me = A;
    if (!me || me.locked || me.retrying) return;
    if (!me.frozen) freeze(true);
    clearTimeout(me.dt); me.dt = null;
    clear(me.el.pending);
    me.el.pending.appendChild(h("p", { class: "ba-pending", role: "status" }, "A tentar entregar de novo…"));
    attemptDeliver();
  }
  function onDelivered(result) {
    var id = A.id, subj = A.subject;
    stopSessionKeep();
    store(OK("att:" + id), null);
    var act = jget(OK("active")); if (act && act.id === id) store(OK("active"), null);
    track("treino_entregue", subj);
    replaceHash({ d: subj, a: id });
    viewResult(id, result, { d: subj, a: id });
  }
  function stopSessionKeep() {
    if (!A) return;
    clearTimeout(A.ft); clearTimeout(A.rt); clearTimeout(A.dt); clearTimeout(A.pt); clearInterval(A.tick);
    A = null;
  }

  /* ================= 5. resultado, revisão e histórico ================= */
  var R = null; // resultado/revisão aberto
  var VS = {
    correct: { sym: "✓", txt: "Correta", cls: "ok" },
    wrong: { sym: "✗", txt: "Incorreta", cls: "no" },
    blank: { sym: "–", txt: "Sem resposta", cls: "neutral" },
    pending: { sym: "◷", txt: "Por avaliar", cls: "pend" },
    paper: { sym: "✎", txt: "No papel · por avaliar", cls: "pend" },
    assessed: { sym: "◉", txt: "Autoavaliada", cls: "pend" },
    "void": { sym: "∅", txt: "Anulada", cls: "neutral" }
  };
  var VWORD = { correct: "certa", wrong: "errada", blank: "em branco", "void": "anulada" };
  function verdictOf(it) {
    if (it.eval === "self" && (it.verdict === "pending" || it.verdict === "paper") && it.selfassess && it.selfassess.score !== null && it.selfassess.score !== undefined) return "assessed";
    return it.verdict;
  }
  function needsSelf(it) {
    return it.eval === "self" && (it.verdict === "pending" || it.verdict === "paper") && !(it.selfassess && it.selfassess.score !== null && it.selfassess.score !== undefined);
  }

  function viewResult(id, result, p) {
    var tok = routeTok;
    p = p || {};
    var from = S.from || "resultado"; // «historico» quando se reabre pelo histórico; recarregar a página conta como resultado
    S.from = "";
    S.signup = null;
    setView(loading("A carregar o resultado…"));
    api("review", { query: { attempt: id } }).then(function (rv) {
      if (tok !== routeTok) return;
      R = { id: id, subject: p.d || "", result: rv.result || result, items: rv.items || [], selfEstimate: rv.selfEstimate || 0, filter: "all", cur: 0, tracked: false, program: rv.program || null, scope: rv.scope || null, sim: rv.simulation || null, retif: rv.retification || null };
      R.unsent = !!p.unsent;
      if (!R.subject) { var a = jget(OK("active")); R.subject = a && a.subject || ""; }
      return loadSignup(from, R.subject).then(function () { if (tok === routeTok) renderResult(); });
    }).catch(function (e) {
      if (tok !== routeTok) return;
      if (result) {
        // a revisão falhou mas a entrega foi feita: mostra o resumo possível
        R = { id: id, subject: p.d || "", result: result, items: [], selfEstimate: 0, filter: "all", cur: 0, tracked: false };
        renderResult(e);
        return;
      }
      errorView(e, function () { viewResult(id, result, p); });
    });
  }

  function recomputeSelf() {
    var s = 0;
    R.items.forEach(function (it) { if (it.selfassess && it.selfassess.score !== null && it.selfassess.score !== undefined) s += Number(it.selfassess.score); });
    R.selfEstimate = num(s);
  }
  function renderResult(softErr) {
    var r = R.result, c = r.counts || {}, items = R.items;
    var autoTotal = 0, ok = 0, bad = 0, blankA = 0;
    items.forEach(function (it) {
      if (it.eval === "self" || it.verdict === "void") return;
      autoTotal++;
      if (it.verdict === "correct") ok++; else if (it.verdict === "wrong") bad++; else blankA++;
    });
    if (!items.length) { autoTotal = (c.correct || 0) + (c.wrong || 0); ok = c.correct || 0; bad = c.wrong || 0; }
    var pend = (c.pending || 0) + (c.paper || 0);
    var todo = items.filter(needsSelf).length;
    var pts = r.points || {};
    var box = h("section", { class: "ba-panel ba-result" },
      h("p", { class: "ba-kicker" }, subjectName(R.subject) + " · " + (R.result && R.result.simulation ? "Simulação" : "Resultado") + (R.program ? " · " + progLabel(R.program) : "")),
      h("h2", null, R.result && R.result.simulation ? "Simulação entregue" : autoTotal > 0 ? "Acertaste " + ok + " de " + autoTotal : "Treino entregue"),
      retifNotice(R.retif),
      R.unsent ? h("p", { class: "ex-note ba-unsent", role: "status" }, "Havia alterações guardadas neste dispositivo que podem não ter chegado ao servidor antes da entrega. Essas alterações não contam neste resultado.") : null,
      autoTotal > 0 ? h("p", { class: "ba-big-sub" }, Math.round(100 * ok / autoTotal) + "% nas perguntas de correção automática" + (pend ? ", sem contar " + (pend === 1 ? "a que está por avaliar" : "as " + pend + " por avaliar") : "") + ".") : null,
      h("ul", { class: "ba-facts" },
        h("li", null, h("span", { class: "ba-sym ok", "aria-hidden": "true" }, "✓"), " " + ok + " " + pl(ok, "certa", "certas")),
        h("li", null, h("span", { class: "ba-sym no", "aria-hidden": "true" }, "✗"), " " + bad + " " + pl(bad, "errada", "erradas")),
        h("li", null, h("span", { class: "ba-sym neutral", "aria-hidden": "true" }, "–"), " " + (c.blank || 0) + " em branco"),
        pend ? h("li", null, h("span", { class: "ba-sym pend", "aria-hidden": "true" }, "◷"), " " + pend + " por avaliar (escrita ou papel)") : null,
        c["void"] > 0 ? h("li", null, h("span", { class: "ba-sym neutral", "aria-hidden": "true" }, "∅"), " " + c["void"] + " " + pl(c["void"], "pergunta anulada pela retificação, não conta", "perguntas anuladas pela retificação, não contam")) : null),
      typeof pts.auto_max === "number" && pts.auto_max > 0 ? h("p", null, "Pontos nas perguntas de correção automática: " + String(pts.auto_scored).replace(".", ",") + " de " + String(pts.auto_max).replace(".", ",") + ".") : null,
      r.simulation ? simResult(r.simulation, items, !!(S.autoIds && S.autoIds[R.id])) : null,
      r.final && !r.simulation ? h("p", null, h("strong", null, "Pontuação final: " + String(r.final.score).replace(".", ",") + " de " + String(r.final.max).replace(".", ",") + " pontos.")) :
        r.simulation ? null : h("p", { class: "ex-note" }, "Ainda não há nota final: há respostas por avaliar. Avalia-as comparando com os critérios; a correção automática não as conta como erros."),
      R.selfEstimate > 0 || items.some(function (it) { return it.selfassess && it.selfassess.score !== null && it.selfassess.score !== undefined; }) ?
        h("p", null, "Estimativa da tua autoavaliação: " + String(R.selfEstimate).replace(".", ",") + " pontos. É uma estimativa tua, à parte da correção automática.") : null,
      r.duration ? h("p", { class: "ex-muted" }, "Tempo: " + fmtDur(r.duration) + ".") : null,
      softErr ? h("p", { class: "ex-note", role: "alert" }, "A revisão detalhada não carregou: " + softErr.message) : null,
      h("div", { class: "ba-row" },
        items.length ? h("button", { type: "button", class: "ex-btn", onclick: function () { R.filter = "all"; R.cur = 0; renderReview(); } }, "Rever as respostas") : null,
        bad > 0 ? h("button", { type: "button", class: "ex-btn-light", onclick: function () { R.filter = "erros"; R.cur = 0; renderReview(); } }, "Rever " + (bad === 1 ? "o erro" : "os " + bad + " erros")) : null,
        todo > 0 ? h("button", { type: "button", class: "ex-btn-light", onclick: function () { R.filter = "avaliar"; R.cur = 0; renderReview(); } }, todo === 1 ? "Avaliar a que está por avaliar" : "Avaliar as " + todo + " por avaliar") : null,
        R.subject ? h("a", { class: "ex-btn-light", href: "#d=" + encodeURIComponent(R.subject) }, "Outro treino") : null),
      h("p", { class: "ba-links" }, h("a", { href: "#x=hist" }, "O meu histórico"), contaLink("Guardar e continuar noutro dispositivo")));
    var nextHost = h("div", { class: "ba-next" }), signupHost = h("div", { class: "ba-signuphost" });
    box.appendChild(nextHost);
    box.appendChild(signupHost);
    placeAd(box, "resultado");
    setView(box);
    var perf = autoTotal >= 4 ? (ok / autoTotal < 0.5 ? "low" : ok / autoTotal >= 0.8 ? "high" : "mid") : "mid";
    var rtok = routeTok;
    // primeiro a recomendação do próximo treino, depois (só depois) o convite da inscrição
    showNext(nextHost, R.subject, rtok, R.program, R.scope).then(function () { if (rtok === routeTok) showSignup(signupHost, perf); });
  }
  /** «O que treinar a seguir»: usa a recomendação do servidor; se falhar, não mostra nada. */
  function showNext(host, sid, rtok, prog, scope) {
    if (!sid) return Promise.resolve();
    var q = { subject: sid };
    if (prog && /^\d{4}$/.test(String(prog.year))) { q.scope = "programa"; q.year = prog.year; } // treino de um programa: segue esse programa
    else if (scope === "livre") q.scope = "livre"; // treino em estudo livre: continua em estudo livre
    return api("recommend", { query: q }).then(function (rec) {
      if (rtok !== routeTok || !rec || !host.isConnected) return;
      if (rec.kind === "continuar" && rec.attempt) {
        host.appendChild(h("section", { class: "ba-nextbox", "aria-labelledby": "ba-next-h" },
          h("h3", { class: "ba-h3", id: "ba-next-h" }, "O que treinar a seguir"),
          h("p", null, rec.reason || "Tens um treino por acabar."),
          h("div", { class: "ba-row" }, h("a", { class: "ex-btn", href: "#d=" + encodeURIComponent(sid) + "&a=" + encodeURIComponent(rec.attempt) }, "Continuar o treino"))));
        return;
      }
      if (!rec.request) return;
      var msg = h("div", { class: "ba-msg", role: "alert" }), btn;
      var shortHost = h("div", { class: "ba-shorthost" });
      var ctx = { msg: msg, shortHost: shortHost, sid: sid };
      btn = h("button", { type: "button", class: "ex-btn", onclick: function () { begin(Object.assign({}, rec.request, { subject: sid }), btn, ctx); } }, "Começar o próximo treino");
      host.appendChild(h("section", { class: "ba-nextbox", "aria-labelledby": "ba-next-h" },
        h("h3", { class: "ba-h3", id: "ba-next-h" }, "O que treinar a seguir"),
        h("p", null, rec.reason || "Um treino misto para continuares."), h("div", { class: "ba-row" }, btn), msg, shortHost));
    }).catch(noop);
  }
  /** Convite da inscrição (Da Vinci): depois do resultado, adaptado ao desempenho, sem nota, respostas, tema nem identificadores no URL. */
  var SIGNUP_MSG = {
    low: "Queres praticar este tema com um professor?",
    high: "Queres trabalhar perguntas de desenvolvimento com um professor?",
    mid: "Queres uma ajuda extra com um professor?"
  };
  function showSignup(host, perf) {
    var sg = S.signup;
    if (!host.isConnected || !sg || !sg.enabled || !sg.href || store("signup_off") === "1") return;
    var off = h("button", { type: "button", class: "ex-btn-light ba-sm", onclick: function () {
      store("signup_off", "1"); clear(host); say("Não vamos voltar a mostrar este convite neste dispositivo.");
    } }, "Não mostrar mais");
    host.appendChild(h("aside", { class: "ba-signup", "aria-label": "Explicações com um professor" },
      h("p", { class: "ba-signup-t" }, SIGNUP_MSG[perf] || SIGNUP_MSG.mid),
      h("div", { class: "ba-row" },
        h("a", { class: "ex-btn-light", href: sg.href, rel: "noopener", onclick: function () { track("inscricao_clique", R.subject); } }, sg.label || "Conhecer as explicações"), off)));
    track("inscricao_vista", R.subject); // o servidor conta 1 por sessão, disciplina e dia (taxa de cliques = cliques / vistas)
  }
  /** Aviso de retificação (C15) no resultado: data, perguntas afetadas e resultado antes e agora. */
  /* Resumo de um lado da retificação, na forma enviada pelo servidor: {counts, final, simulation}. Simulação: pontos.
     Treino: acertos nas perguntas corrigidas automaticamente (as mesmas de «Acertaste X de Y»; as anuladas não contam). */
  function resumeOf(x) {
    if (!x || typeof x !== "object") return "";
    var sm = x.simulation;
    if (sm && typeof sm.earned === "number" && typeof sm.max === "number") return sm.max > 0 ? fmtNum(sm.earned) + " de " + fmtNum(sm.max) + " pontos" : "sem nota (tudo anulado)";
    var c = x.counts;
    if (!c || typeof c.correct !== "number") return "";
    var auto = (R.items || []).filter(function (it) { return it.eval !== "self"; }).length;
    var t = auto - (c.void || 0);
    return t > 0 ? c.correct + " de " + t : "";
  }
  function fmtNum(v) { return String(Math.round(v * 10) / 10).replace(".", ","); }
  function retifNotice(rt) {
    if (!rt || !rt.at) return null;
    var n = Array.isArray(rt.items) ? rt.items.length : 0, a = resumeOf(rt.before), b = resumeOf(rt.after);
    return h("div", { class: "ex-note ba-retif", role: "note" },
      h("strong", null, "Correção retificada a " + fmtDMY(rt.at) + "."),
      " " + (n ? n + " " + pl(n, "pergunta mudou", "perguntas mudaram") + " de resultado. " : "") + (a && b ? "Antes: " + a + ". Agora: " + b + ". " : "") + "O resultado foi atualizado.");
  }
  function retifItemText(rf) {
    var t = "A correção desta pergunta foi retificada a " + fmtDMY(rf.at) + ". ";
    if (rf.to === "void") t += "A pergunta foi anulada e deixou de contar.";
    else if (rf.from === "void") t += "A pergunta deixou de estar anulada e passou a contar como " + (VWORD[rf.to] || rf.to) + ".";
    else t += "A tua resposta passou de " + (VWORD[rf.from] || rf.from) + " a " + (VWORD[rf.to] || rf.to) + ".";
    return t + " O resultado foi atualizado.";
  }

  /* ---------- publicidade preparada (desligada por omissão) ----------
     A configuração chega pelo mesmo caminho da inscrição: a resposta de «signup» pode trazer ads {enabled, slots:{resultado,
     historico, progresso}:{height}}. Só com enabled === true, só no resultado, no histórico e no progresso (nunca na sessão) e só
     se o operador definiu window.BA_AD_RENDER(el, slot). O espaço tem altura fixa antes de carregar (não desloca o conteúdo) e
     fica sempre depois do conteúdo. Sem o gancho, ou sem largura, o espaço é omitido. Nada do aluno é passado ao gancho. */
  function placeAd(parent, slot) {
    var ads = S.signup && S.signup.ads;
    if (A || !ads || ads.enabled !== true || typeof window.BA_AD_RENDER !== "function") return null;
    var cfg = ads.slots ? ads.slots[slot] : {};
    if (!cfg) return null;
    var height = Math.max(90, Math.min(600, Number(cfg.height) || 250));
    if (root.clientWidth && root.clientWidth < 300) return null;
    var fill = h("div", { class: "ba-ad-fill", style: "height:" + height + "px" });
    var node = h("aside", { class: "ba-ad", "data-slot": slot, "aria-label": "Publicidade" }, h("p", { class: "ba-ad-l" }, "Publicidade"), fill);
    parent.appendChild(node);
    setTimeout(function () {
      if (!node.isConnected || A) return;
      try { if (window.BA_AD_RENDER(fill, slot) === false) node.hidden = true; } catch (e) { node.hidden = true; }
    }, 30);
    return node;
  }
  /** Resultado da simulação: pontos, pendentes, escolha e melhores N aplicados; 0–20 só sem pendentes. */
  function simResult(sm, items, auto) {
    function posOf(sid) { var p = null; (items || []).forEach(function (it) { if (it.slot && it.slot.id === sid) p = it.pos; }); return p === null ? sid : "pergunta " + p; }
    function posList(ids) { return (ids || []).map(posOf).join(", ") || "nenhuma"; }
    var pend = Number(sm.pendingPoints) || 0, out = h("div", { class: "ba-simresult" });
    out.appendChild(h("p", null, h("strong", null, "Pontos: " + String(sm.earned).replace(".", ",") + " de " + String(sm.max).replace(".", ",") + ".")));
    if (pend > 0) {
      out.appendChild(h("p", { class: "ex-note" }, ptsText(pend) + " ainda por avaliar. Avalia as respostas escritas ou em papel (ou volta a avaliar as que marcaste «Não consigo avaliar»): a classificação de 0 a " + String(sm.scaleMax).replace(".", ",") +
        " só aparece quando todas estiverem avaliadas."));
    } else if (sm.scaled !== null && sm.scaled !== undefined) {
      out.appendChild(h("p", null, h("strong", null, "Classificação: " + String(sm.scaled).replace(".", ",") + " (de 0 a " + String(sm.scaleMax).replace(".", ",") + ").")));
    }
    (sm.chooseApplied || []).forEach(function (c) {
      out.appendChild(h("p", { class: "ex-muted ba-sm" }, "Grupo com escolha (" + c.group + ", responde a " + c.choose + "): contam " + posList(c.counted) + "; ignoradas: " + posList(c.ignored) + "."));
    });
    if (sm.bestOfApplied) out.appendChild(h("p", { class: "ex-muted ba-sm" }, "Melhores " + sm.bestOfApplied.count + ": contam " + posList(sm.bestOfApplied.counted) + "; ignoradas: " + posList(sm.bestOfApplied.ignored) + "."));
    var cant = (items || []).some(function (it) { return it.selfassess && it.selfassess.cant && (it.selfassess.score === null || it.selfassess.score === undefined); });
    if (cant) out.appendChild(h("p", { class: "ex-note" }, "Há respostas que não conseguiste avaliar; a classificação final só aparece quando todas estiverem avaliadas. Podes voltar a avaliá-las na revisão."));
    if (sm.autoDelivered || auto) out.appendChild(h("p", { class: "ex-note" }, "A prova foi entregue automaticamente quando o tempo (com a tolerância) terminou, com as respostas que estavam guardadas."));
    return out;
  }
  /** Configuração da inscrição (e da publicidade): seguem a origem e a disciplina, nunca nota, respostas, tema nem identificadores.
      Uma ligação por origem e disciplina; S.signup é a da vista aberta. Uma falha não fica guardada: a vista seguinte tenta de novo. */
  function loadSignup(origin, sid) {
    var k = origin + "|" + (sid || ""), tok = routeTok, q = { origin: origin };
    if (sid) q.subject = sid;
    S.signup = S.signups[k] || null;
    if (S.signup) return Promise.resolve(S.signup);
    return api("signup", { query: q }).then(function (r) { S.signups[k] = r; setAccounts(r); if (tok === routeTok) S.signup = r; return r; }).catch(function () { return null; });
  }

  /* ---------- revisão ---------- */
  function filtered() {
    return R.items.filter(function (it) {
      if (R.filter === "erros") return it.verdict === "wrong";
      if (R.filter === "avaliar") return needsSelf(it);
      return true;
    });
  }
  function renderReview() {
    if (!R.tracked) { R.tracked = true; track("revisao_aberta", R.subject); }
    var list = filtered();
    var nErr = R.items.filter(function (it) { return it.verdict === "wrong"; }).length;
    var nAv = R.items.filter(needsSelf).length;
    var host = h("div", { class: "ba-rqhost", "aria-live": "polite" });
    var cur = null;
    list.forEach(function (it) { if (it.pos === R.cur) cur = it; });
    if (!cur && list.length) { cur = list[0]; R.cur = cur.pos; }
    function pill(key, label, n) {
      return h("button", { type: "button", class: "ex-pill", "aria-pressed": String(R.filter === key), onclick: function () { R.filter = key; R.cur = 0; renderReview(); } }, label + " ", h("small", null, String(n)));
    }
    var strip = h("ol", { class: "ba-navlist ba-rnav" }, list.map(function (it) {
      var v = verdictOf(it), vs = VS[v] || VS.blank;
      return h("li", null, h("button", { type: "button", class: "ba-navbtn ba-rbtn is-" + vs.cls, "data-pos": String(it.pos), "aria-label": "Pergunta " + it.pos + ": " + vs.txt, "aria-current": it.pos === R.cur ? "true" : null,
        onclick: function () { R.cur = it.pos; renderReview(true); } },
        h("span", { class: "ba-nn" }, String(it.pos)), h("span", { class: "ba-ns", "aria-hidden": "true" }, vs.sym)));
    }));
    var box = h("section", { class: "ba-panel ba-review" },
      h("div", { class: "ba-rtop" },
        h("h2", null, "Revisão · " + subjectName(R.subject)),
        h("button", { type: "button", class: "ex-btn-light", onclick: function () { renderResult(); } }, "← Resultado")),
      h("div", { class: "ex-pills ba-filters", role: "group", "aria-label": "Filtrar perguntas" },
        pill("all", "Todas", R.items.length), pill("erros", "Só erros", nErr), pill("avaliar", "Por avaliar", nAv)),
      h("p", { class: "ba-legend ex-muted" }, "✓ correta · ✗ incorreta · – sem resposta · ◷ ✎ por avaliar · ◉ autoavaliada"),
      list.length ? h("nav", { "aria-label": "Perguntas da revisão" }, strip) : h("p", { class: "ex-note" }, R.filter === "erros" ? "Não tens erros nesta tentativa." : "Não há perguntas por avaliar."),
      host);
    if (cur) {
      host.appendChild(buildReviewItem(cur, list));
    }
    setView(box, { focus: false, keepScroll: false });
    var h3 = $("h3", box); if (h3) { h3.setAttribute("tabindex", "-1"); try { h3.focus({ preventScroll: true }); } catch (e) { /* ignorar */ } }
    typeset(box);
  }

  function badge(cls, sym, txt) { return h("span", { class: "ba-badge is-" + cls }, h("span", { "aria-hidden": "true" }, sym + " "), txt); }
  function reviewOptions(opts, sel, key, label) {
    var ol = h("ol", { class: "ex-opts ba-ro", "aria-label": label || "Opções" });
    opts.forEach(function (o) {
      var isSel = sel.indexOf(o.l) >= 0, isKey = key.indexOf(o.l) >= 0, bd = [];
      if (isSel && isKey) bd.push(badge("ok", "✓", "A tua resposta, certa"));
      else if (isSel) bd.push(badge("no", "✗", "A tua resposta"));
      else if (isKey) bd.push(badge("ok", "✓", "Resposta certa"));
      ol.appendChild(h("li", null, h("div", { class: "ex-opt" + (isKey ? " is-key" : "") + (isSel && !isKey ? " is-wrong" : "") + (isSel ? " is-chosen" : "") },
        h("span", { class: "ex-l" }, o.l), h("span", { class: "ex-otext", html: o.html }), bd.length ? h("span", { class: "ba-badges" }, bd) : null)));
    });
    return ol;
  }
  /** Resposta(s) aceite(s) de uma regra numérica, para a revisão. */
  function numRef(rule) {
    if (!rule || !Array.isArray(rule.answers)) return h("span");
    var txt = rule.answers.map(function (x) { return String(x.value).replace(".", ",") + (x.unit ? " " + x.unit : ""); }).join(" ou ");
    var extra = [];
    if (rule.tolerance && (rule.tolerance.abs || rule.tolerance.rel)) extra.push("tolerância " + (rule.tolerance.abs ? "± " + String(rule.tolerance.abs).replace(".", ",") : "") + (rule.tolerance.rel ? " " + (rule.tolerance.rel * 100) + " %" : ""));
    if (rule.rounding && rule.rounding.required) extra.push("arredondamento: " + rule.rounding.digits + (rule.rounding.mode === "sig" ? " algarismos significativos" : " casas decimais"));
    return h("p", null, badge("ok", "✓", "Resposta aceite: " + txt + (extra.length ? " (" + extra.join("; ") + ")" : "")));
  }
  function reviewAnswer(it) {
    var ui = it.ui || {}, a = it.answer || { kind: "blank" }, key = it.key || {}, out = h("div", { class: "ba-yours" });
    if (it.eval === "choice" && ui.parts) {
      var sel = a.kind === "parts" && a.sel ? a.sel : {}, kp = key.parts || {};
      ui.parts.forEach(function (pt) {
        out.appendChild(h("div", { class: "ex-part" }, h("div", { class: "ex-part-n" }, h("b", null, pt.n + "."), pt.stem ? h("div", { class: "ex-part-stem", html: pt.stem }) : null),
          reviewOptions(pt.options || [], sel[pt.n] || [], (kp[pt.n] || []).map(String), "Alínea " + pt.n)));
      });
    } else if (it.eval === "choice") {
      out.appendChild(reviewOptions(ui.options || [], a.kind === "choice" && a.sel ? a.sel : [], (key.answer || []).map(String)));
    } else if (it.eval === "tf" || it.eval === "pairs") {
      var map = (a.kind === "tf" || a.kind === "pairs") && a.map ? a.map : {}, km = key.answer || {};
      var rows = it.eval === "tf" ? (ui.statements || []).map(function (s) { return { id: s.l, html: s.html }; }) : (ui.slots || []).map(function (s) { return { id: s.id, html: s.html }; });
      if (it.eval === "pairs") out.appendChild(h("ol", { class: "ex-colb" }, (ui.values || []).map(function (v) { return h("li", null, h("span", { class: "ex-l" }, v.l), h("span", { class: "ex-otext", html: v.html })); })));
      rows.forEach(function (r) {
        var mine = map[r.id], right = km[r.id], good = mine && String(mine).toUpperCase() === String(right).toUpperCase();
        out.appendChild(h("div", { class: "ex-part ba-rrow" }, h("div", { class: "ex-part-n" }, h("b", null, r.id + (it.eval === "tf" ? "." : "")), r.html ? h("div", { class: "ex-part-stem", html: r.html }) : null),
          h("div", { class: "ba-cmp" },
            mine ? badge(good ? "ok" : "no", good ? "✓" : "✗", "A tua resposta: " + mine) : badge("neutral", "–", "Sem resposta"),
            !good ? badge("ok", "✓", "Resposta certa: " + (right === undefined ? "?" : right)) : null)));
      });
    } else if (it.eval === "numeric") {
      out.appendChild(h("p", { class: "ba-lab" }, "A tua resposta (número)"));
      out.appendChild(h("div", { class: "ba-yourtext ba-yournum" }, a.kind === "numeric" && String(a.text || "").trim() ? String(a.text) : "Sem resposta"));
      out.appendChild(numRef(key.numeric));
    } else if (it.eval === "order") {
      var seq = a.kind === "order" && a.seq ? a.seq : [], ks = (key.answer || []).map(String);
      out.appendChild(h("p", null, h("strong", null, "A tua ordem: "), seq.length ? seq.join(" → ") : "sem resposta"));
      out.appendChild(h("p", null, badge("ok", "✓", "Ordem certa: " + ks.join(" → "))));
      out.appendChild(h("ol", { class: "ex-opts ba-ro" }, (ui.items || []).map(function (o) {
        return h("li", null, h("div", { class: "ex-opt" }, h("span", { class: "ex-l" }, o.l), h("span", { class: "ex-otext", html: o.html })));
      })));
    } else {
      if (key.numeric) out.appendChild(numRef(key.numeric));
      if (it.textExpired) out.appendChild(h("p", { class: "ex-note" }, it.message || "O texto desta resposta foi eliminado ao fim de 90 dias. O teu progresso continua disponível."));
      else if (a.kind === "text") {
        out.appendChild(h("p", { class: "ba-lab" }, "A tua resposta (entregue)"));
        out.appendChild(h("div", { class: "ba-yourtext" }, String(a.text || "")));
      } else if (a.kind === "paper") out.appendChild(h("p", null, h("strong", null, "✎ Resolveste esta pergunta no papel."), " Compara o teu caderno com o critério abaixo."));
      else out.appendChild(h("p", { class: "ex-muted" }, "Não deste resposta a esta pergunta."));
      if (ui.options && ui.options.length) out.appendChild(h("ol", { class: "ex-colb" }, ui.options.map(function (o) { return h("li", null, h("span", { class: "ex-l" }, o.l), h("span", { class: "ex-otext", html: o.html })); })));
    }
    return out;
  }

  function buildReviewItem(it, list) {
    var N = R.items.length, v = verdictOf(it), vs = VS[v] || VS.blank;
    var sec = h("section", { class: "ba-rq", "aria-labelledby": "ba-rq-h" });
    var sa = it.selfassess;
    sec.appendChild(h("div", { class: "ba-qhead" },
      h("h3", { id: "ba-rq-h", tabindex: "-1" }, "Pergunta " + it.pos + " de " + N),
      h("span", { class: "ba-pts" }, ptsText(it.points))));
    sec.appendChild(h("p", { class: "ba-verdict is-" + vs.cls }, h("span", { class: "ba-vsym", "aria-hidden": "true" }, vs.sym), " ", h("strong", null, vs.txt),
      it.detail ? " · " + it.detail : "",
      v === "assessed" ? " · " + String(sa.score).replace(".", ",") + " de " + String(num(it.points)).replace(".", ",") + " pontos (estimativa tua)" : "",
      sa && sa.cant ? " · marcaste «Não consigo avaliar»" : ""));
    if (it.difficulty && it.difficulty.text) sec.appendChild(h("p", { class: "ex-muted ba-diffline" }, h("strong", null, levelName(it.difficulty.level) + ": "), it.difficulty.text));
    if (it.slot && it.slot.groupLabel) sec.appendChild(h("p", { class: "ex-muted ba-sm" }, it.slot.groupLabel + " · cotação " + ptsText(it.slot.points)));
    if (it.retified && it.retified.at) sec.appendChild(h("p", { class: "ex-note ba-retif", role: "note" }, retifItemText(it.retified)));
    if (it.revChanged) sec.appendChild(h("p", { class: "ex-note" }, "O critério desta pergunta foi atualizado depois de a entregares. A tua correção automática manteve a versão em que respondeste."));
    // enunciado
    var tmp = h("div", { html: it.html || "" }), doc = h("div", { class: "ba-doc" }), stmt = h("div", { class: "ba-stmt" }), found = false;
    Array.prototype.slice.call(tmp.childNodes).forEach(function (n) {
      if (n.nodeType === 1 && n.classList.contains("ex-statement")) { stmt.appendChild(n); found = true; } else doc.appendChild(n);
    });
    if (!found) while (doc.firstChild) stmt.appendChild(doc.firstChild);
    $$("img", doc).forEach(function (img) {
      var open = function (e) { e.preventDefault(); zoomFigure(img.currentSrc || img.src, img.alt, img); };
      img.setAttribute("tabindex", "0"); img.setAttribute("role", "button"); img.classList.add("ba-zoomable"); img.setAttribute("aria-label", "Ampliar figura" + (img.alt ? ": " + img.alt : ""));
      img.addEventListener("click", open); img.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") open(e); });
    });
    sec.appendChild(h("div", { class: "ba-qgrid" + (doc.children.length ? " has-doc" : "") }, doc.children.length ? doc : null, h("div", { class: "ba-main" }, stmt, reviewAnswer(it))));
    // solução e critério
    var sol = h("div", { class: "ba-solution" });
    sol.appendChild(h("h4", null, "Solução"));
    if (it.solutionHtml) sol.appendChild(h("div", { html: it.solutionHtml })); else sol.appendChild(h("p", { class: "ex-muted" }, "Não há uma solução escrita para esta pergunta."));
    if (it.criterionHtml && String(it.criterionHtml).replace(/<[^>]+>/g, "").trim()) {
      sol.appendChild(h("details", { class: "ex-cota", open: true }, h("summary", null, "Critério de classificação"), h("div", { class: "ex-crit", html: it.criterionHtml })));
    } else if (it.eval !== "self") {
      sol.appendChild(h("p", { class: "ex-note" }, "Para esta pergunta só existe a chave: o critério identifica a opção certa, sem justificar a escolha."));
    }
    sec.appendChild(sol);
    // origem
    var src = it.source && it.source.url ? it.source : (it.paper && it.paper.url ? { url: it.paper.url, label: it.paper.label } : null);
    if (src) sec.appendChild(h("p", { class: "ba-origin" }, "Origem: ", h("a", { href: src.url }, src.label || "ver a pergunta na página pública"), " (abre a pergunta com a solução completa)."));
    // autoavaliação (ficha separada)
    if (it.eval === "self" && (it.verdict === "pending" || it.verdict === "paper")) sec.appendChild(buildSelfForm(it));
    // comunicar problema
    sec.appendChild(buildReport(it));
    // navegação
    var i = list.indexOf(it);
    sec.appendChild(h("div", { class: "ba-foot" },
      h("button", { type: "button", class: "ex-btn-light", disabled: i <= 0, onclick: function () { R.cur = list[i - 1].pos; renderReview(); } }, "← Anterior"),
      h("button", { type: "button", class: "ex-btn-light", disabled: i >= list.length - 1, onclick: function () { R.cur = list[i + 1].pos; renderReview(); } }, "Seguinte →")));
    return sec;
  }

  function buildSelfForm(it) {
    var sa = it.selfassess, max = num(it.points);
    var inp = h("input", { type: "number", id: "ba-sa-" + it.pos, class: "ba-num", min: "0", max: String(max), step: "0.5", inputmode: "decimal", value: sa && sa.score !== null && sa.score !== undefined ? String(sa.score) : "" });
    var stat = h("p", { class: "ba-sm ex-muted", "aria-live": "polite" }, sa && sa.cant ? "Marcaste «Não consigo avaliar». Podes voltar mais tarde." : sa && sa.score !== null && sa.score !== undefined ? "Guardado: " + String(sa.score).replace(".", ",") + " de " + String(max).replace(".", ",") + " pontos." : "");
    function save(body, btn) {
      setBusy(btn, true, "A guardar…");
      body.attempt = R.id; body.pos = it.pos;
      api("selfassess", { body: body }).then(function (r) {
        it.selfassess = { score: r.score, cant: !!r.cant };
        recomputeSelf();
        say(r.cant ? "Marcado como «Não consigo avaliar»." : "Autoavaliação guardada: " + r.score + " pontos.");
        R.cur = it.pos;
        if (R.result && R.result.simulation) {
          api("review", { query: { attempt: R.id } }).then(function (rv) { if (rv && rv.result) R.result = rv.result; }).catch(noop).then(function () { renderReview(); });
        } else renderReview();
      }).catch(function (e) { setBusy(btn, false); stat.textContent = e.message; });
    }
    var saveBtn = h("button", { type: "button", class: "ex-btn", onclick: function () {
      var s = inp.value.trim().replace(",", ".");
      if (s === "" || isNaN(Number(s))) { stat.textContent = "Indica a pontuação, de 0 a " + String(max).replace(".", ",") + ", ou escolhe «Não consigo avaliar»."; inp.focus(); return; }
      var n = Number(s);
      if (n < 0 || n > max) { stat.textContent = "A pontuação tem de estar entre 0 e " + String(max).replace(".", ",") + "."; inp.focus(); return; }
      save({ score: n }, saveBtn);
    } }, "Guardar autoavaliação");
    var cantBtn = h("button", { type: "button", class: "ex-btn-light", onclick: function () { save({ cant: true }, cantBtn); } }, "Não consigo avaliar");
    return h("div", { class: "ba-self" },
      h("h4", null, "Autoavaliação"),
      h("p", { class: "ex-muted" }, "Compara a tua resposta (ou o teu caderno) com o critério e regista a pontuação que atribuis. Esta ficha é à parte: não altera a resposta que entregaste."),
      h("div", { class: "ba-row" }, h("label", { for: "ba-sa-" + it.pos }, "Pontuação (0 a " + String(max).replace(".", ",") + ")"), inp, saveBtn, cantBtn),
      stat);
  }

  var CATS = [
    ["enunciado_incompleto", "Enunciado incompleto"], ["figura_em_falta", "Figura em falta ou ilegível"], ["formatacao", "Problema de formatação"],
    ["tema", "Tema errado"], ["chave", "Chave incorreta"], ["criterios", "Critérios incorretos"], ["outro", "Outro problema"]
  ];
  function buildReport(it) {
    var host = h("div", { class: "ba-report" });
    var open = h("button", { type: "button", class: "ex-btn-light ba-sm", "aria-expanded": "false", onclick: function () { toggle(); } }, "Comunicar problema");
    host.appendChild(open);
    var form = null;
    function toggle() {
      if (form) { host.removeChild(form); form = null; open.setAttribute("aria-expanded", "false"); return; }
      var sel = h("select", { id: "ba-rc-" + it.pos, class: "ba-select" }, CATS.map(function (c) { return h("option", { value: c[0] }, c[1]); }));
      var com = h("textarea", { class: "ba-ta ba-rcom", rows: "3", maxlength: "500", "aria-label": "Comentário (opcional)" });
      var msg = h("p", { class: "ba-sm", role: "status" });
      var send = h("button", { type: "button", class: "ex-btn", onclick: function () {
        setBusy(send, true, "A enviar…");
        api("report", { body: { itemId: it.id, v: it.v, category: sel.value, comment: com.value.trim(), page: location.pathname } }).then(function () {
          msg.textContent = "Obrigado por avisares. A comunicação ficou registada.";
          send.hidden = true; sel.disabled = true; com.readOnly = true;
        }).catch(function (e) { setBusy(send, false); msg.textContent = isUnavailable(e) ? "Comunicar problemas ainda não está disponível." : e.message; });
      } }, "Enviar");
      form = h("div", { class: "ba-reportform" },
        h("label", { for: "ba-rc-" + it.pos }, "O que se passa?"), sel,
        h("label", null, "Comentário (opcional). Não escrevas dados pessoais nem a tua resposta.", com),
        h("div", { class: "ba-row" }, send, h("button", { type: "button", class: "ex-btn-light", onclick: toggle }, "Fechar")), msg);
      host.appendChild(form); open.setAttribute("aria-expanded", "true"); sel.focus();
    }
    return host;
  }

  /* ---------- histórico ---------- */
  function retifChanges(c) {
    var n = Array.isArray(c) ? c.length : Number(c) || 0;
    return n ? n + " " + pl(n, "pergunta mudou", "perguntas mudaram") + " de resultado. " : "";
  }
  var MODES = { treino: "Treino misto", tema: "Por tema", erros: "Erros", novas: "Perguntas novas", guardadas: "Guardadas", prova: "Prova", simulacao: "Simulação" };
  var STAT = { in_progress: "Em curso", delivered: "Entregue", expired: "Expirado" };
  function viewHistory(p, tok) {
    setView(loading("A carregar o histórico…"));
    Promise.all([api("history"), loadSubjects().catch(function () { return []; }), loadSignup("historico")]).then(function (rs) {
      if (tok !== routeTok) return;
      var list = rs[0].attempts || [];
      var box = h("section", { class: "ba-panel ba-history" }, h("h2", null, "O meu histórico"),
        h("p", { class: "ex-muted" }, "Os treinos feitos neste dispositivo. O texto das respostas escritas fica guardado 90 dias depois da entrega; o progresso continua."));
      if (!list.length) box.appendChild(h("p", { class: "ex-note" }, "Ainda não fizeste nenhum treino neste dispositivo."));
      box.appendChild(h("ul", { class: "ba-hist" }, list.map(function (a) {
        var c = a.counts, pend = c ? (c.pending || 0) + (c.paper || 0) : 0;
        return h("li", { class: "ba-histitem" },
          h("div", null,
            h("strong", null, subjectName(a.subject)), " · " + (MODES[a.mode] || a.mode) + (a.program ? " · " + progLabel(a.program) : "") + " · " + (STAT[a.status] || a.status),
            h("div", { class: "ex-muted" }, fmtDate(a.deliveredAt || a.createdAt, true) + " · " + a.items + " " + pl(a.items, "pergunta", "perguntas")),
            c ? h("div", null, c.correct + " " + pl(c.correct, "certa", "certas") + ", " + c.wrong + " " + pl(c.wrong, "errada", "erradas") + ", " + c.blank + " em branco" + (pend ? ", " + pend + " por avaliar" : "") + (a.final ? " · pontuação final " + String(a.final.score).replace(".", ",") + " de " + String(a.final.max).replace(".", ",") : "")) : null,
            a.retified && a.retified.at ? h("div", { class: "ex-note ba-retif" }, h("strong", null, "Retificada a " + fmtDMY(a.retified.at) + "."), " " + retifChanges(a.retified.changes) + "O resultado foi atualizado.") : null,
            a.textExpired ? h("div", { class: "ex-note" }, a.message || "O texto desta resposta foi eliminado ao fim de 90 dias. O teu progresso continua disponível.") :
              a.textExpiresAt ? h("div", { class: "ex-muted ba-sm" }, "O texto das respostas fica disponível até " + fmtDate(a.textExpiresAt) + ".") : null),
          a.status === "delivered" ? h("button", { type: "button", class: "ex-btn-light", onclick: function () { S.from = "historico"; go({ d: a.subject, a: a.attempt }); } }, "Rever") :
            a.status === "in_progress" ? h("button", { type: "button", class: "ex-btn", onclick: function () { go({ d: a.subject, a: a.attempt }); } }, "Continuar") : null);
      })));
      box.appendChild(h("p", { class: "ba-links" }, h("a", { href: "#" }, "Voltar ao início"), contaLink("Conta (opcional)")));
      placeAd(box, "historico");
      setView(box);
    }).catch(function (e) { if (tok === routeTok) errorView(e, function () { viewHistory(p, tok); }); });
  }

  /* ---------- progresso por disciplina (#x=prog&d=…) ---------- */
  var TSTATE = {
    sem_dados: { sym: "○", txt: "Ainda sem dados", cls: "neutral" },
    a_comecar: { sym: "◔", txt: "A começar", cls: "neutral" },
    em_curso: { sym: "◑", txt: "Em curso", cls: "pend" },
    forte: { sym: "●", txt: "Ponto forte", cls: "ok" },
    fraco: { sym: "▲", txt: "Ponto fraco", cls: "no" }
  };
  function pct(x) { var f = Number(x); if (!isFinite(f)) return null; if (f <= 1) f *= 100; return Math.round(f); }
  function viewProgress(p, tok) {
    var sid = p.d;
    setView(loading("A carregar o progresso…"));
    var pq = { subject: sid };
    if (p.s === "livre" || p.s === "programa") pq.scope = p.s;
    if (p.s === "programa" && /^\d{4}$/.test(p.y || "")) pq.year = Number(p.y);
    Promise.all([api("progress", { query: pq }), loadSubjects().catch(function () { return []; }), loadSignup("progresso", sid)]).then(function (rs) {
      if (tok !== routeTok) return;
      var d = rs[0] || {}, tot = d.totals || {}, cov = d.coverage || {}, topics = Array.isArray(cov.topics) ? cov.topics : [];
      var byId = {}; topics.forEach(function (t) { byId[t.id] = t; });
      var sc = d.scope || {};
      var scopeTxt = sc.kind === "programa" ? "Programa de " + sc.year : "Estudo livre";
      var box = h("section", { class: "ba-panel ba-prog" },
        h("p", { class: "ba-kicker" }, subjectName(sid) + " · " + scopeTxt),
        h("h2", null, "O meu progresso"));
      var none = !(Number(tot.delivered) > 0);
      if (none) box.appendChild(h("p", { class: "ex-note" }, "Ainda sem dados: precisas de entregar pelo menos um treino nesta disciplina. Os números abaixo ficam a zero até lá, e zero aqui quer dizer «ainda sem dados»."));
      // totais, com denominadores
      var ft = tot.firstTry || {};
      var rows = [
        ["Treinos entregues", String(tot.delivered || 0) + (tot.attempts ? " de " + tot.attempts + " iniciados" : "")],
        ["Perguntas respondidas", String(tot.answered || 0)],
        ["Certas à primeira", Number(ft.total) > 0 ? ft.correct + " de " + ft.total + " (" + Math.round(100 * ft.correct / ft.total) + " %)" : "ainda sem dados"],
        ["Corrigidas automaticamente", String(tot.autoGraded || 0)]
      ];
      if (Number(tot.pending) > 0) rows.push(["Por avaliar (escrita ou papel)", String(tot.pending)]);
      if (Number(tot.simulations) > 0) rows.push(["Simulações", String(tot.simulations)]);
      box.appendChild(h("dl", { class: "ba-totals" }, rows.map(function (r) { return h("div", null, h("dt", null, r[0]), h("dd", null, r[1])); })));
      // cobertura por tema
      box.appendChild(h("h3", { class: "ba-h3" }, "Cobertura por tema"));
      box.appendChild(h("p", { class: "ex-muted ba-sm" }, typeof cov.covered === "number" && typeof cov.total === "number" ? cov.covered + " de " + cov.total + " temas com perguntas já vistas." : "Perguntas vistas em cada tema do âmbito."));
      if (!topics.length) box.appendChild(h("p", { class: "ex-note" }, "Ainda não há temas com perguntas neste âmbito."));
      else box.appendChild(h("ul", { class: "ba-cov" }, topics.map(function (t) {
        var st = TSTATE[t.state] || TSTATE.sem_dados;
        return h("li", { class: "ba-covitem is-" + st.cls },
          h("div", { class: "ba-covmain" },
            h("strong", null, t.title), h("small", { class: "ex-muted" }, " " + (t.theme || "") + (t.grade ? " · " + t.grade + ".º ano" : "")),
            h("div", null, badge(st.cls, st.sym, st.txt), h("span", { class: "ba-sm ex-muted" }, " " + (t.available || 0) + " " + pl(t.available || 0, "pergunta disponível", "perguntas disponíveis") + " · " + (t.seen || 0) + " " + pl(t.seen || 0, "vista", "vistas"))),
            t.why ? h("div", { class: "ex-muted ba-sm" }, t.why) : null),
          t.available > 0 ? h("a", { class: "ex-btn-light ba-sm", href: "#d=" + encodeURIComponent(sid) + "&t=" + encodeURIComponent(t.id), "aria-label": "Treinar o tema " + t.title }, "Treinar este tema") : null);
      })));
      // pontos fortes e fracos
      function names(ids) { return (ids || []).map(function (i) { return byId[i] ? byId[i].title : i; }); }
      box.appendChild(h("h3", { class: "ba-h3" }, "Pontos fortes e fracos"));
      var str = names(d.strengths), wk = names(d.weaknesses);
      if (!str.length && !wk.length) box.appendChild(h("p", { class: "ex-muted" }, "Ainda sem dados suficientes para apontar pontos fortes ou fracos."));
      else {
        box.appendChild(h("p", null, h("strong", null, "Pontos fortes: "), str.length ? str.join("; ") : "ainda sem dados suficientes"));
        box.appendChild(h("p", null, h("strong", null, "Pontos fracos: "), wk.length ? wk.join("; ") : "ainda sem dados suficientes"));
      }
      // histórico de classificações
      var sco = Array.isArray(d.scores) ? d.scores : [];
      box.appendChild(h("h3", { class: "ba-h3" }, "Resultados dos treinos"));
      if (!sco.length) box.appendChild(h("p", { class: "ex-muted" }, "Ainda sem treinos entregues."));
      else box.appendChild(h("ul", { class: "ba-hist" }, sco.map(function (x) {
        var pts = x.points && typeof x.points.earned === "number" ? " · pontos " + String(num(x.points.earned)).replace(".", ",") + " de " + String(num(x.points.max)).replace(".", ",") : "";
        var s20 = x.scale20 !== null && x.scale20 !== undefined ? " · classificação " + String(x.scale20).replace(".", ",") + " (de 0 a 20)" : "";
        return h("li", { class: "ba-histitem" }, h("div", null,
          h("strong", null, fmtDate(x.at, false)), " · " + (MODES[x.mode] || x.mode || "Treino"),
          h("div", null, x.correct + " de " + x.total + " " + pl(x.correct, "certa", "certas") + (x.pending ? ", " + x.pending + " por avaliar" : "") + pts + s20),
          x.retified ? h("div", { class: "ex-note ba-retif" }, "Resultado retificado depois da entrega.") : null),
          h("button", { type: "button", class: "ex-btn-light", onclick: function () { go({ d: sid, a: x.attempt }); } }, "Rever"));
      })));
      // perguntas mais falhadas por mim
      var mm = Array.isArray(d.mostMissed) ? d.mostMissed : [];
      box.appendChild(h("h3", { class: "ba-h3" }, "As perguntas que mais falhaste"));
      if (!mm.length) box.appendChild(h("p", { class: "ex-muted" }, "Ainda sem perguntas falhadas."));
      else box.appendChild(h("ul", { class: "ba-hist" }, mm.map(function (m) {
        var tp = m.topic || (Array.isArray(m.topics) ? m.topics[0] : null);
        return h("li", { class: "ba-histitem" }, h("div", null,
          h("strong", null, m.label || "Pergunta"), m.paperLabel ? h("span", { class: "ex-muted" }, " · " + m.paperLabel) : null,
          h("div", null, "Falhada " + m.wrong + " " + pl(m.wrong, "vez", "vezes") + (m.lastWrongAt ? ", a última a " + fmtDate(m.lastWrongAt, false) : "") + " · ", badge(m.recovered ? "ok" : "no", m.recovered ? "✓" : "✗", m.recovered ? "já recuperada" : "ainda por recuperar"))),
          h("div", { class: "ba-row" },
            m.anchor ? h("a", { class: "ex-btn-light ba-sm", href: m.anchor }, "Ver a pergunta") : null,
            tp ? h("a", { class: "ex-btn-light ba-sm", href: "#d=" + encodeURIComponent(sid) + "&t=" + encodeURIComponent(tp) }, "Treinar outras deste tema") : null));
      })));
      // comunidade e comparação (só com dados)
      var ch = Array.isArray(d.communityHard) ? d.communityHard : null;
      if (ch && ch.length) {
        box.appendChild(h("h3", { class: "ba-h3" }, "As mais falhadas pela comunidade"));
        box.appendChild(h("ul", { class: "ba-hist" }, ch.map(function (c) {
          return h("li", { class: "ba-histitem" }, h("div", null, h("strong", null, c.label || "Pergunta"),
            h("div", null, (levelName(c.level) + ": ") + pct(c.rate) + " % acertaram à primeira (" + c.participants + " alunos)")));
        })));
      }
      var cp = d.comparison;
      if (cp && cp.community && cp.mine && Number(cp.mine.total) > 0) {
        box.appendChild(h("h3", { class: "ba-h3" }, "Comparação com a comunidade"));
        box.appendChild(h("p", null, "Nas " + cp.families + " perguntas com dados da comunidade, acertaste " + Math.round(100 * cp.mine.correct / cp.mine.total) + " % à primeira. A média da comunidade nessas perguntas é " + pct(cp.community.mean) + " %."));
      }
      var notes = Array.isArray(d.notes) ? d.notes : [];
      if (notes.length) box.appendChild(h("ul", { class: "ex-muted ba-sm ba-notes" }, notes.map(function (n) { return h("li", null, n); })));
      box.appendChild(h("div", { class: "ba-row" }, h("a", { class: "ex-btn", href: "#d=" + encodeURIComponent(sid) }, "Voltar ao treino de " + subjectName(sid)), h("a", { class: "ex-btn-light", href: "#x=hist" }, "O meu histórico")));
      placeAd(box, "progresso");
      setView(box);
    }).catch(function (e) {
      if (tok !== routeTok) return;
      if (isUnavailable(e)) return notAvailable("O progresso ainda não está disponível");
      errorView(e, function () { viewProgress(p, tok); });
    });
  }

  /* ================= 6. conta (opcional) ================= */
  function field(label, type, name, o) {
    o = o || {};
    var id = "ba-f-" + name + "-" + (o.suffix || "");
    var inp = h("input", { id: id, type: type, name: name, autocomplete: o.auto || "off", required: !!o.required, minlength: o.min ? String(o.min) : null, value: o.value || "", inputmode: o.mode || null });
    if (o.required) inp.setAttribute("required", "");
    return { input: inp, el: h("div", { class: "ba-field" }, h("label", { for: id }, label), inp, o.hint ? h("small", { class: "ex-muted" }, o.hint) : null) };
  }
  function googleHint(me) {
    var g = me.google;
    if (me.googleClientId) return me.googleClientId;
    if (me.google_client_id) return me.google_client_id;
    if (g && typeof g === "string") return g;
    if (g && typeof g === "object") return g.clientId || g.client_id || "";
    return "";
  }
  function loadGoogle(clientId, onCredential, host) {
    // Só nesta página e só quando há botão para mostrar. Sem client id não se carrega nada.
    if (!clientId) return;
    var s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client"; s.async = true; s.defer = true;
    s.onload = function () {
      if (!window.google || !google.accounts || !google.accounts.id) return;
      google.accounts.id.initialize({ client_id: clientId, callback: function (r) { onCredential(r.credential); } });
      google.accounts.id.renderButton(host, { theme: "outline", size: "large", text: "signin_with", locale: "pt-PT" });
    };
    document.head.appendChild(s);
  }

  function contaOff() {
    setView(h("section", { class: "ba-panel" }, h("h2", null, "A conta ainda não está disponível"),
      h("p", null, "Podes treinar sem conta: o teu progresso fica neste dispositivo."), h("a", { class: "ex-btn", href: BASE + "treino/" }, "Ir para o treino")));
  }
  function viewConta(p, tok) {
    setView(loading());
    api("me").then(function (me) {
      setOwner(me);
      if (tok !== routeTok) return;
      if (me && !me.user && me.accounts && me.accounts.enabled === false) { contaOff(); return; }
      contaView(me || {}, p, tok);
    }).catch(function (e) {
      if (tok !== routeTok) return;
      if (isUnavailable(e)) { contaOff(); return; }
      errorView(e, function () { viewConta(p, tok); });
    });
  }

  function contaView(me, p, tok) {
    var user = me.user || null;
    var msg = h("div", { class: "ba-msg", role: "status", "aria-live": "polite" });
    function note(t, bad) { msg.className = "ba-msg" + (bad ? " is-bad" : ""); msg.textContent = t; if (bad) msg.setAttribute("role", "alert"); else msg.setAttribute("role", "status"); }
    function refresh() { viewConta({}, ++routeTok); }
    function act(btn, fn) { setBusy(btn, true, "A processar…"); fn().then(function () { setBusy(btn, false); }, function (e) { setBusy(btn, false); note(e.message || "Não foi possível concluir.", true); }); }
    var box = h("section", { class: "ba-panel ba-conta" });

    if (!user) {
      box.appendChild(h("h2", null, "A minha conta"));
      box.appendChild(h("p", { class: "ex-muted" }, "A conta é opcional: serve para guardar o progresso e continuar noutro dispositivo. Podes treinar sem conta."));
      box.appendChild(msg);
      var vtok = p.verificar || p.verify, rtok = p.recuperar || p.reset;
      if (vtok) {
        // A ligação só confirma o email com a palavra-passe escolhida no registo que a gerou (evita que outro registo antecipado fique com a conta).
        var vmsg = h("p", { role: "status" }, "Para confirmares o email, escreve a palavra-passe que escolheste ao criar a conta.");
        var vpw = field("Confirma a palavra-passe que escolheste", "password", "password", { auto: "current-password", required: true, suffix: "v" });
        var vgo = h("button", { type: "submit", class: "ex-btn" }, "Confirmar email");
        var vform = h("form", { class: "ba-form", onsubmit: function (ev) {
          ev.preventDefault();
          act(vgo, function () {
            return api("verify", { body: { token: vtok, password: vpw.input.value } }).then(function (r) {
              clear(vform); vmsg.textContent = r.message || "Email confirmado. Já podes entrar."; note(""); replaceHash({});
            });
          });
        } }, vpw.el, vgo);
        box.appendChild(vmsg);
        box.appendChild(vform);
      }
      var mode = rtok ? "reset" : "login";
      var forms = h("div", { class: "ba-forms" });
      var tabs = h("div", { class: "ex-pills", role: "group", "aria-label": "Entrar ou criar conta" });
      function show(m) {
        mode = m; clear(forms);
        $$("button", tabs).forEach(function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-m") === m)); });
        forms.appendChild(m === "login" ? loginForm() : m === "register" ? registerForm() : m === "forgot" ? forgotForm() : resetForm());
      }
      var mailOk = !me.accounts || me.accounts.email !== false; // sem envio de email não se promete uma mensagem
      [["login", "Entrar"]].concat(mailOk ? [["register", "Criar conta"]] : []).forEach(function (x) {
        tabs.appendChild(h("button", { type: "button", class: "ex-pill", "data-m": x[0], "aria-pressed": "false", onclick: function () { note(""); show(x[0]); } }, x[1]));
      });
      var googleHost = h("div", { class: "ba-google", hidden: true });
      function loginForm() {
        var em = field("Email", "email", "email", { auto: "email", required: true, suffix: "l" }), pw = field("Palavra-passe", "password", "password", { auto: "current-password", required: true, suffix: "l" });
        var go1 = h("button", { type: "submit", class: "ex-btn" }, "Entrar");
        return h("form", { class: "ba-form", novalidate: false, onsubmit: function (ev) {
          ev.preventDefault();
          act(go1, function () { return api("login", { body: { email: em.input.value.trim(), password: pw.input.value } }).then(function () { refresh(); }); });
        } }, em.el, pw.el, h("div", { class: "ba-row" }, go1, mailOk ? h("button", { type: "button", class: "ba-linkbtn", onclick: function () { note(""); show("forgot"); } }, "Esqueci-me da palavra-passe") : null));
      }
      function registerForm() {
        var nm = field("Primeiro nome ou nome de utilizador", "text", "name", { auto: "nickname", required: true, suffix: "r" });
        var em = field("Email", "email", "email", { auto: "email", required: true, suffix: "r" });
        var pw = field("Palavra-passe", "password", "password", { auto: "new-password", required: true, min: 8, suffix: "r", hint: "Pelo menos 8 caracteres." });
        var go2 = h("button", { type: "submit", class: "ex-btn" }, "Criar conta");
        return h("form", { class: "ba-form", onsubmit: function (ev) {
          ev.preventDefault();
          act(go2, function () {
            return api("register", { body: { name: nm.input.value.trim(), email: em.input.value.trim(), password: pw.input.value } }).then(function (r) {
              note(r.message || "Conta criada. Enviámos um email para confirmares o teu endereço.");
              clear(forms);
            });
          });
        } }, h("p", { class: "ex-muted" }, "Só pedimos o essencial: nome, email e palavra-passe. Sem telefone, escola ou morada."), nm.el, em.el, pw.el, go2);
      }
      function forgotForm() {
        var em = field("Email da conta", "email", "email", { auto: "email", required: true, suffix: "f" });
        var go3 = h("button", { type: "submit", class: "ex-btn" }, "Enviar instruções");
        return h("form", { class: "ba-form", onsubmit: function (ev) {
          ev.preventDefault();
          act(go3, function () { return api("forgot", { body: { email: em.input.value.trim() } }).then(function (r) { note(r.message || "Se o email existir, enviámos instruções para escolheres uma nova palavra-passe."); }); });
        } }, h("h3", null, "Recuperar a palavra-passe"), em.el, h("div", { class: "ba-row" }, go3, h("button", { type: "button", class: "ba-linkbtn", onclick: function () { note(""); show("login"); } }, "Voltar a entrar")));
      }
      function resetForm() {
        var pw = field("Nova palavra-passe", "password", "password", { auto: "new-password", required: true, min: 8, suffix: "x", hint: "Pelo menos 8 caracteres." });
        var go4 = h("button", { type: "submit", class: "ex-btn" }, "Guardar nova palavra-passe");
        return h("form", { class: "ba-form", onsubmit: function (ev) {
          ev.preventDefault();
          act(go4, function () { return api("reset", { body: { token: rtok, password: pw.input.value } }).then(function (r) { note(r.message || "Palavra-passe alterada. Já podes entrar."); replaceHash({}); show("login"); }); });
        } }, h("h3", null, "Escolher nova palavra-passe"), pw.el, go4);
      }
      box.appendChild(tabs);
      box.appendChild(forms);
      box.appendChild(googleHint2());
      function googleHint2() {
        // «Entrar com Google»: só aparece se a API o suporta (sem google_indisponivel) e só então se carrega o script do Google.
        var hint = googleHint(me);
        var wrap = h("div", { class: "ba-googlewrap", hidden: true }, h("p", { class: "ex-muted" }, "ou"), googleHost);
        function ready(clientId) {
          if (!clientId) return;
          wrap.hidden = false; googleHost.hidden = false;
          loadGoogle(clientId, function (cred) {
            api("google", { body: { credential: cred } }).then(function () { refresh(); }).catch(function (e) { note(e.message, true); });
          }, googleHost);
        }
        if (hint) ready(hint);
        else if (me.google === undefined) api("google", { body: {} }).catch(function (e) {
          if (e.code === "google_indisponivel" || isUnavailable(e)) return;
          var d = e.data || {}; ready(d.clientId || d.client_id || (d.google && d.google.clientId) || "");
        });
        return wrap;
      }
      show(mode);
    } else {
      var nm2 = (user.name || user.displayName || user.nome || "").toString();
      box.appendChild(h("h2", null, nm2 ? "Olá, " + nm2 : "A minha conta"));
      box.appendChild(h("p", { class: "ex-muted" }, (user.email || "") + (user.emailVerified === false ? " · email por confirmar" : "")));
      box.appendChild(msg);
      // perfil
      var pn = field("Primeiro nome ou nome de utilizador", "text", "name", { value: nm2, auto: "nickname", suffix: "p" });
      var pBtn = h("button", { type: "submit", class: "ex-btn" }, "Guardar perfil");
      box.appendChild(h("form", { class: "ba-form", onsubmit: function (ev) {
        ev.preventDefault();
        act(pBtn, function () { return api("profile", { body: { name: pn.input.value.trim() } }).then(function () { note("Perfil guardado."); }); });
      } }, h("h3", null, "Perfil"), pn.el, pBtn));
      if (Array.isArray(me.subjects) && me.subjects.length) {
        box.appendChild(h("h3", { class: "ba-h3" }, "As tuas disciplinas"));
        box.appendChild(h("ul", { class: "ba-subjects" }, me.subjects.map(function (s) {
          var id = typeof s === "string" ? s : (s.subject || s.id), label = subjectName(id) + (s.archived ? " (arquivada)" : "");
          return h("li", null, h("a", { class: "ex-btn-light", href: BASE + "treino/#d=" + encodeURIComponent(id) }, label));
        })));
      }
      // importar
      var consent = h("input", { type: "checkbox", id: "ba-consent" });
      var log = (jget(OK("log", VOWNER)) || []).slice(-100), checks = [];
      var logBox = h("div", { class: "ba-topics", hidden: !log.length });
      log.slice().reverse().forEach(function (e) {
        var cb = h("input", { type: "checkbox", checked: true, "data-id": e.id });
        checks.push(cb);
        logBox.appendChild(h("label", { class: "ba-check" }, cb, h("span", null, subjectName(e.subject) + " · " + fmtDate(e.ts, true))));
      });
      var impBtn = h("button", { type: "button", class: "ex-btn-light", disabled: true, onclick: function () {
        var ids = checks.filter(function (c) { return c.checked; }).map(function (c) { return c.getAttribute("data-id"); });
        if (log.length && !ids.length) { note("Escolhe pelo menos um treino para importar.", true); return; }
        var body = { consent: true };
        if (log.length) body.attempts = ids;
        act(impBtn, function () { return api("import", { body: body }).then(function (r) {
          note(typeof r.moved === "number" ? r.moved + " " + pl(r.moved, "treino associado", "treinos associados") + " à tua conta." + (r.remaining ? " Ficam " + r.remaining + " só neste dispositivo." : "") : "Importação concluída.");
        }); });
      } }, "Importar o progresso escolhido");
      consent.addEventListener("change", function () { impBtn.disabled = !consent.checked; });
      box.appendChild(h("div", { class: "ba-fs" }, h("h3", null, "Progresso deste dispositivo"),
        h("p", { class: "ex-muted" }, "Os treinos que fizeste aqui sem conta podem passar para esta conta. Só acontece se autorizares, e repetir a importação não duplica nada."),
        log.length ? h("p", { class: "ba-sm" }, "Escolhe os treinos a associar (em equipamento partilhado, deixa de fora os que não são teus):") : null, logBox,
        h("label", { class: "ba-check" }, consent, h("span", null, "Autorizo associar à minha conta o progresso escolhido, guardado neste dispositivo.")), impBtn));
      // exportar
      var expBtn = h("button", { type: "button", class: "ex-btn-light", onclick: function () {
        act(expBtn, function () { return api("account_export").then(function (r) {
          var blob = new Blob([JSON.stringify(r, null, 2)], { type: "application/json" });
          var a = h("a", { href: URL.createObjectURL(blob), download: "bom-aluno-os-meus-dados.json" });
          document.body.appendChild(a); a.click(); document.body.removeChild(a);
          setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
          note("Descarregaste uma cópia dos teus dados.");
        }); });
      } }, "Exportar os meus dados");
      box.appendChild(h("div", { class: "ba-fs" }, h("h3", null, "Os teus dados"), h("p", { class: "ex-muted" }, "Podes descarregar tudo o que guardámos sobre ti, num ficheiro."), expBtn));
      // sair e apagar
      var outBtn = h("button", { type: "button", class: "ex-btn-light", onclick: function () { act(outBtn, function () { return api("logout", { body: {} }).then(function () { wipeOwner("u" + String(user.id)); refresh(); }); }); } }, "Terminar sessão");
      var conf = h("input", { type: "text", id: "ba-del", class: "ba-num", autocomplete: "off", "aria-describedby": "ba-del-h" });
      var delBtn = h("button", { type: "button", class: "ex-btn ba-danger", disabled: true, onclick: function () {
        act(delBtn, function () { return api("account_delete", { body: { confirm: "APAGAR" } }).then(function () {
          Object.keys(localStorage).forEach(function (k) { if (k.indexOf(PFX) === 0) { try { localStorage.removeItem(k); } catch (e) { /* ignorar */ } } });
          token = null;
          setView(h("section", { class: "ba-panel" }, h("h2", null, "Conta apagada"), h("p", null, "A tua conta e os dados associados foram apagados."), h("a", { class: "ex-btn", href: BASE + "treino/" }, "Ir para o treino")));
        }); });
      } }, "Apagar a minha conta");
      conf.addEventListener("input", function () { delBtn.disabled = conf.value.trim() !== "APAGAR"; });
      box.appendChild(h("div", { class: "ba-fs" }, h("div", { class: "ba-row" }, outBtn)));
      box.appendChild(h("details", { class: "ex-box" }, h("summary", null, "Apagar a conta"),
        h("p", { id: "ba-del-h" }, "Apaga a conta e todo o progresso associado. Não pode ser desfeito. Escreve APAGAR para confirmar."),
        h("div", { class: "ba-row" }, h("label", { for: "ba-del" }, "Confirmação"), conf, delBtn)));
    }
    box.appendChild(h("p", { class: "ba-links" }, h("a", { href: BASE + "treino/" }, "Voltar ao treino")));
    setView(box);
  }

  /* ================= arranque ================= */
  // dono do texto local (conta ou visitante), migração das chaves antigas e limpeza do que expirou; só depois a rota
  function boot() {
    ensureVisitor().then(function () { return api("me").catch(function () { return null; }); }).then(function (me) {
      setOwner(me);
    }, function () { setOwner(null); }).then(function () {
      migrateLegacy(); sweepExpired();
      route();
    });
  }
  boot();
})();
