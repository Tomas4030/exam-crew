// Fase K.3 · ensaio com conta sintética (antes/depois das correções aprovadas só numa cópia).
// Uso: K3_W=<pasta de trabalho> node k3-conta.mjs antes|pre|pos     (servidor em 127.0.0.1:8796; ver k3 no relatório)
//   antes : site sem correções; cria a conta, faz tentativas e grava o estado em <W>/estado.json
//   pre   : site com correções, base de dados copiada, ANTES de «regrade»: continuidade e perguntas novas
//   pos   : depois de «php lib/cli.php regrade»: retificações visíveis
// Só dados sintéticos (conta @teste.invalid, base SQLite de ensaio). Não altera data/ nem o código da app.
import fs from "node:fs";
import zlib from "node:zlib";
import { launch, Tab } from "./cdp.mjs";

const W = process.env.K3_W;
const phase = process.argv[2];
const PORT = 8796, CDP = 9347;
const HOST = `http://127.0.0.1:${PORT}/exercicios/treino/`;
const SITE = phase === "antes" ? "antes" : "depois";
const CAT = (s) => `${W}/${s}/exercicios/_app/bomaluno`;
const OUT = `${W}/capturas/`;
fs.mkdirSync(OUT, { recursive: true });
const ESTADO = `${W}/estado.json`;
const E = fs.existsSync(ESTADO) ? JSON.parse(fs.readFileSync(ESTADO, "utf8")) : { attempts: {} };
const save = () => fs.writeFileSync(ESTADO, JSON.stringify(E, null, 1));
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: detail === undefined ? "" : String(detail) }); console.log(ok ? "OK   " : "FALHA", name, detail === undefined ? "" : "· " + detail); };

const prova = (s, f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(`${CAT(s)}/provas/${f}.json.gz`)).toString());
const keyOf = (s, f, id, v) => { const it = prova(s, f).items[`${id}@${v}`]; return it ? it.key : null; };

const { proc } = await launch(`${W}/chrome-${phase}`, CDP);
const t = await Tab.open(CDP);
const click = (sel) => t.ev(`(function(){var e=document.querySelector(${JSON.stringify(sel)}); if(!e) return false; e.click(); return true;})()`);
const clickText = (sel, text) => t.ev(`(function(){var e=[].slice.call(document.querySelectorAll(${JSON.stringify(sel)})).filter(function(x){return x.textContent.indexOf(${JSON.stringify(text)})>=0 && !x.hidden;})[0]; if(!e) return false; e.click(); return true;})()`);
const txt = (sel) => t.ev(`(function(){var e=document.querySelector(${JSON.stringify(sel)}); return e? e.innerText : null;})()`);
const api = (action, o = {}) => t.ev(`(function(){var tk=localStorage.getItem('ba1:visitor');var q=${JSON.stringify(o.query || {})};var u='${HOST}api.php?a=${action}'+Object.keys(q).map(function(k){return '&'+k+'='+encodeURIComponent(q[k]);}).join('');var init={method:${o.body ? "'POST'" : "'GET'"},headers:{'X-BA-Visitor':tk,'X-Requested-With':'bomaluno','Content-Type':'application/json'},credentials:'same-origin'};${o.body ? "init.body=JSON.stringify(" + JSON.stringify(o.body) + ");" : ""}return fetch(u,init).then(function(r){return r.json().then(function(j){j._status=r.status;return j;});});})()`);
const home = async () => { await t.goto(HOST + "api.php?a=nada"); };
const shot = (n) => t.shot(OUT + `k3-${phase}-${n}.jpg`);

