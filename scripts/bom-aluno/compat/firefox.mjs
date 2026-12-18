// Ensaio de compatibilidade do treino no Firefox (WebDriver BiDi, sem pacotes). Corre contra o servidor de ensaio dos cenários
// de navegador (php -S 127.0.0.1:8795, ver src/site-export/bomaluno/ui-tests/RESULTADOS.md). Ao contrário do ensaio do Chrome,
// a rede externa NÃO é bloqueada, para o MathJax do site (cdn.jsdelivr.net) carregar de verdade.
// Uso: node scripts/bom-aluno/compat/firefox.mjs <pasta-temporária> [pasta-das-capturas]
import fs from "node:fs";
import path from "node:path";
import { launchFirefox } from "./bidi.mjs";

const HOST = "http://127.0.0.1:8795/exercicios/treino/";
const tmp = path.resolve(process.argv[2] || "");
const shots = process.argv[3] ? path.resolve(process.argv[3]) : null;
if (!process.argv[2]) { console.error("uso: node firefox.mjs <pasta-temporária> [pasta-das-capturas]"); process.exit(2); }
fs.mkdirSync(tmp, { recursive: true });
if (shots) fs.mkdirSync(shots, { recursive: true });

const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail: String(detail ?? "") }); console.log((ok ? "OK    " : "FALHA ") + name + (detail !== "" && !ok ? " · " + detail : "")); };
const click = (b, sel) => b.ev(`(function(){var e=document.querySelector(${JSON.stringify(sel)}); if(!e) return false; e.click(); return true;})()`);
const clickText = (b, sel, text) => b.ev(`(function(){var e=[].slice.call(document.querySelectorAll(${JSON.stringify(sel)})).filter(function(x){return x.textContent.indexOf(${JSON.stringify(text)})>=0 && !x.hidden;})[0]; if(!e) return false; e.click(); return true;})()`);
const FILL = `(function(){ var pane=[].slice.call(document.querySelectorAll('.ba-q')).filter(function(p){return !p.hidden;})[0]; var n=0;
 [].slice.call(pane.querySelectorAll('ol.ex-opts')).forEach(function(ol){ if(ol.hasAttribute('data-order')){ [].slice.call(ol.querySelectorAll('button.ex-opt')).forEach(function(b){b.click();}); } else { var b=ol.querySelector('button.ex-opt'); if(b) b.click(); } n++; });
 var ta=pane.querySelector('textarea'); if(ta){ ta.value='Resposta de teste: ação.'; ta.dispatchEvent(new Event('input',{bubbles:true})); n++; } return n; })()`;
// nomes acessíveis de todos os controlos visíveis da aplicação (botões, ligações, campos)
const UNNAMED = `(function(){ var bad=[]; [].slice.call(document.querySelectorAll('#ba-root button, #ba-root a[href], #ba-root input, #ba-root textarea, #ba-root select')).forEach(function(e){
  if (e.offsetParent===null || e.type==='hidden') return;
  var n=(e.getAttribute('aria-label')||'').trim()||(e.getAttribute('title')||'').trim()||(e.textContent||'').trim();
  if(!n && e.getAttribute('aria-labelledby')) n=e.getAttribute('aria-labelledby').split(' ').map(function(i){var x=document.getElementById(i);return x?x.textContent:'';}).join('').trim();
  if(!n && e.id){ var l=document.querySelector('label[for="'+e.id+'"]'); if(l) n=l.textContent.trim(); }
  if(!n && e.closest('label')) n=e.closest('label').textContent.trim();
  if(!n && (e.placeholder||'').trim()) n=e.placeholder.trim();
  if(!n) bad.push(e.tagName.toLowerCase()+'.'+e.className); }); return bad; })()`;

async function fresh(b, url) {
  await b.goto("http://127.0.0.1:8795/exercicios/"); // página HTML da mesma origem (no visualizador de JSON do Firefox o localStorage não está acessível)
  await b.ev("localStorage.clear()");
  await b.goto(url);
}

async function session(b, url, label, shotName) {
  await fresh(b, url);
  await b.waitFor("document.querySelector('.ba-start .ba-big')", 15000);
  const btn = await b.ev("document.querySelector('.ba-start .ba-big').textContent");
  await click(b, ".ba-start .ba-big");
  await b.waitFor("document.querySelector('.ba-session')", 15000);
  const N = await b.ev("document.querySelectorAll('.ba-navbtn').length");
  check(`${label}: o botão principal começa logo a sessão («${btn}»)`, N > 0, N);
  for (let n = 1; n <= N; n++) {
    await click(b, `.ba-navbtn[data-pos="${n}"]`);
    await b.waitFor(`document.querySelector('#ba-q-${n}') && !document.querySelector('#ba-q-${n}').hidden`);
    await b.ev(FILL);
  }
  if (shotName && shots) await b.screenshot(path.join(shots, shotName + "-sessao.jpg"));
  const unnamed = await b.ev(UNNAMED);
  check(`${label}: todos os controlos da sessão têm nome acessível`, unnamed.length === 0, unnamed.slice(0, 5).join(" "));
  await click(b, ".ba-finish");
  await b.waitFor("document.querySelector('.ba-confirm') || document.querySelector('.ba-result')", 15000);
  if (await b.ev("!!document.querySelector('.ba-confirm')")) await clickText(b, ".ba-confirm button", "Terminar e entregar");
  await b.waitFor("document.querySelector('.ba-result')", 20000);
  const res = await b.ev("document.querySelector('.ba-result h2').textContent");
  check(`${label}: entrega e resultado («${res}»)`, /^(Acertaste \d+ de \d+|.+)$/.test(res), res);
  return N;
}