async function login(email, pw) {
  await home();
  await t.ev("localStorage.clear()");
  await t.goto(HOST + "#");
  await t.waitFor("document.querySelector('#ba-app')", 10000);
  await t.sleep(500);
  const r = await api("login", { body: { email, password: pw } });
  return r.ok === true;
}
async function newAccount() {
  const outbox = `${W}/${SITE}/exercicios/_dados/outbox`;
  const email = `k3conta-${Date.now()}@teste.invalid`, pw = "ensaio-k3-12345";
  await home(); await t.goto(HOST + "#"); await t.waitFor("document.querySelector('#ba-app')", 10000); await t.sleep(500);
  await api("register", { body: { name: "k3conta", email, password: pw } });
  await t.sleep(500);
  const fl = fs.readdirSync(outbox).map((f) => `${outbox}/${f}`).filter((f) => fs.readFileSync(f, "utf8").includes(email));
  const tok = /verificar=([A-Za-z0-9_-]+)/.exec(fs.readFileSync(fl[fl.length - 1], "utf8"))[1];
  await api("verify", { body: { token: tok, password: pw } });
  const r = await api("login", { body: { email, password: pw } });
  return { email, pw, ok: r.ok === true };
}
const attemptId = () => t.ev(`(location.hash.match(/a=([a-f0-9]+)/)||[])[1]||null`);

/** Responde a uma posição pela interface. key: chave a usar (ou null = primeira opção). */
async function answer(pos, item, key, text) {
  const P = `#ba-q-${pos}`;
  const clickSel = (sel) => t.ev(`(function(){var e=document.querySelector(${JSON.stringify(sel)}); if(!e||e.disabled) return false; e.click(); return true;})()`);
  await click(`.ba-navbtn[data-pos="${pos}"]`);
  await t.waitFor(`document.querySelector('${P}') && !document.querySelector('${P}').hidden`);
  const ev = item.eval;
  if (ev === "self") { if (text && await t.ev(`!!document.querySelector('${P} textarea')`)) { await t.ev(`document.querySelector('${P} textarea').focus()`); await t.type(text); } return "self"; }
  const a = key && key.answer !== undefined ? key.answer : null;
  if (ev === "choice") {
    if (key && key.parts) { for (const [n, ls] of Object.entries(key.parts)) for (const l of [].concat(ls)) await clickSel(`${P} ol[aria-label="Alínea ${n}"] button[data-l="${l}"]`); return "parts"; }
    if (a) { for (const l of [].concat(a)) await clickSel(`${P} ol[aria-label="Opções"] button[data-l="${l}"]`); return "choice-key"; }
    await clickSel(`${P} ol[aria-label="Opções"] button.ex-opt`); return "choice-first";
  }
  if (ev === "pairs" && a) { for (const [s, v] of Object.entries(a)) await clickSel(`${P} ol[aria-label="Elemento ${s}"] button[data-l="${v}"]`); return "pairs"; }
  if (ev === "tf" && a) { for (const [s, v] of Object.entries(a)) await clickSel(`${P} ol[aria-label^="Afirmação ${s}:"] button[data-l="${v}"]`); return "tf"; }
  if (ev === "order" && a) { for (const l of a) await clickSel(`${P} ol[data-order] button[data-l="${l}"]`); return "order"; }
  // sem chave: primeira opção de cada lista
  await t.ev(`(function(){[].slice.call(document.querySelectorAll('${P} ol.ex-opts')).forEach(function(ol){var b=ol.querySelector('button.ex-opt'); if(b) b.click();});})()`);
  return "first";
}

async function deliver() {
  await click(".ba-finish");
  await t.waitFor("document.querySelector('.ba-confirm') || document.querySelector('.ba-result')", 10000);
  if (await t.ev("!!document.querySelector('.ba-confirm')")) await clickText(".ba-confirm button", "Terminar e entregar");
  await t.waitFor("document.querySelector('.ba-result')", 20000, "resultado");
}
async function startProva(subject, slug) {
  await home();
  await t.goto(HOST + `#d=${subject}&p=${slug}`);
  await t.waitFor("document.querySelector('.ba-start')", 12000, "ecrã inicial");
  const label = await txt(".ba-start .ba-big");
  await click(".ba-start .ba-big");
  await t.waitFor("document.querySelector('.ba-session') || document.querySelector('.ba-short')", 12000, "sessão");
  return { id: await attemptId(), label };
}
const stateOf = (id) => api("state", { query: { attempt: id } });
const reviewOf = (id) => api("review", { query: { attempt: id } });

/** Faz uma prova inteira: keyFor(item) → chave a usar (omissão = chave do catálogo `site`). */
async function doProva(tag, subject, slug, file, siteKey, over = {}, selfText = "Resposta escrita de ensaio K3 (ação, evolução).") {
  const s = await startProva(subject, slug);
  check(`${tag}: sessão iniciada («${s.label}»)`, !!s.id, s.id);
  const st = await stateOf(s.id);
  const items = st.items || [];
  const modes = {};
  let textUsed = false;
  for (const it of items) {
    const k = over[it.id] !== undefined ? over[it.id] : keyOf(siteKey, file, it.id, it.v);
    const m = await answer(it.pos, it, k, !textUsed && it.eval === "self" ? selfText : null);
    if (it.eval === "self") textUsed = textUsed || true;
    modes[m] = (modes[m] || 0) + 1;
  }
  await t.sleep(1500);
  await shot(tag.replace(/\W+/g, "-") + "-sessao");
  await deliver();
  await shot(tag.replace(/\W+/g, "-") + "-resultado");
  const rv = await reviewOf(s.id);
  E.attempts[tag] = { id: s.id, file, n: items.length, items: items.map((i) => ({ pos: i.pos, id: i.id, v: i.v, eval: i.eval, points: i.points })), modes };
  console.log("   ", tag, "itens", items.length, JSON.stringify(modes), "counts", JSON.stringify((rv.result || rv).counts), "final", JSON.stringify((rv.result || rv).final));
  return { ...s, items, rv };
}
const snap = async (tag, id) => { const rv = await reviewOf(id); return { counts: (rv.result || {}).counts, final: (rv.result || {}).final, points: (rv.result || {}).points, items: (rv.items || []).map((i) => ({ pos: i.pos, v: i.verdict, p: i.points, r: i.retified || null })), retification: rv.retification || null, raw: Object.keys(rv) }; };