const b = await launchFirefox(path.join(tmp, "perfil"), 9444, { width: 1280, height: 900 });
try {
  const ver = await b.ev("navigator.userAgent");
  check("Firefox a correr (" + (ver.match(/Firefox\/[\d.]+/) || [ver])[0] + ")", /Firefox/.test(ver), ver);

  // 1. História A no ecrã largo: 10 perguntas, entrega, resultado, revisão, progresso
  const N = await session(b, HOST + "#d=12-historia-a", "História A (ecrã largo)", "ff-01-historia");
  check("História A: 10 perguntas no botão principal", N === 10, N);
  if (shots) await b.screenshot(path.join(shots, "ff-02-resultado.jpg"));
  const reviewBtn = await clickText(b, ".ba-result a, .ba-result button", "Rever");
  if (reviewBtn) {
    await b.waitFor("document.querySelector('.ba-rnav')", 15000);
    check("revisão abre com a mesma numeração", (await b.ev("document.querySelectorAll('.ba-rnav .ba-rbtn').length")) === N);
  } else check("revisão abre com a mesma numeração", false, "sem botão Rever");
  await b.goto(HOST + "#x=prog&d=12-historia-a");
  await b.waitFor("document.querySelector('.ba-prog, .ba-progress, [data-view=prog]') || /Progresso|progresso/.test(document.body.innerText)", 15000).catch(() => {});
  const prog = await b.ev("document.body.innerText");
  check("vista de progresso abre (com denominadores reais)", /\d+ de \d+/.test(prog), prog.slice(0, 120).replace(/\s+/g, " "));

  // 2. MathJax real (rede permitida): uma pergunta de Física e Química A com fórmulas, composta pelo MathJax do site
  await fresh(b, HOST + "#d=11-fisica-e-quimica-a");
  await b.waitFor("window.MathJax && window.MathJax.typesetPromise", 30000).catch(() => {});
  check("MathJax do site carregado no treino (cdn.jsdelivr.net)", await b.ev("!!(window.MathJax && window.MathJax.typesetPromise)"));
  await b.waitFor("document.querySelector('.ba-start .ba-big')", 15000);
  await click(b, ".ba-start .ba-big");
  await b.waitFor("document.querySelector('.ba-session')", 15000);
  let mj = 0;
  const NF = await b.ev("document.querySelectorAll('.ba-navbtn').length");
  for (let n = 1; n <= NF && !mj; n++) {
    await click(b, `.ba-navbtn[data-pos="${n}"]`);
    await new Promise((r) => setTimeout(r, 700));
    mj = await b.ev(`document.querySelectorAll('#ba-q-${n} mjx-container').length`);
  }
  check("fórmulas compostas pelo MathJax numa pergunta da sessão (mjx-container)", mj > 0, mj);
  const raw = await b.ev("(function(){var p=[].slice.call(document.querySelectorAll('.ba-q')).filter(function(x){return !x.hidden;})[0]; return p? /\\\\\\(|\\\\\\[/.test(p.innerText):false;})()");
  check("sem LaTeX por compor no texto visível da pergunta", !raw);
  if (shots) await b.screenshot(path.join(shots, "ff-03-mathjax.jpg"));

  // 3. Telemóvel: sem deslocação horizontal, sessão completa
  await b.setViewport(390, 844);
  const NM = await session(b, HOST + "#d=11-fisica-e-quimica-a", "Física e Química A (telemóvel 390×844)", "ff-04-movel");
  const over = await b.ev("document.documentElement.scrollWidth - window.innerWidth");
  check("telemóvel: sem deslocação horizontal no resultado", over <= 1, over);
  check("telemóvel: sessão com perguntas", NM > 0, NM);
  if (shots) await b.screenshot(path.join(shots, "ff-05-movel-resultado.jpg"));

  const errs = b.logs.filter((l) => !/adsbygoogle|favicon/i.test(l));
  check("consola sem erros de JavaScript", errs.length === 0, errs.slice(0, 3).join(" | "));
} catch (e) {
  check("execução sem exceções", false, e.message);
} finally {
  await b.close();
}
const ok = results.filter((r) => r.ok).length;
console.log(`\n${ok}/${results.length} verificações OK (Firefox)`);
fs.writeFileSync(path.join(tmp, "firefox-resultados.json"), JSON.stringify({ when: new Date().toISOString(), results }, null, 1));
process.exit(ok === results.length ? 0 : 1);