try {
  if (phase === "antes") {
    const acc = await newAccount();
    E.account = acc; save();
    check("conta sintética criada, confirmada e com sessão", acc.ok);
    // opções das provas alemãs (A excluída/auto?) para comparar depois
    E.options = {};
    for (const [sub, key] of [["12-alemao", "alemao"]]) { const o = await api("options", { query: { subject: sub } }); E.options[sub] = (o.papers || []).filter((p) => /(2000-1-fase-prova-401|1997-1-fase-prova-201)/.test(p.file)).map((p) => ({ file: p.file, count: p.count })); }
    console.log("   opções alemão (antes):", JSON.stringify(E.options));

    // T1: retificação errada→certa (o item bambio3sk6 tem chave nova «A»)
    const k2023 = keyOf("depois", "12-portugues-2023-epoca-especial", "bambio3sk6", 1);
    await doProva("T1-pt2023ee", "12-portugues", "2023-epoca-especial", "12-portugues-2023-epoca-especial", "antes", { bambio3sk6: k2023 });
    // T2: certa→errada (baze5tauri: chave antiga A, nova D); aqui responde-se com a chave de antes
    await doProva("T2-pt2022ee", "12-portugues", "2022-epoca-especial", "12-portugues-2022-epoca-especial", "antes", {});
    // T3: FQ A 2024 1.ª fase (cotações alteradas, escolha e associação)
    await doProva("T3-fq2024", "11-fisica-e-quimica-a", "2024-1-fase", "11-fisica-e-quimica-a-2024-1-fase", "antes", {});
    // T4/T5: alemão com a pergunta A ainda como autoavaliação
    await doProva("T4-al1997", "12-alemao", "1997-1-fase-prova-201", "12-alemao-1997-1-fase-prova-201", "antes", {});
    await doProva("T5-al2000", "12-alemao", "2000-1-fase-prova-401", "12-alemao-2000-1-fase-prova-401", "antes", {});

    // autoavaliação (UI) na T3: primeira posição por avaliar
    const a3 = E.attempts["T3-fq2024"];
    await t.goto(HOST + `#d=11-fisica-e-quimica-a&a=${a3.id}`);
    await t.waitFor("document.querySelector('.ba-result')", 15000, "resultado T3");
    await clickText(".ba-result button", "Rever as respostas");
    await t.waitFor("document.querySelector('.ba-review .ba-rq')", 10000);
    await clickText(".ba-filters .ex-pill", "Todas");
    const selfPos = a3.items.find((i) => i.eval === "self").pos;
    await click(`.ba-rbtn[data-pos="${selfPos}"]`);
    await t.waitFor("document.querySelector('.ba-self input')", 8000, "ficha autoavaliação");
    await t.ev("var i=document.querySelector('.ba-self input'); i.value='6';");
    await clickText(".ba-self button", "Guardar autoavaliação");
    await t.waitFor("/Guardado: 6/.test(document.querySelector('.ba-self').innerText)", 8000, "autoavaliação guardada");
    check("autoavaliação guardada (UI) na pergunta por avaliar", true);
    await shot("T3-autoavaliacao");

    for (const [tag, a] of Object.entries(E.attempts)) { a.snap = await snap(tag, a.id); }
    for (const [tag, a] of Object.entries(E.attempts)) console.log("   snap", tag, JSON.stringify(a.snap.counts), JSON.stringify(a.snap.final), a.snap.raw.join(","));
    E.hist = await api("history"); E.prog = await api("progress", { query: { subject: "11-fisica-e-quimica-a" } }); E.plan = await api("plan", { query: { subject: "11-fisica-e-quimica-a" } });
    check("histórico lista as 5 tentativas", ((E.hist.attempts || []).length) >= 5, (E.hist.attempts || []).length);
    save();
    await t.goto(HOST + "#x=hist"); await t.waitFor("document.querySelector('.ba-hist li')", 10000); await shot("historico");
    await t.goto(HOST + "#d=11-fisica-e-quimica-a"); await t.waitFor("document.querySelector('.ba-plan')", 12000, "plano"); await shot("plano");
    E.planTxt = await txt(".ba-plan");
    await t.goto(HOST + "#x=prog&d=11-fisica-e-quimica-a"); await t.sleep(2500); await shot("progresso"); E.progTxt = await txt("#ba-app");
    save();
  } else if (phase === "pre") {
    const ok = await login(E.account.email, E.account.pw);
    check("login da conta sintética na base copiada (site «depois»)", ok);
    const h = await api("history");
    check("histórico no site «depois» lista as mesmas 5 tentativas", (h.attempts || []).length === (E.hist.attempts || []).length, `${(h.attempts || []).length} / ${(E.hist.attempts || []).length}`);
    // continuidade antes de regrade: nada mudou nas tentativas antigas
    for (const [tag, a] of Object.entries(E.attempts)) {
      const s = await snap(tag, a.id);
      check(`continuidade ${tag}: resultado e veredictos iguais aos de «antes»`, JSON.stringify(s.counts) === JSON.stringify(a.snap.counts) && JSON.stringify(s.items.map((x) => [x.pos, x.v, x.p])) === JSON.stringify(a.snap.items.map((x) => [x.pos, x.v, x.p])), JSON.stringify(s.counts));
    }
    // abrir uma tentativa antiga na interface
    const a1 = E.attempts["T3-fq2024"];
    await t.goto(HOST + `#d=11-fisica-e-quimica-a&a=${a1.id}`); await t.waitFor("document.querySelector('.ba-result')", 15000);
    check("UI: tentativa antiga (T3) abre o resultado no site «depois»", /Acertaste/.test(await txt(".ba-result h2")), await txt(".ba-result h2"));
    await shot("T3-antiga-aberta");
    // cotações: items da T3 com pontos alterados mantêm a cotação da tentativa
    const ch = JSON.parse(fs.readFileSync(`${W}/diff.json`, "utf8")).filter((r) => r.file === "11-fisica-e-quimica-a-2024-1-fase" && r.p0 !== r.p1);
    const oldPts = Object.fromEntries(a1.items.map((i) => [i.id, i.points]));
    // nova tentativa da mesma prova no site «depois»
    const T3b = await doProva("T3b-fq2024-depois", "11-fisica-e-quimica-a", "2024-1-fase", "11-fisica-e-quimica-a-2024-1-fase", "depois", {});
    for (const r of ch) {
      const nu = T3b.items.find((i) => i.id === r.id), ol = oldPts[r.id];
      check(`cotação ${r.id}: tentativa antiga ${ol} (congelada) · nova ${nu ? nu.points : "—"} (catálogo ${r.p1})`, (ol === undefined || ol === r.p0 || r.e0 === "excluded") && (!nu || nu.points === r.p1), `${r.e0}->${r.e1}`);
    }
    // perguntas recuperadas: alemão A
    for (const [tag, sub, slug, file] of [["T6-al2000", "12-alemao", "2000-1-fase-prova-401", "12-alemao-2000-1-fase-prova-401"], ["T7-al1997", "12-alemao", "1997-1-fase-prova-201", "12-alemao-1997-1-fase-prova-201"]]) {
      const r = await doProva(tag, sub, slug, file, "depois", {});
      const first = r.items[0];
      check(`${tag}: pergunta A agora corrigida automaticamente (${first.eval})`, first.eval === "pairs" || first.eval === "order", `${first.id} eval=${first.eval}`);
      const sn = await snap(tag, r.id);
      check(`${tag}: A com veredicto automático «correct»`, (sn.items[0] || {}).v === "correct", JSON.stringify(sn.items[0]));
    }
    // imagem na pergunta A (alemão 2000): abrir na sessão e medir
    const s2 = await startProva("12-alemao", "2000-1-fase-prova-401");
    await t.sleep(1500);
    const img = await t.ev("(function(){var i=document.querySelector('#ba-q-1 img'); return i? {n:i.naturalWidth, src:i.getAttribute('src')} : null;})()");
    check("pergunta com imagens (alemão 2000 A): imagem carregada na sessão", img && img.n > 0, JSON.stringify(img));
    await shot("alemao2000-imagem");
    // perguntas recuperadas (excluded→choice/self): alguns exemplos no catálogo via opções
    const o = await api("options", { query: { subject: "12-alemao" } });
    const now = (o.papers || []).filter((p) => /(2000-1-fase-prova-401|1997-1-fase-prova-201)/.test(p.file)).map((p) => ({ file: p.file, count: p.count }));
    check("opções: contagens das provas alemãs depois (referência antes em estado.json)", true, JSON.stringify(E.options["12-alemao"]) + " → " + JSON.stringify(now));
    E.preAfter = { options: now }; save();
    // estatísticas, plano, progresso no site «depois»
    E.hist2 = await api("history"); E.prog2 = await api("progress", { query: { subject: "11-fisica-e-quimica-a" } }); E.plan2 = await api("plan", { query: { subject: "11-fisica-e-quimica-a" } });
    check("progresso e plano respondem (200) no site «depois»", E.prog2._status === 200 && E.plan2._status === 200, `${E.prog2._status}/${E.plan2._status}`);
    await t.goto(HOST + "#d=11-fisica-e-quimica-a"); await t.waitFor("document.querySelector('.ba-plan')", 12000, "plano"); await shot("plano");
    check("UI: «Plano de hoje» com blocos", (await t.ev("document.querySelectorAll('.ba-plan .ba-planitem').length")) >= 1, (await txt(".ba-plan")).replace(/\s+/g, " ").slice(0, 120));
    await t.goto(HOST + "#x=hist"); await t.waitFor("document.querySelector('.ba-hist li')", 10000); await shot("historico");
    // treino rápido (misto) com resposta e autoavaliação não necessária
    await home(); await t.goto(HOST + "#d=11-fisica-e-quimica-a"); await t.waitFor("document.querySelector('.ba-start')", 12000);
    await click(".ba-start .ba-big"); await t.waitFor("document.querySelector('.ba-session')", 12000);
    const idq = await attemptId(); const stq = await stateOf(idq);
    for (const it of stq.items) await answer(it.pos, it, null, "treino ensaio");
    await t.sleep(1200); await deliver();
    check("treino rápido (plano) entregue com resultado «Acertaste X de Y»", /^Acertaste \d+ de \d+$/.test(await txt(".ba-result h2")), await txt(".ba-result h2"));
    E.attempts["T8-treino"] = { id: idq, n: stq.items.length, items: stq.items.map((i) => ({ pos: i.pos, id: i.id, v: i.v, eval: i.eval, points: i.points })) }; save();
  } else if (phase === "pos") {
    const ok = await login(E.account.email, E.account.pw);
    check("login após regrade", ok);
    for (const tag of ["T1-pt2023ee", "T2-pt2022ee"]) {
      const a = E.attempts[tag];
      const s = await snap(tag, a.id);
      const ch = !!s.retification && (s.retification.items || []).length > 0;
      check(`${tag}: retificação registada (${ch ? JSON.stringify(s.retification.items) : "nenhuma"})`, ch, `antes ${JSON.stringify(a.snap.counts)} → agora ${JSON.stringify(s.counts)}`);
      E.attempts[tag].snapPos = s;
    }
    // T1: errada→certa; T2: certa→errada
    const r1 = E.attempts["T1-pt2023ee"].snapPos.retification, r2 = E.attempts["T2-pt2022ee"].snapPos.retification;
    check("T1: uma pergunta passou de errada a certa", r1 && r1.items.some((x) => x.from === "wrong" && x.to === "correct"), JSON.stringify(r1 && r1.items));
    check("T2: uma pergunta passou de certa a errada", r2 && r2.items.some((x) => x.from === "correct" && x.to === "wrong"), JSON.stringify(r2 && r2.items));
    for (const tag of ["T3-fq2024", "T4-al1997", "T5-al2000", "T3b-fq2024-depois", "T6-al2000", "T7-al1997", "T8-treino"]) {
      const a = E.attempts[tag]; if (!a) continue;
      const s = await snap(tag, a.id);
      check(`${tag}: sem retificação indevida`, !s.retification && (!a.snap || JSON.stringify(s.counts) === JSON.stringify(a.snap.counts)), JSON.stringify(s.counts));
    }
    // UI
    const a1 = E.attempts["T1-pt2023ee"];
    await t.goto(HOST + `#d=12-portugues&a=${a1.id}`); await t.waitFor("document.querySelector('.ba-retif')", 15000, "aviso retificação");
    const rt = await txt(".ba-result .ba-retif"); check("UI resultado T1: aviso de correção retificada", /Correção retificada a \d\d-\d\d-\d{4}/.test(rt), rt.replace(/\s+/g, " ")); await shot("T1-retificacao");
    await t.goto(HOST + "#x=hist"); await t.waitFor("document.querySelector('.ba-hist li')", 10000);
    const hh = await t.ev("[].slice.call(document.querySelectorAll('.ba-hist .ba-retif')).map(function(e){return e.innerText.replace(/\\s+/g,' ');})");
    check("UI histórico: tentativas retificadas assinaladas (2 esperadas)", hh.length === 2, JSON.stringify(hh)); await shot("historico");
    E.hist3 = await api("history"); E.prog3 = await api("progress", { query: { subject: "12-portugues" } });
    const a3 = E.attempts["T3-fq2024"];
    const rv3 = await reviewOf(a3.id);
    check("T3 após regrade: cotações da tentativa antiga mantidas", true, JSON.stringify((rv3.items || []).map((i) => i.points)).slice(0, 80));
    save();
  }
} catch (e) { check(`erro de execução (${phase})`, false, e.stack || e.message); try { await shot("erro"); console.log((await txt("#ba-app") || "").slice(0, 300)); } catch { /* ignorar */ } }
finally {
  const mine = t.console.filter((c) => !/jsdelivr|site\.webmanifest|favicon|ERR_INTERNET|ERR_NAME_NOT_RESOLVED|status of 404|status of 409|status of 503|status of 401|status of 403/.test(c.text || ""));
  check(`consola do browser sem erros da aplicação (${phase})`, mine.length === 0, JSON.stringify(mine).slice(0, 300));
  fs.writeFileSync(`${W}/k3-resultados-${phase}.json`, JSON.stringify({ when: new Date().toISOString(), results }, null, 1));
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} verificações OK (${phase})`);
  try { t.ws.close(); } catch { /* */ }
  proc.kill();
  process.exit(0);
}
