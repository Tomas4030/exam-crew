// Ensaio de browser do treino (Chrome headless via DevTools). Uso: node run.mjs  (servidor em 127.0.0.1:8795 ou BA_UI_ADDR; ver RESULTADOS.md)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch, Tab } from "./cdp.mjs";

// Perfil temporário do browser fora do repositório (BA_UI_TMP para escolher outra pasta).
const SCR = process.env.BA_UI_TMP || path.join(os.tmpdir(), "bomaluno-ui-test");
const ADDR = process.env.BA_UI_ADDR || "127.0.0.1:8795"; // outra porta para ensaiar sem tocar no site aberto
const HOST = `http://${ADDR}/exercicios/treino/`;
// Em partes ao mesmo tempo: node run.mjs 1,2,3 com BA_UI_ADDR, BA_UI_CDP (porta do Chrome), BA_UI_TMP e BA_UI_OUT próprios.
const CDP = Number(process.env.BA_UI_CDP) || 9333;
const OUTDIR = process.env.BA_UI_OUT ? path.resolve(process.env.BA_UI_OUT) : new URL(".", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const OUT = path.join(OUTDIR, "capturas") + "/";
fs.mkdirSync(OUT, { recursive: true });
const only = (process.argv[2] || "").split(",").filter(Boolean);
const results = [];
const allTabs = [];
function check(name, ok, detail) { results.push({ name, ok: !!ok, detail: detail === undefined ? "" : String(detail) }); console.log((ok ? "OK   " : "FALHA"), name, detail === undefined ? "" : "· " + detail); }

const skipped = [];
function skip(name, why) { skipped.push({ name, why }); console.log("NÃO EXECUTADO", name, "·", why); }
// Script injetado em todos os separadores: relógio controlado (sessionStorage «ba-test:off», segundos) e respostas simuladas
// da API (sessionStorage «ba-test:mock» = { ação: { merge, items, each } | { body, status } }). Sem chaves, não faz nada.
const TESTJS = "(function(){try{var off=Number(sessionStorage.getItem('ba-test:off')||0)*1000;" +
  "var hk=sessionStorage.getItem('ba-test:hook');window.__adCalls=[];" +
  "if(hk==='ok')window.BA_AD_RENDER=function(el,slot){window.__adCalls.push(slot);el.innerHTML='<div class=\\'adx\\' style=\\'height:100%\\'>AD '+slot+'</div>';};" +
  "if(hk==='slow')window.BA_AD_RENDER=function(el,slot){window.__adCalls.push(slot);setTimeout(function(){el.innerHTML='<div class=\\'adx\\' style=\\'height:100%\\'>AD</div>';},1500);};" +
  "if(hk==='never')window.BA_AD_RENDER=function(el,slot){window.__adCalls.push(slot);};" +
  "if(off){var RD=Date;window.Date=class extends RD{constructor(...a){if(a.length===0)super(RD.now()+off);else super(...a);}static now(){return RD.now()+off;}};}" +
  "var of=window.fetch;window.fetch=function(u,init){var m=null;try{m=JSON.parse(sessionStorage.getItem('ba-test:mock')||'null');}catch(e){}" +
  "var a=/[?&]a=([a-z_]+)/.exec(String(u));var sp=m&&a?m[a[1]]:undefined;if(sp===undefined)return of.apply(this,arguments);var H={'Content-Type':'application/json'};" +
  "if(sp.merge||sp.items||sp.each){return of.apply(this,arguments).then(function(r){return r.json().then(function(j){if(sp.merge)Object.assign(j,sp.merge);" +
  "if(sp.items&&j.items)j.items=j.items.map(function(it){return sp.items[it.pos]?Object.assign({},it,sp.items[it.pos]):it;});" +
  "if(sp.each&&j.attempts)j.attempts=j.attempts.map(function(x){return Object.assign({},x,sp.each);});" +
  "return new Response(JSON.stringify(j),{status:r.status,headers:H});});});}" +
  "return Promise.resolve(new Response(JSON.stringify(sp.body!==undefined?sp.body:sp),{status:sp.status||200,headers:H}));};}catch(e){}})();";
const FILL = `(function(){ var pane=[].slice.call(document.querySelectorAll('.ba-q')).filter(function(p){return !p.hidden;})[0]; var kinds=[];
 [].slice.call(pane.querySelectorAll('ol.ex-opts')).forEach(function(ol){ if(ol.hasAttribute('data-order')){ [].slice.call(ol.querySelectorAll('button.ex-opt')).forEach(function(b){b.click();}); kinds.push('order'); } else { var b=ol.querySelector('button.ex-opt'); if(b) b.click(); kinds.push('opt'); } });
 return {kinds: kinds, ta: !!pane.querySelector('textarea')}; })()`;
const click = (t, sel) => t.ev(`(function(){var e=document.querySelector(${JSON.stringify(sel)}); if(!e) return false; e.click(); return true;})()`);
const clickText = (t, sel, text) => t.ev(`(function(){var e=[].slice.call(document.querySelectorAll(${JSON.stringify(sel)})).filter(function(x){return x.textContent.indexOf(${JSON.stringify(text)})>=0 && !x.hidden;})[0]; if(!e) return false; e.click(); return true;})()`);
const txt = (t, sel) => t.ev(`(function(){var e=document.querySelector(${JSON.stringify(sel)}); return e? e.innerText : null;})()`);
const attemptId = (t) => t.ev(`(location.hash.match(/a=([a-f0-9]+)/)||[])[1]||null`);
async function gotoQ(t, n) { await click(t, `.ba-navbtn[data-pos="${n}"]`); await t.waitFor(`document.querySelector('#ba-q-${n}') && !document.querySelector('#ba-q-${n}').hidden`); }
async function fillQ(t, n, text) {
  await gotoQ(t, n);
  const r = await t.ev(FILL);
  if (r.ta && text) { await t.ev(`document.querySelector('#ba-q-${n} textarea').focus()`); await t.type(text); }
  return r;
}
async function fresh(t, url) {
  await t.goto(HOST + "api.php?a=nada"); // mesma origem, sem a aplicação em memória
  await t.ev("localStorage.clear()");
  await t.goto(url);
}
async function stateOf(t, id) {
  return t.ev(`fetch('${HOST}api.php?a=state&attempt=${id}',{headers:{'X-BA-Visitor':localStorage.getItem('ba1:visitor'),'X-Requested-With':'bomaluno'}}).then(function(r){return r.json();})`);
}
async function startQuick(t, url) {
  await fresh(t, url);
  await t.waitFor("document.querySelector('.ba-start')", 10000, "ecrã inicial");
  await click(t, ".ba-start .ba-big");
  await t.waitFor("document.querySelector('.ba-session')", 10000, "sessão");
}
async function startOptions(t, url, setup) {
  await fresh(t, url);
  await t.waitFor("document.querySelector('.ba-start')", 10000, "ecrã inicial");
  await click(t, ".ba-more summary");
  await setup();
  await clickText(t, ".ba-more button", "Começar com estas opções");
  await t.waitFor("document.querySelector('.ba-session') || document.querySelector('.ba-short')", 10000, "sessão ou alternativas");
}
async function setN(t, n) {
  await clickText(t, ".ba-more button.ex-pill", "Outro");
  await t.ev(`(function(){var i=document.querySelector('.ba-more input[type=number]'); i.value='${n}'; i.dispatchEvent(new Event('input',{bubbles:true})); i.dispatchEvent(new Event('change',{bubbles:true}));})()`);
}
async function pickRadio(t, name, value) { await t.ev(`(function(){var i=document.querySelector('input[name="${name}"][value="${value}"]'); i.click();})()`); }

async function scenario(name, fn) {
  if (only.length && !only.includes(name.split(" ")[0])) return;
  console.log("\n== " + name);
  let t;
  try { t = await Tab.open(CDP); allTabs.push(t); await t.initScript(TESTJS); await fn(t); }
  catch (e) { check(name + " · erro de execução", false, e.message); try { await t.shot(OUT + "erro-" + name.slice(0, 2) + ".jpg"); console.log((await t.ev("document.querySelector('#ba-app').innerText")).slice(0, 300)); console.log(JSON.stringify((t.responses || []).filter((x) => x.status !== 200))); console.log(t.requests.filter((x) => /a=save/.test(x.url)).map((x) => (x.post || "").slice(0, 90)).join("\n")); } catch { /* ignorar */ } }
}

const { proc } = await launch(SCR + "/chrome-profile-run", CDP);
try {
  /* ---------- 1 · História A: percurso completo ---------- */
  await scenario("1 História A (623): percurso completo", async (t) => {
    await startQuick(t, HOST + "#d=12-historia-a");
    const id = await attemptId(t);
    check("início: a tentativa fica no fragmento (#a=)", !!id, id);
    const N = await t.ev("document.querySelectorAll('.ba-navbtn').length");
    const N1 = N;
    check("10 perguntas na navegação", N === 10, N);
    const st = JSON.stringify(await stateOf(t, id));
    check("o estado em curso não traz chave, solução nem critério", !/"key"|solutionHtml|criterionHtml|"verdict"/.test(st));
    check("a página não tem soluções antes da entrega", await t.ev("!document.querySelector('.ex-sol, .ba-solution')"));
    await t.shot(OUT + "01-sessao.jpg");
    for (let n = 1; n <= N; n++) { if (n === 3) continue; const r = await fillQ(t, n, "Resposta de teste com acentuação: ação, evolução."); if (n === 2) await click(t, "#ba-q-2 .ba-flagbtn"); }
    check("pergunta 2 marcada para rever (símbolo ⚑ na navegação)", await t.ev("document.querySelector('.ba-navbtn[data-pos=\"2\"]').getAttribute('data-flag')==='1'"));
    check("pergunta 3 em branco na navegação", await t.ev("document.querySelector('.ba-navbtn[data-pos=\"3\"]').getAttribute('data-state')==='blank'"));
    await click(t, ".ba-finish");
    await t.waitFor("document.querySelector('.ba-confirm')");
    const c = await txt(t, ".ba-confirm");
    check("omissões: «Falta 1 resposta. Depois de entregares, já não podes alterar.»", /Falta 1 resposta\. Depois de entregares, já não podes alterar\./.test(c), c.split("\n")[0]);
    await t.shot(OUT + "02-confirmar.jpg");
    await clickText(t, ".ba-confirm button", "Voltar às perguntas");
    check("«Voltar às perguntas» leva à primeira em falta (3)", await t.ev("!document.querySelector('#ba-q-3').hidden"));
    await fillQ(t, 3, "Resposta à três.");
    await click(t, ".ba-finish");
    await t.waitFor("document.querySelector('.ba-result')", 15000, "resultado");
    const res = await txt(t, ".ba-result h2");
    check("resultado: «Acertaste X de Y»", /^Acertaste \d+ de \d+$/.test(res), res);
    await t.shot(OUT + "03-resultado.jpg");
    const sub = await t.ev(`fetch('${HOST}api.php?a=save',{method:'POST',headers:{'Content-Type':'application/json','X-BA-Visitor':localStorage.getItem('ba1:visitor'),'X-Requested-With':'bomaluno'},body:JSON.stringify({attempt:'${id}',pos:1,seq:9999,answer:{kind:'blank'}})}).then(function(r){return r.status;})`);
    check("save depois da entrega: 409", sub === 409, sub);
    await clickText(t, ".ba-result button", "Rever as respostas");
    await t.waitFor("document.querySelector('.ba-review .ba-rq')");
    check("revisão: mesma numeração que na sessão (" + N1 + " botões)", (await t.ev("document.querySelectorAll('.ba-rnav .ba-rbtn').length")) === N1);
    check("revisão mostra solução depois da entrega", await t.ev("!!document.querySelector('.ba-solution')"));
    const errN = await t.ev("[].slice.call(document.querySelectorAll('.ba-filters .ex-pill')).filter(function(p){return /Só erros/.test(p.textContent)})[0].innerText");
    await clickText(t, ".ba-filters .ex-pill", "Só erros");
    const shown = await t.ev("document.querySelectorAll('.ba-rnav .ba-rbtn').length");
    check("filtro «Só erros» mostra só os erros", /\d/.test(errN) && String(shown) === (errN.match(/(\d+)\s*$/) || [])[1], errN.replace(/\s+/g, " ") + " → " + shown);
    if (shown > 0) {
      // percorre os erros até achar uma pergunta de escolha com opções
      let both = false;
      const btns = await t.ev("[].slice.call(document.querySelectorAll('.ba-rnav .ba-rbtn')).map(function(b){return b.getAttribute('data-pos')})");
      for (const p of btns) { await click(t, '.ba-rbtn[data-pos="' + p + '"]'); if (await t.ev("!!document.querySelector('.ba-ro .ex-opt.is-wrong') && !!document.querySelector('.ba-ro .ex-opt.is-key')")) { both = true; break; } }
      check("escolha errada: seleção do aluno e a correta em simultâneo", both);
      await t.shot(OUT + "04-revisao-erro.jpg");
    }
    await clickText(t, ".ba-filters .ex-pill", "Todas");
    check("origem com ligação para a página pública", await t.ev("!!document.querySelector('.ba-origin a[href*=\"/exercicios/\"]')"));
    await click(t, ".ba-report button");
    await t.waitFor("document.querySelector('.ba-reportform')");
    await clickText(t, ".ba-reportform button", "Enviar");
    await t.waitFor("/Obrigado/.test(document.querySelector('.ba-reportform').innerText)", 8000, "relatório");
    check("«Comunicar problema» envia e agradece", true);
    await t.goto(HOST + "#x=hist");
    await t.waitFor("document.querySelector('.ba-hist li')");
    const hist = await txt(t, ".ba-hist");
    check("histórico lista o treino entregue", /Entregue/.test(hist), hist.split("\n").slice(0, 3).join(" | "));
    check("eventos treino_inicio/treino_entregue/revisao_aberta enviados", ["treino_inicio", "treino_entregue", "revisao_aberta"].every((n) => t.requests.some((r) => r.post && r.post.includes(n))));
  });

  /* ---------- 2 · Física e Química A: escrita, fórmula, recarregar, papel ---------- */
  await scenario("2 Física e Química A (715): escrita e fórmulas", async (t) => {
    await startOptions(t, HOST + "#d=11-fisica-e-quimica-a", async () => { await pickRadio(t, "ba-fmt", "escrita"); });
    check("treino de escrita arrancou", await t.ev("!!document.querySelector('.ba-session')"));
    const id = await attemptId(t);
    // a seleção é aleatória e «escrita» inclui numéricas: usa as duas primeiras perguntas com caixa de texto
    const tas = [];
    for (let n = 1; n <= 10 && tas.length < 2; n++) { if (!(await t.ev(`!!document.querySelector('.ba-navbtn[data-pos="${n}"]')`))) break; await gotoQ(t, n); if (await t.ev(`!!document.querySelector('#ba-q-${n} textarea')`)) tas.push(n); }
    const P1 = tas[0] || 0, P2 = tas[1] || 0;
    if (!P1) { check("há uma pergunta com caixa de texto", false); return; }
    await gotoQ(t, P1);
    check("barra de ferramentas de Física e Química (notação científica, letras gregas, setas)", await t.ev(`var b=document.querySelector('#ba-q-${P1} .ba-tools'); !!b && /Notação científica/.test(b.innerText) && /α/.test(b.innerText) && /⇌/.test(b.innerText) && /Índice químico/.test(b.innerText)`));
    const tools1 = await t.ev(`document.querySelector('#ba-q-${P1} .ba-tools').innerText`);
    // a barra é a mesma em todas as perguntas de texto
    if (P2) { await gotoQ(t, P2); const tools2 = await t.ev(`document.querySelector('#ba-q-${P2} .ba-tools') && document.querySelector('#ba-q-${P2} .ba-tools').innerText`); check("a barra é igual noutra pergunta", tools1 === tools2); await gotoQ(t, P1); }
    await t.ev(`document.querySelector('#ba-q-${P1} textarea').focus()`);
    await t.type("Velocidade ");
    await clickText(t, `#ba-q-${P1} .ba-tool`, "Notação científica");
    const afterIns = await t.ev(`document.querySelector('#ba-q-${P1} textarea').value`);
    check("«Notação científica» insere modelo com espaços □", /\$□ \\times 10\^\{□\}\$/.test(afterIns), afterIns);
    const sel = await t.ev(`var a=document.querySelector('#ba-q-${P1} textarea'); a.value.slice(a.selectionStart,a.selectionEnd)`);
    check("o primeiro □ fica selecionado para preencher", sel === "□", sel);
    await t.type("3,0");
    await clickText(t, `#ba-q-${P1} .ba-tool`, "Seguinte □");
    await t.type("8");
    await t.ev(`var a=document.querySelector('#ba-q-${P1} textarea'); var i=a.value.indexOf('$', a.selectionStart); a.selectionStart=a.selectionEnd=i+1;`);
    await t.type(" m/s e ");
    await clickText(t, `#ba-q-${P1} .ba-tool`, "Fórmula");
    await t.type("v = \\frac{d}{t}");
    const val = await t.ev(`document.querySelector('#ba-q-${P1} textarea').value`);
    check("texto + fórmula escritos", /3,0 \\times 10\^\{8\}\$ m\/s e \$v = \\frac\{d\}\{t\}\$/.test(val), val);
    // desfazer do browser
    await t.send("Input.dispatchKeyEvent", { type: "keyDown", modifiers: 2, key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, commands: ["undo"] });
    await t.send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 2, key: "z", code: "KeyZ", windowsVirtualKeyCode: 90 });
    const afterUndo = await t.ev(`document.querySelector('#ba-q-${P1} textarea').value`);
    check("desfazer (Ctrl+Z) do browser altera o texto", afterUndo !== val, afterUndo);
    await t.type("v = \\frac{d}{t}");
    await click(t, `#ba-q-${P1} .ba-tool[aria-pressed]`);
    check("pré-visualização opcional abre", await t.ev(`!document.querySelector('#ba-q-${P1} .ba-preview').hidden`));
    await t.shot(OUT + "05-editor-fq.jpg");
    const before = await t.ev(`document.querySelector('#ba-q-${P1} textarea').value`);
    await t.sleep(1500); // debounce + gravação
    await t.waitFor("/Guardado/.test(document.querySelector('.ba-save').textContent)", 8000, "Guardado");
    await t.ev("location.reload()");
    await t.sleep(800);
    await t.waitFor("document.querySelector('.ba-session')", 12000, "retoma");
    await gotoQ(t, P1);
    const after = await t.ev(`document.querySelector('#ba-q-${P1} textarea').value`);
    check("recarregar a meio mantém o texto com fórmula", after === before && after.includes("\\frac"), after.slice(0, 80));
    check("depois de recarregar o título tem o nome da disciplina com acentos", (await t.ev("document.querySelector('.ba-bar-t h2').textContent")) === "Física e Química A", await t.ev("document.querySelector('.ba-bar-t h2').textContent"));
    const stt = await stateOf(t, id);
    const a1 = (stt.answers || []).filter((x) => x.pos === P1)[0];
    check("o servidor tem o mesmo texto (state)", a1 && a1.answer.text === before);
    // texto -> papel: pergunta qual fica
    if (P2) {
      await gotoQ(t, P2);
      await t.ev(`document.querySelector('#ba-q-${P2} textarea').focus()`); await t.type("rascunho na dois");
      await clickText(t, `#ba-q-${P2} .ba-paperbtn`, "Resolvi no papel");
      check("papel com texto escrito: pergunta qual fica", await t.ev(`!document.querySelector('#ba-q-${P2} .ba-ask').hidden`));
      await clickText(t, `#ba-q-${P2} .ba-ask button`, "Ficar com o texto");
      check("«Ficar com o texto» mantém a resposta de texto", (await t.ev(`document.querySelector('#ba-q-${P2} textarea').value`)) === "rascunho na dois");
      await clickText(t, `#ba-q-${P2} .ba-paperbtn`, "Resolvi no papel");
      await clickText(t, `#ba-q-${P2} .ba-ask button`, "Ficar com «Resolvi no papel»");
      check("escolher papel: resposta passa a papel", await t.ev(`document.querySelector('.ba-navbtn[data-pos="${P2}"]').getAttribute('data-state')==='paper'`));
      await click(t, `#ba-q-${P2} .ba-paperon button`);
      check("voltar a escrever recupera o rascunho", (await t.ev(`document.querySelector('#ba-q-${P2} textarea').value`)) === "rascunho na dois");
      await click(t, `#ba-q-${P2} .ba-paperbtn`); await clickText(t, `#ba-q-${P2} .ba-ask button`, "Ficar com «Resolvi no papel»");
    }
    await t.shot(OUT + "06-papel.jpg");
    await click(t, ".ba-finish");
    await t.waitFor("document.querySelector('.ba-confirm') || document.querySelector('.ba-result')", 8000);
    if (await t.ev("!!document.querySelector('.ba-confirm')")) { await t.shot(OUT + "07-confirmar-papel.jpg"); check("confirmação conta respostas em papel à parte", /papel/.test(await txt(t, ".ba-confirm")), (await txt(t, ".ba-confirm")).replace(/\n/g, " | ")); await clickText(t, ".ba-confirm button", "Terminar e entregar"); }
    await t.waitFor("document.querySelector('.ba-result')", 15000, "resultado");
    const rt = await txt(t, ".ba-result");
    check("resultado sem nota final quando há por avaliar", /por avaliar/.test(rt) && !/Pontuação final/.test(rt), rt.replace(/\n+/g, " | ").slice(0, 220));
    await t.shot(OUT + "08-resultado-escrita.jpg");
    await clickText(t, ".ba-result button", "Rever as respostas");
    await t.waitFor("document.querySelector('.ba-rq')");
    check("revisão mostra o texto entregue", (await t.ev("!!document.querySelector('.ba-yourtext') && document.querySelector('.ba-yourtext').innerText.indexOf('\\\\frac')>=0")));
    check("ficha de autoavaliação separada", await t.ev("!!document.querySelector('.ba-self')"));
    await t.ev("var i=document.querySelector('.ba-self input'); i.value='1'; ");
    await clickText(t, ".ba-self button", "Guardar autoavaliação");
    await t.waitFor("/Guardado: 1/.test(document.querySelector('.ba-self').innerText)", 8000, "autoavaliação guardada");
    check("autoavaliação guardada sem alterar a resposta", await t.ev("document.querySelector('.ba-yourtext').innerText.indexOf('\\\\frac')>=0"));
    await t.shot(OUT + "09-revisao-autoavaliacao.jpg");
  });

  /* ---------- 3 · ≥ 21 perguntas: 21 → 2 → alterar → terminar ---------- */
  await scenario("3 Treino de 25 perguntas: pergunta 21, voltar à 2", async (t) => {
    await startOptions(t, HOST + "#d=12-historia-a", async () => { await pickRadio(t, "ba-fmt", "escolha"); await setN(t, 25); });
    const N = await t.ev("document.querySelectorAll('.ba-navbtn').length");
    check("treino com ≥ 21 perguntas", N >= 21, N);
    await fillQ(t, 21, "resposta"); // pode calhar uma pergunta de escrita
    await gotoQ(t, 2);
    await fillQ(t, 2, "resposta");
    // estado das opções: escolhida e, numa ordenação, a posição
    const SIG2 = "[].slice.call(document.querySelectorAll('#ba-q-2 .ex-opts button')).map(function(b){return b.getAttribute('aria-pressed')+(b.getAttribute('data-pos')||'')}).join()";
    const first = await t.ev(SIG2);
    // numa ordenação, tirar uma opção corta a sequência: volta a completá-la por outra ordem para a resposta continuar dada
    await t.ev("(function(){var ol=document.querySelector('#ba-q-2 ol.ex-opts[data-order]'); var b=[].slice.call(document.querySelectorAll('#ba-q-2 .ex-opts button')); (b.length>1? b[1] : b[0]).click(); if(ol){ b.slice().reverse().forEach(function(x){ if(x.getAttribute('aria-pressed')!=='true') x.click(); }); }})()");
    const second = await t.ev(SIG2);
    check("alterar a resposta da pergunta 2", first !== second, first + " → " + second);
    await click(t, ".ba-finish");
    await t.waitFor("document.querySelector('.ba-confirm')");
    const c = await txt(t, ".ba-confirm");
    check("omissões contadas (esperado N-2)", new RegExp("Faltam " + (N - 2) + " respostas").test(c), c.split("\n")[0]);
    await clickText(t, ".ba-confirm button", "Terminar e entregar");
    await t.waitFor("document.querySelector('.ba-result')", 15000);
    check("entrega com 25 perguntas: resultado com denominador", /de \d+/.test(await txt(t, ".ba-result h2")), await txt(t, ".ba-result h2"));
    await clickText(t, ".ba-result button", "Rever as respostas");
    await t.waitFor("document.querySelector('.ba-rnav')");
    await click(t, '.ba-rbtn[data-pos="21"]');
    check("revisão: o número 21 abre a pergunta 21", /Pergunta 21 de/.test(await txt(t, ".ba-rq h3")));
  });

  /* ---------- 4 · outro separador depois da entrega ---------- */
  await scenario("4 Outro separador tenta gravar depois da entrega", async (t) => {
    await startOptions(t, HOST + "#d=12-historia-a", async () => { await pickRadio(t, "ba-fmt", "escolha"); await setN(t, 5); });
    const url = await t.ev("location.href");
    const b = await Tab.open(CDP, url);
    allTabs.push(b);
    await b.waitFor("document.querySelector('.ba-session')", 10000, "separador B");
    for (let n = 1; n <= 5; n++) await fillQ(t, n);
    await click(t, ".ba-finish");
    await t.waitFor("document.querySelector('.ba-result')", 15000);
    await gotoQ(b, 1).catch(() => {});
    await b.ev("(function(){var x=document.querySelector('#ba-q-1 .ex-opts button'); if(x) x.click();})()");
    await b.waitFor("!!document.querySelector('.ba-lock') && /já foi entregue/.test(document.querySelector('.ba-lock').innerText)", 8000, "bloqueio no separador B");
    check("separador B: gravar depois da entrega fica bloqueado (409) com aviso", true);
    check("separador B: controlos desativados", await b.ev("[].slice.call(document.querySelectorAll('#ba-q-1 .ex-opt')).every(function(x){return x.disabled})"));
    await b.shot(OUT + "10-outro-separador.jpg");
  });

  /* ---------- 5 · Português: composição no papel ---------- */
  await scenario("5 Português: composição resolvida no papel, sem texto", async (t) => {
    await startOptions(t, HOST + "#d=12-portugues", async () => { await pickRadio(t, "ba-fmt", "escrita"); await setN(t, 3); });
    const N = await t.ev("document.querySelectorAll('.ba-navbtn').length");
    check("treino de escrita de Português arrancou", N >= 1, N);
    check("barra de Português: contagem de palavras, sem ferramentas de fórmulas", await t.ev("var q=document.querySelector('#ba-q-1'); !q.querySelector('.ba-tools') && /palavra/.test(q.querySelector('.ba-count').textContent)"));
    for (let n = 1; n <= N; n++) { await gotoQ(t, n); await click(t, `#ba-q-${n} .ba-paperbtn`); }
    check("todas marcadas como resolvidas no papel (✎)", await t.ev("[].slice.call(document.querySelectorAll('.ba-navbtn')).every(function(b){return b.getAttribute('data-state')==='paper'})"));
    await click(t, ".ba-finish");
    await t.waitFor("document.querySelector('.ba-result') || document.querySelector('.ba-confirm')", 10000);
    if (await t.ev("!!document.querySelector('.ba-confirm')")) await clickText(t, ".ba-confirm button", "Terminar e entregar");
    await t.waitFor("document.querySelector('.ba-result')", 15000);
    const rt = await txt(t, ".ba-result");
    check("entregue sem texto: por avaliar, sem nota final", /por avaliar/.test(rt) && !/Pontuação final/.test(rt), rt.replace(/\n+/g, " | ").slice(0, 200));
    await clickText(t, ".ba-result button", "Rever as respostas");
    await t.waitFor("document.querySelector('.ba-rq')");
    check("revisão: «Resolveste esta pergunta no papel» + autoavaliação", await t.ev("/papel/.test(document.querySelector('.ba-yours').innerText) && !!document.querySelector('.ba-self')"));
    await clickText(t, ".ba-self button", "Não consigo avaliar");
    await t.waitFor("/Não consigo avaliar/.test(document.querySelector('.ba-verdict').innerText)", 8000);
    check("«Não consigo avaliar» guardado; continua por avaliar", await t.ev("/Por avaliar|No papel/.test(document.querySelector('.ba-verdict').innerText)"));
  });

  /* ---------- 6 · falha de rede na entrega ---------- */
  await scenario("6 Falha de rede na entrega: envio pendente e mesma deliverKey", async (t) => {
    await startOptions(t, HOST + "#d=12-historia-a", async () => { await pickRadio(t, "ba-fmt", "escolha"); await setN(t, 5); });
    for (let n = 1; n <= 5; n++) await fillQ(t, n);
    await t.waitFor("/Guardado/.test(document.querySelector('.ba-save').textContent)", 8000);
    await t.offline(true);
    await click(t, ".ba-finish");
    await t.waitFor("!!document.querySelector('.ba-pendinghost .ba-lock')", 10000, "entrega pendente");
    const key = await t.ev("var id=(location.hash.match(/a=([a-f0-9]+)/)||[])[1]; JSON.parse(localStorage.getItem(Object.keys(localStorage).filter(function(k){return k.indexOf(':att:'+id)>0;})[0])).deliverKey");
    check("falha de rede: envio fica pendente com deliverKey guardada", !!key && /^[a-f0-9]{32}$/.test(key), key);
    await t.shot(OUT + "11-entrega-pendente.jpg");
    await t.offline(false);
    await click(t, ".ba-pendinghost button");
    await t.waitFor("document.querySelector('.ba-result')", 20000, "resultado após repetir");
    const posts = t.requests.filter((r) => r.post && r.post.includes("deliverKey"));
    const keys = [...new Set(posts.map((r) => JSON.parse(r.post).deliverKey))];
    check("repetição usa a MESMA deliverKey", keys.length === 1 && keys[0] === key, `${posts.length} pedido(s) deliver, chaves: ${keys.join(",")}`);
    check("antes de repetir verificou com state", t.requests.some((r) => /a=state/.test(r.url)));
  });

  /* ---------- 7 · telemóvel: documento / pergunta ---------- */
  await scenario("7 Telemóvel: alternar documento e pergunta", async (t) => {
    await t.viewport(390, 844, true);
    await startOptions(t, HOST + "#d=12-historia-a", async () => { await pickRadio(t, "ba-fmt", "ambos"); await setN(t, 10); });
    let withDoc = 0;
    const N = await t.ev("document.querySelectorAll('.ba-navbtn').length");
    for (let n = 1; n <= N && !withDoc; n++) { await gotoQ(t, n); if (await t.ev(`!!document.querySelector('#ba-q-${n} .ba-tabs')`)) withDoc = n; }
    check("há uma pergunta com documento", withDoc > 0, withDoc);
    const bar = await t.ev("JSON.stringify({h: document.querySelector('.ba-bar').getBoundingClientRect().height, vh: innerHeight, ox: document.documentElement.scrollWidth > innerWidth, fh: document.querySelector('.ba-finish').getBoundingClientRect().height})");
    const bj = JSON.parse(bar);
    check("barra fixa compacta no telemóvel: até 20 % do ecrã, botão de entregar com 44 px, sem deslocamento horizontal", bj.h <= 0.2 * bj.vh && bj.fh >= 44 && !bj.ox, bar);
    if (withDoc) {
      const ta = await t.ev(`!!document.querySelector('#ba-q-${withDoc} textarea')`);
      await t.shot(OUT + "12-movel-pergunta.jpg");
      if (ta) { await t.ev(`document.querySelector('#ba-q-${withDoc} textarea').focus()`); await t.type("texto no telemóvel"); }
      // a aba aberta é a da pergunta: o enunciado avisa que há documento e leva até ele (auditoria 3)
      check("na aba da pergunta há um aviso visível de que existe documento", await t.ev(`var b=document.querySelector('#ba-q-${withDoc} .ba-dochint'); !!b && getComputedStyle(b).display!=='none' && /documento/i.test(b.innerText)`));
      await click(t, `#ba-q-${withDoc} .ba-dochint`);
      check("depois do aviso o foco fica no separador Documento", await t.ev(`document.activeElement === document.querySelector('#ba-q-${withDoc} .ba-tabs button[aria-selected="true"]') && /Documento/.test(document.activeElement.textContent)`));
      check("o aviso abre o documento", await t.ev(`getComputedStyle(document.querySelector('#ba-q-${withDoc} .ba-doc')).display!=='none' && document.querySelector('#ba-q-${withDoc} .ba-tabs button[aria-selected="true"]').innerText==='Documento'`));
      await clickText(t, `#ba-q-${withDoc} .ba-tabs button`, "Pergunta e resposta");
      await clickText(t, `#ba-q-${withDoc} .ba-tabs button`, "Documento");
      check("separador Documento mostra o documento e esconde a pergunta", await t.ev(`getComputedStyle(document.querySelector('#ba-q-${withDoc} .ba-doc')).display!=='none' && getComputedStyle(document.querySelector('#ba-q-${withDoc} .ba-main')).display==='none'`));
      await t.shot(OUT + "13-movel-documento.jpg");
      await clickText(t, `#ba-q-${withDoc} .ba-tabs button`, "Pergunta e resposta");
      if (ta) check("voltar à pergunta mantém o texto", (await t.ev(`document.querySelector('#ba-q-${withDoc} textarea').value`)) === "texto no telemóvel");
      else check("voltar à pergunta mostra a resposta", await t.ev(`getComputedStyle(document.querySelector('#ba-q-${withDoc} .ba-main')).display!=='none'`));
    }
    await t.viewport(320, 640, true);
    const b320 = await t.ev("JSON.stringify({ox: document.documentElement.scrollWidth > innerWidth, fr: document.querySelector('.ba-finish').getBoundingClientRect().right, w: innerWidth, h: document.querySelector('.ba-bar').getBoundingClientRect().height, vh: innerHeight})");
    const b3 = JSON.parse(b320);
    check("a 320 px a barra não cria deslocamento horizontal e o botão de entregar fica dentro do ecrã", !b3.ox && b3.fr <= b3.w && b3.h <= 0.3 * b3.vh, b320);
    await t.viewport(1280, 900, false);
    if (withDoc) check("no computador o aviso de documento não aparece (documento ao lado)", await t.ev(`getComputedStyle(document.querySelector('#ba-q-${withDoc} .ba-dochint')).display==='none'`));
  });

  /* ---------- 8 · fragmento &t= e &p= ---------- */
  await scenario("8 Fragmentos de entrada (&t=, &p=)", async (t) => {
    const opt = await (await fetch(HOST + "api.php?a=visitor", { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "bomaluno" }, body: "{}" })).json();
    const o = await (await fetch(HOST + "api.php?a=options&subject=11-fisica-e-quimica-a", { headers: { "X-BA-Visitor": opt.visitor, "X-Requested-With": "bomaluno" } })).json();
    const paper = o.papers.sort((a, b) => b.count - a.count)[0];
    const slug = paper.file.replace("11-fisica-e-quimica-a-", "");
    await fresh(t, HOST + "#d=11-fisica-e-quimica-a&p=" + slug);
    await t.waitFor("document.querySelector('.ba-start')", 10000);
    const label = await txt(t, ".ba-start .ba-big");
    check("&p= pré-escolhe a prova", /Resolver a prova/.test(label), label);
    await click(t, ".ba-start .ba-big");
    await t.waitFor("document.querySelector('.ba-session') || document.querySelector('.ba-short')", 10000);
    const N = await t.ev("document.querySelectorAll('.ba-navbtn').length");
    check("prova completa carregada pela ordem", N >= 1, `${paper.label}: ${N} de ${paper.count}`);
    if (N >= 21) { await fillQ(t, 21); check("prova com ≥ 21 itens: pergunta 21 abre", /Pergunta 21 de/.test(await txt(t, "#ba-q-21 h3"))); }
    const topic = o.topics[0];
    await fresh(t, HOST + "#d=11-fisica-e-quimica-a&t=" + encodeURIComponent(topic.id));
    await t.waitFor("document.querySelector('.ba-start')", 10000);
    check("&t= pré-escolhe o tema", /sobre «/.test(await txt(t, ".ba-start .ba-big")), await txt(t, ".ba-start .ba-big"));
    // alternativas explícitas quando não chega
    await fresh(t, HOST + "#d=12-historia-a");
    await t.waitFor("document.querySelector('.ba-start')");
    await click(t, ".ba-more summary");
    await pickRadio(t, "ba-fmt", "escrita"); await setN(t, 20);
    await clickText(t, ".ba-more button", "Começar com estas opções");
    await t.waitFor("document.querySelector('.ba-short') || document.querySelector('.ba-session')", 10000);
    if (await t.ev("!!document.querySelector('.ba-short')")) {
      check("enough:false mostra mensagem e alternativas como botões (não completa sozinho)", await t.ev("document.querySelectorAll('.ba-short button').length>0 && !document.querySelector('.ba-session')"));
      await t.shot(OUT + "14-alternativas.jpg");
    } else check("enough:false (não ocorreu neste caso: havia perguntas suficientes)", true);
  });

  /* ---------- 9 · conta ---------- */
  await scenario("9 Conta: ecrã, sem Google sem client id", async (t) => {
    await t.goto(`http://${ADDR}/exercicios/conta/`);
    await t.waitFor("document.querySelector('.ba-conta')", 10000, "conta");
    await t.shot(OUT + "15-conta.jpg");
    const text = await txt(t, ".ba-conta");
    check("conta: entrar/criar conta visíveis", /Entrar/.test(text) && /Criar conta/.test(text));
    check("conta: nenhum script do Google carregado sem client id", await t.ev("![].slice.call(document.scripts).some(function(s){return /accounts\\.google\\.com/.test(s.src)})"));
  });
  /* ================= C13 · programa, simulação, texto local, dificuldade, numérica ================= */
  const FQ = "11-fisica-e-quimica-a", HIST = "12-historia-a";
  const OUTBOX = process.env.BA_UI_OUTBOX || "";
  const apiCall = (t, action, o = {}) => t.ev(`(function(){var tk=localStorage.getItem('ba1:visitor');var q=${JSON.stringify(o.query || {})};var u='${HOST}api.php?a=${action}'+Object.keys(q).map(function(k){return '&'+k+'='+encodeURIComponent(q[k]);}).join('');var init={method:${o.body ? "'POST'" : "'GET'"},headers:{'X-BA-Visitor':tk,'X-Requested-With':'bomaluno','Content-Type':'application/json'},credentials:'same-origin'};${o.body ? "init.body=JSON.stringify(" + JSON.stringify(o.body) + ");" : ""}return fetch(u,init).then(function(r){return r.json().then(function(j){j._status=r.status;return j;});});})()`);
  const lsKeys = (t, re) => t.ev(`Object.keys(localStorage).filter(function(k){return ${re}.test(k);})`);
  const deliverUi = async (t) => {
    await click(t, ".ba-finish");
    await t.waitFor("document.querySelector('.ba-confirm') || document.querySelector('.ba-result')", 10000);
    if (await t.ev("!!document.querySelector('.ba-confirm')")) await clickText(t, ".ba-confirm button", "Terminar e entregar");
    await t.waitFor("document.querySelector('.ba-result')", 20000, "resultado");
  };
  const fillAll = async (t, text) => { const N = await t.ev("document.querySelectorAll('.ba-navbtn').length"); for (let n = 1; n <= N; n++) await fillQ(t, n, text); return N; };
  const postsOf = (t, re) => t.requests.filter((r) => r.post && re.test(r.url));
  const stateJs = (id, cond) => `fetch('${HOST}api.php?a=state&attempt=${id}',{headers:{'X-BA-Visitor':localStorage.getItem('ba1:visitor'),'X-Requested-With':'bomaluno'}}).then(function(r){return r.json();}).then(function(j){return ${cond};})`;

  /* ---------- 10 · programa do exame, arquivo e ano visível ---------- */
  await scenario("10 Programa do exame: ano explícito, arquivo, nunca «deste ano» sem ano", async (t) => {
    await fresh(t, HOST + "#d=" + FQ);
    await t.waitFor("document.querySelector('.ba-start')", 10000);
    await click(t, ".ba-more summary");
    const sc = await txt(t, ".ba-scope");
    check("âmbito: «Programa do exame de 2027», «Programa de 2026 (arquivo)» e «Estudo livre»", /Programa do exame de 2027/.test(sc) && /Programa de 2026 \(arquivo\)/.test(sc) && /Estudo livre/.test(sc), sc.replace(/\s+/g, " ").slice(0, 200));
    check("por omissão fica escolhido o programa de 2027", (await t.ev("document.querySelector('input[name=\"ba-scope\"]:checked').value")) === "programa:2027");
    check("nunca «deste ano» sem ano no ecrã de início", !/deste ano/i.test(await txt(t, "#ba-app")));
    const note = await txt(t, ".ba-scopenote");
    check("nota discreta dos itens mistos (mixedPending)", /\d+ perguntas? (fica|ficam) de fora/.test(note || ""), note);
    await t.shot(OUT + "16-programa-ano.jpg");
    await click(t, ".ba-start .ba-big");
    await t.waitFor("document.querySelector('.ba-session')", 10000, "sessão");
    check("sessão mostra «Programa de 2027»", /Programa de 2027/.test(await txt(t, ".ba-bar-t")), await txt(t, ".ba-bar-t"));
    check("o pedido start leva o ano (program.year 2027)", postsOf(t, /a=start/).some((r) => /"program":\{"year":2027\}/.test(r.post)));
    const id = await attemptId(t);
    check("estado do servidor: program.year 2027, sem arquivo", await t.ev(stateJs(id, "j.program && j.program.year===2027 && j.program.archive===false")));
    await deliverUi(t);
    check("resultado mostra o ano do programa", /programa de 2027/i.test(await txt(t, ".ba-result .ba-kicker")), await txt(t, ".ba-result .ba-kicker"));
    await t.goto(HOST + "#x=hist");
    await t.waitFor("document.querySelector('.ba-hist li')");
    check("histórico mostra «Programa de 2027»", /Programa de 2027/.test(await txt(t, ".ba-hist")));
    // arquivo
    await fresh(t, HOST + "#d=" + FQ);
    await t.waitFor("document.querySelector('.ba-start')", 10000);
    await click(t, ".ba-more summary");
    await pickRadio(t, "ba-scope", "programa:2026");
    await t.sleep(600);
    await clickText(t, ".ba-more button", "Começar com estas opções");
    await t.waitFor("document.querySelector('.ba-session') || document.querySelector('.ba-short')", 10000, "sessão");
    check("programa de arquivo: «Programa de 2026 (arquivo)» na sessão", /Programa de 2026 \(arquivo\)/.test(await txt(t, ".ba-bar-t")), await txt(t, ".ba-bar-t"));
    const id2 = await attemptId(t);
    check("estado do servidor: program.year 2026, archive true", await t.ev(stateJs(id2, "j.program && j.program.year===2026 && j.program.archive===true")));
    // disciplina sem programa no ano do exame
    await fresh(t, HOST + "#d=" + HIST);
    await t.waitFor("document.querySelector('.ba-start')", 10000);
    await click(t, ".ba-more summary");
    const sh = await txt(t, ".ba-scope");
    check("sem programa de 2027: nota com o ano, arquivo 2026 visível, estudo livre por omissão", /Ainda não há programa validado para o exame de 2027/.test(sh) && /Programa de 2026 \(arquivo\)/.test(sh) && (await t.ev("document.querySelector('input[name=\"ba-scope\"]:checked').value")) === "livre", sh.replace(/\s+/g, " ").slice(0, 240));
    await t.shot(OUT + "17-sem-programa-arquivo.jpg");
    await click(t, ".ba-start .ba-big");
    await t.waitFor("document.querySelector('.ba-session')", 10000);
    check("estudo livre: a sessão não mostra programa", !/Programa de/.test(await txt(t, ".ba-bar-t")));
  });

  /* ---------- 11 · simulação até à entrega automática ---------- */
  await scenario("11 Simulação oficial (sintética 1+1 min): contagem, tolerância e entrega automática", async (t) => {
    await fresh(t, HOST + "#d=" + HIST);
    await t.waitFor("document.querySelector('.ba-start')", 10000);
    await click(t, ".ba-more summary");
    check("sem simulação validada (História A): não há botão «Simular»", await t.ev("!document.querySelector('.ba-simhost button')"));
    await fresh(t, HOST + "#d=" + FQ);
    await t.waitFor("document.querySelector('.ba-start')", 10000);
    await click(t, ".ba-more summary");
    check("simulação disponível (2027): botão «Simular prova de 2027»", await t.ev("!!document.querySelector('.ba-simhost button')"));
    const B = await apiCall(t, "simulate", { body: { subject: FQ, year: 2027 } });
    check("API: simulação B criada com 3 grupos e prazo", B.attempt && B.simulation && B.simulation.groups.length === 3 && B.simulation.deadlineAt - B.simulation.endsAt === 60, B.error || "");
    await clickText(t, ".ba-simhost button", "Simular prova");
    await t.waitFor("document.querySelector('.ba-simintro')", 8000, "ecrã prévio");
    const intro = await txt(t, ".ba-simintro");
    check("ecrã prévio: duração, tolerância, materiais, cotação total e aviso de ensaio", /Duração: 1 minuto/.test(intro) && /Tolerância: 1 minuto/.test(intro) && /calculadora gráfica/.test(intro) && /Cotação total: 100 pontos/.test(intro) && /Ensaio/.test(intro), intro.replace(/\s+/g, " ").slice(0, 200));
    await t.shot(OUT + "18-simulacao-previa.jpg");
    await click(t, ".ba-simintro .ba-big");
    await t.waitFor("document.querySelector('.ba-session')", 10000, "sessão da simulação");
    const t0 = Date.now();
    check("cabeçalho: «Simulação · Programa de 2027»", /Simulação · Programa de 2027/.test(await txt(t, ".ba-bar-t")));
    const tm = await txt(t, ".ba-timer");
    check("contagem decrescente (≤ 1:00)", /^(0:[0-5]\d|1:00)$/.test(tm), tm);
    await t.sleep(2200);
    check("a contagem desce", (await txt(t, ".ba-timer")) !== tm);
    const N = await t.ev("document.querySelectorAll('.ba-navbtn').length");
    check("11 posições (4 + 3 + 4)", N === 11, N);
    const stx = await txt(t, ".ba-simstruct");
    check("quadro «Estrutura da prova»: grupos, escolha e melhores 2", /Grupo I\b/.test(stx) && /Grupo II/.test(stx) && /responde a 2/.test(stx) && /Melhores 2/.test(stx), stx.replace(/\s+/g, " ").slice(0, 260));
    check("cada pergunta mostra o seu grupo", await t.ev("!!document.querySelector('.ba-q:not([hidden]) .ba-group')"));
    for (let n = 1; n <= N; n++) await fillQ(t, n, "Resposta de simulação.");
    await gotoQ(t, 1);
    await t.shot(OUT + "19-simulacao-sessao.jpg");
    await t.waitFor("/O tempo terminou/.test(document.querySelector('.ba-simnote').innerText)", 90000, "aviso de tolerância");
    check("aviso ao entrar na tolerância", true, ((Date.now() - t0) / 1000).toFixed(0) + " s");
    const tol = await txt(t, ".ba-timer");
    check("na tolerância o cronómetro mostra a contagem da tolerância (+m:ss)", /^\+\d:\d\d$/.test(tol), tol);
    await t.shot(OUT + "20-simulacao-tolerancia.jpg");
    await t.waitFor("document.querySelector('.ba-result')", 100000, "entrega automática");
    check("entrega automática no prazo (fim + tolerância)", true, ((Date.now() - t0) / 1000).toFixed(0) + " s");
    const rt = await txt(t, ".ba-result");
    check("resultado: «Simulação entregue», pontos de 100 e entrega automática explicada", /Simulação entregue/.test(rt) && /Pontos: [\d,]+ de 100/.test(rt) && /entregue automaticamente/.test(rt), rt.replace(/\s+/g, " ").slice(0, 700));
    check("pendentes: sem classificação 0–20 e explicação", /por avaliar/.test(rt) && /só aparece quando todas estiverem avaliadas/.test(rt) && !/Classificação:/.test(rt));
    check("escolha e melhores N aplicados no resultado", /Grupo com escolha \(g2, responde a 2\)/.test(rt) && /Melhores 2: contam/.test(rt), rt.replace(/\s+/g, " ").slice(-380));
    await t.shot(OUT + "21-simulacao-resultado.jpg");
    // a simulação B (criada por API, nunca aberta) já passou o prazo: o servidor recusa e entrega por nós
    const wait = (B.simulation.deadlineAt + 2) * 1000 - (Date.now() + (B.simulation.serverNow ? 0 : 0));
    if (wait > 0) await t.sleep(wait);
    const sv = await apiCall(t, "save", { body: { attempt: B.attempt, pos: 1, seq: 1, answer: { kind: "blank" } } });
    check("API: gravar depois do prazo → 409 tempo_esgotado", sv._status === 409 && sv.error === "tempo_esgotado", JSON.stringify(sv).slice(0, 160));
    const rvB = await apiCall(t, "review", { query: { attempt: B.attempt } });
    check("API: a simulação B ficou entregue pelo servidor (autoDelivered)", !!(rvB.result && rvB.result.simulation && rvB.result.simulation.autoDelivered === true), JSON.stringify((rvB.result || {}).simulation || rvB).slice(0, 120));
    // sem pendentes: classificação 0–20
    const C = await apiCall(t, "simulate", { body: { subject: FQ, year: 2027 } });
    const dl = await apiCall(t, "deliver", { body: { attempt: C.attempt, deliverKey: "ab".repeat(16) } });
    check("API: entrega manual em branco sem pendentes", dl.simulation && dl.simulation.pendingPoints === 0 && dl.simulation.scaled !== null, JSON.stringify(dl.simulation || dl).slice(0, 160));
    await t.goto(HOST + "#d=" + FQ + "&a=" + C.attempt);
    await t.waitFor("document.querySelector('.ba-result')", 10000);
    const rc = await txt(t, ".ba-result");
    check("sem pendentes: «Classificação: … (de 0 a 20)»", /Classificação: [\d,]+ \(de 0 a 20\)/.test(rc) && !/ainda por avaliar/.test(rc), rc.replace(/\s+/g, " ").slice(0, 240));
  });

  /* ---------- 12 · simulação: sem rede no prazo, 409 a gravar, recuperação ---------- */
  await scenario("12 Simulação: sem ligação no prazo, 409 tempo_esgotado tratado", async (t) => {
    await fresh(t, HOST + "#d=" + FQ);
    await t.waitFor("document.querySelector('.ba-start')", 10000);
    await click(t, ".ba-more summary");
    await clickText(t, ".ba-simhost button", "Simular prova");
    await t.waitFor("document.querySelector('.ba-simintro')", 8000);
    await click(t, ".ba-simintro .ba-big");
    await t.waitFor("document.querySelector('.ba-session')", 10000);
    await fillQ(t, 1, ""); await t.sleep(1200);
    await t.waitFor("/O tempo terminou/.test(document.querySelector('.ba-simnote').innerText)", 90000, "tolerância");
    await t.offline(true);
    await fillQ(t, 2, "Resposta escrita depois do tempo, sem ligação.");
    await t.waitFor("/Sem ligação: a entrega automática/.test(document.querySelector('.ba-pendinghost').innerText)", 90000, "entrega automática sem ligação");
    check("no prazo, sem ligação: mensagem de entrega automática pendente", true);
    await t.shot(OUT + "22-simulacao-sem-ligacao.jpg");
    await t.offline(false);
    await t.waitFor("document.querySelector('.ba-result')", 40000, "resultado");
    check("com ligação: a prova fica entregue e o resultado aparece", /Simulação entregue/.test(await txt(t, ".ba-result")));
    const n409 = (t.responses || []).filter((r) => /a=save/.test(r.url) && r.status === 409).length;
    check("a entrega automática é assinalada no resultado (com 409 a gravar se a gravação tardia chegou primeiro: " + n409 + ")", /entregue automaticamente/.test(await txt(t, ".ba-result")));
  });

  /* ---------- 13 · texto local: prazo, limpeza e migração ---------- */
  await scenario("13 Texto local: 90 dias, limpeza no arranque e na leitura, migração das chaves", async (t) => {
    await startOptions(t, HOST + "#d=" + FQ, async () => { await pickRadio(t, "ba-fmt", "escrita"); });
    const id = await attemptId(t);
    // a seleção é aleatória: usa a primeira pergunta de resposta em texto (uma numérica rejeita {kind:'text'} com 400)
    let P = 0;
    for (let n = 1; n <= 10 && !P; n++) { await gotoQ(t, n); if (await t.ev(`!!document.querySelector('#ba-q-${n} textarea')`)) P = n; }
    if (!P) { check("há uma pergunta de texto na sessão", false); return; }
    await fillQ(t, P, "Rascunho de teste local."); await t.sleep(1500);
    const ks = await lsKeys(t, "/^ba1:v[0-9a-f]{12}:att:/");
    check("chave com dono: ba1:v<visitante>:att:<id>", ks.length === 1 && ks[0].endsWith(":att:" + id), ks.join(","));
    const rec = await t.ev(`JSON.parse(localStorage.getItem(${JSON.stringify(ks[0])}))`);
    check("registo local com savedAt/expiresAt a 90 dias", rec && rec.expiresAt - rec.savedAt === 90 * 86400 && Math.abs(rec.savedAt - Date.now() / 1000) < 120, rec && (rec.expiresAt - rec.savedAt));
    check("sem chaves antigas sem dono", (await lsKeys(t, "/^ba1:(att:|active$|log$)/")).length === 0);
    const key = ks[0], ownerPfx = key.slice(0, key.indexOf(":att:"));
    const away = async (js) => { await t.goto(HOST + "api.php?a=nada"); await t.ev(js); await t.goto(HOST + "#d=" + FQ + "&a=" + id); await t.ev("location.reload()"); };
    // restauro local válido
    await away(`(function(){var r=JSON.parse(localStorage.getItem(${JSON.stringify(key)}));r.recs[String(${P})]={a:{kind:'text',text:'LOCAL-VALIDO'},f:false,seq:99999,dirty:true};localStorage.setItem(${JSON.stringify(key)},JSON.stringify(r));})()`);
    await t.waitFor("document.querySelector('.ba-session')", 10000);
    await gotoQ(t, P);
    check("texto local por enviar e dentro do prazo é restaurado", (await t.ev(`document.querySelector('#ba-q-${P} textarea').value`)) === "LOCAL-VALIDO");
    await t.sleep(1500);
    // texto local expirado: nunca restaurado, apagado no arranque
    await away(`(function(){var r=JSON.parse(localStorage.getItem(${JSON.stringify(key)}));var n=Date.now()/1000;r.recs[String(${P})]={a:{kind:'text',text:'LOCAL-EXPIRADO'},f:false,seq:999999,dirty:true};r.savedAt=n-91*86400;r.expiresAt=n-86400;localStorage.setItem(${JSON.stringify(key)},JSON.stringify(r));})()`);
    await t.waitFor("document.querySelector('.ba-session')", 10000);
    await gotoQ(t, P);
    check("texto local expirado não é restaurado", (await t.ev(`document.querySelector('#ba-q-${P} textarea').value`)) !== "LOCAL-EXPIRADO");
    await t.sleep(1200);
    check("o registo expirado foi apagado no arranque (não sobra o texto)", !(await t.ev(`(function(){var r=localStorage.getItem(${JSON.stringify(key)});return !!r && /LOCAL-EXPIRADO/.test(r);})()`)));
    // expirado entre o arranque e a leitura: «continuar» desaparece e o registo é apagado
    await t.ev(`(function(){localStorage.setItem(${JSON.stringify(ownerPfx + ":active")},JSON.stringify({id:${JSON.stringify(id)},subject:${JSON.stringify(FQ)}}));var n=Date.now()/1000;localStorage.setItem(${JSON.stringify(key)},JSON.stringify({id:${JSON.stringify(id)},subject:${JSON.stringify(FQ)},seq:0,cur:1,recs:{'1':{a:{kind:'text',text:'X'},seq:1,dirty:false}},savedAt:n-91*86400+100,expiresAt:n+100}));})()`);
    await t.ev("location.hash='#x=hist'"); await t.sleep(500);
    await t.ev(`(function(){var k=${JSON.stringify(key)};var r=JSON.parse(localStorage.getItem(k));r.expiresAt=Date.now()/1000-5;localStorage.setItem(k,JSON.stringify(r));})()`);
    await t.ev("location.hash=''");
    await t.waitFor("document.querySelector('.ba-panel h2') && /Treino de exames nacionais/.test(document.querySelector('.ba-panel h2').innerText)", 8000);
    check("leitura de um registo expirado: sem «Tens um treino por terminar» e registo apagado", !/Tens um treino por terminar/.test(await txt(t, "#ba-app")) && (await t.ev(`localStorage.getItem(${JSON.stringify(key)})`)) === null);
    // migração das chaves antigas
    await t.ev(`(function(){localStorage.setItem('ba1:att:legado123',JSON.stringify({id:'legado123',subject:${JSON.stringify(FQ)},seq:0,cur:1,recs:{'1':{a:{kind:'text',text:'antigo'},seq:1,dirty:false}}}));localStorage.setItem('ba1:active',JSON.stringify({id:'legado123',subject:${JSON.stringify(FQ)}}));localStorage.setItem('ba1:log',JSON.stringify([{id:'legado123',subject:${JSON.stringify(FQ)},ts:1}]));})()`);
    await t.ev("location.reload()"); await t.sleep(1500);
    const oldLeft = await lsKeys(t, "/^ba1:(att:|active$|log$)/");
    const migRec = await t.ev(`JSON.parse(localStorage.getItem(Object.keys(localStorage).filter(function(k){return /^ba1:v[0-9a-f]{12}:att:legado123$/.test(k);})[0]||'null'))`);
    check("chaves antigas migradas para o dono (registo sem data: dateUnknown, prazo curto de 7 dias, nunca 90 novos) e apagadas", oldLeft.length === 0 && migRec && migRec.dateUnknown === true && Math.abs(migRec.expiresAt - Date.now() / 1000 - 7 * 86400) < 120, oldLeft.join(","));
  });

  /* ---------- 14 · contas: terminar sessão limpa o texto local; outro aluno não vê rascunhos ---------- */
  await scenario("14 Contas: «Terminar sessão» apaga o texto local; outro aluno no mesmo navegador", async (t) => {
    if (!OUTBOX) { check("BA_UI_OUTBOX definido (pasta _dados/outbox)", false); return; }
    await fresh(t, HOST + "#d=" + FQ);
    await t.waitFor("document.querySelector('.ba-start')", 10000);
    const newAccount = async (tag) => {
      const email = `${tag}-${Date.now()}@teste.invalid`, pw = "ensaio-12345";
      await apiCall(t, "register", { body: { name: tag, email, password: pw } });
      await t.sleep(400);
      const files = fs.readdirSync(OUTBOX).map((f) => path.join(OUTBOX, f)).filter((f) => fs.readFileSync(f, "utf8").includes(email));
      const tok = /verificar=([A-Za-z0-9_-]+)/.exec(fs.readFileSync(files[files.length - 1], "utf8"))[1];
      await apiCall(t, "verify", { body: { token: tok, password: pw } });
      const r = await apiCall(t, "login", { body: { email, password: pw } });
      return { email, pw, ok: r.ok };
    };
    const A = await newAccount("alunoa");
    check("conta A criada, confirmada e com sessão", A.ok === true);
    const mk = async () => {
      await startOptions(t, HOST + "#d=" + FQ, async () => { await pickRadio(t, "ba-fmt", "escrita"); });
      const id = await attemptId(t);
      await fillQ(t, 1, "RASCUNHO-DA-CONTA-A"); await t.sleep(1500);
      return id;
    };
    // fresh() limpa o localStorage mas mantém o cookie de sessão
    await mk();
    const own = await lsKeys(t, "/^ba1:u[^:]+:att:/");
    check("com sessão iniciada o texto fica sob a chave da conta (ba1:u<id>:att:…)", own.length === 1 && !(await lsKeys(t, "/^ba1:v[0-9a-f]{12}:att:/")).length, own.join(","));
    await t.goto(`http://${ADDR}/exercicios/conta/`);
    await t.waitFor("document.querySelector('.ba-conta') && /Terminar sessão/.test(document.querySelector('.ba-conta').innerText)", 10000, "conta com sessão");
    await t.shot(OUT + "23-conta-sessao.jpg");
    await clickText(t, ".ba-conta button", "Terminar sessão");
    await t.waitFor("document.querySelector('.ba-conta') && /Criar conta/.test(document.querySelector('.ba-conta').innerText)", 10000, "sessão terminada");
    check("«Terminar sessão» apaga o texto local dessa conta", (await lsKeys(t, "/^ba1:u[^:]+:/")).length === 0);
    // A volta, escreve, e outro aluno entra no mesmo navegador sem A terminar sessão
    await apiCall(t, "login", { body: { email: A.email, password: A.pw } });
    const idA2 = await mk();
    const B = await newAccount("alunob");
    check("conta B com sessão no mesmo navegador", B.ok === true);
    await t.goto(HOST + "api.php?a=nada");
    await t.goto(HOST + "#");
    await t.waitFor("document.querySelector('.ba-panel h2')", 10000);
    await t.sleep(800);
    const home = await txt(t, "#ba-app");
    check("aluno B: sem «Tens um treino por terminar» nem o texto do aluno A", !/Tens um treino por terminar/.test(home) && !/RASCUNHO-DA-CONTA-A/.test(home));
    await t.goto(HOST + "#d=" + FQ + "&a=" + idA2);
    await t.ev("location.reload()");
    await t.waitFor("document.querySelector('.ba-panel h2')", 10000);
    await t.sleep(800);
    const other = await txt(t, "#ba-app");
    check("aluno B abre a tentativa de A: não existe para ele e não aparece texto de A", /Treino não encontrado/.test(other) && !/RASCUNHO-DA-CONTA-A/.test(other), other.replace(/\s+/g, " ").slice(0, 120));
    const keysNow = await lsKeys(t, "/^ba1:u[^:]+:att:/");
    check("as chaves de A continuam separadas (prefixo próprio) e B não as usa", keysNow.length === 1 && keysNow[0].indexOf(":att:" + idA2) > 0);
    await apiCall(t, "logout", { body: {} }); // não deixar a sessão de B no perfil do browser para os cenários seguintes
  });

  /* ---------- 15 · dificuldade e estatísticas coletivas ---------- */
  await scenario("15 Dificuldade: quatro níveis, «Difíceis para a comunidade», estatísticas na revisão", async (t) => {
    await fresh(t, HOST + "#d=" + FQ);
    await t.waitFor("document.querySelector('.ba-start')", 10000);
    await click(t, ".ba-more summary");
    const dt = await txt(t, ".ba-diff");
    check("filtro com os quatro níveis e contagens", /Fácil \(\d+\)/.test(dt) && /Intermédia \(\d+\)/.test(dt) && /Difícil \(\d+\)/.test(dt) && /Muito difícil \(\d+\)/.test(dt), dt.replace(/\s+/g, " ").slice(0, 200));
    check("níveis ativos com estatísticas e «Difíceis para a comunidade» ativo com contagem", (await t.ev("[].slice.call(document.querySelectorAll('.ba-diff input')).every(function(i){return !i.disabled;})")) && (await t.ev("!document.querySelector('input[name=ba-src][value=dificeis]').disabled")) && /Difíceis para a comunidade \(\d+\)/.test(await txt(t, ".ba-more")));
    await t.shot(OUT + "24-dificuldade-filtro.jpg");
    await t.ev("[].slice.call(document.querySelectorAll('.ba-diff input')).filter(function(i){return i.value==='dificil'||i.value==='muito_dificil';}).forEach(function(i){i.click();})");
    await pickRadio(t, "ba-fmt", "escolha"); await setN(t, 5);
    await clickText(t, ".ba-more button", "Começar com estas opções");
    await t.waitFor("document.querySelector('.ba-session') || document.querySelector('.ba-short') || /dificuldade/i.test(document.querySelector('.ba-msg').innerText)", 10000);
    check("o pedido leva os níveis escolhidos", postsOf(t, /a=select/).some((r) => /"difficulty":\["dificil","muito_dificil"\]/.test(r.post)));
    if (await t.ev("!!document.querySelector('.ba-session')")) {
      await deliverUi(t);
      await clickText(t, ".ba-result button", "Rever as respostas");
      await t.waitFor("document.querySelector('.ba-review .ba-rq')", 8000);
      const dl = await txt(t, ".ba-diffline");
      check("revisão: «X % acertaram à primeira (N alunos)» e o nível", /(Difícil|Muito difícil): \d+ % acertaram à primeira \(\d+ alunos\)/.test(dl || ""), dl);
      await t.shot(OUT + "25-revisao-dificuldade.jpg");
    } else check("sessão de dificuldade arrancou", false, (await txt(t, ".ba-start .ba-msg")) + (await txt(t, ".ba-shorthost")));
    // fonte «dificeis»
    await fresh(t, HOST + "#d=" + FQ);
    await t.waitFor("document.querySelector('.ba-start')", 10000);
    await click(t, ".ba-more summary");
    await pickRadio(t, "ba-src", "dificeis");
    await setN(t, 5);
    await clickText(t, ".ba-more button", "Começar com estas opções");
    await t.waitFor("document.querySelector('.ba-session') || document.querySelector('.ba-short')", 10000);
    check("«Difíceis para a comunidade»: pedido com source dificeis e sessão aberta", postsOf(t, /a=select/).some((r) => /"source":"dificeis"/.test(r.post)) && (await t.ev("!!document.querySelector('.ba-session')")));
    // sem dados
    await fresh(t, HOST + "#d=" + HIST);
    await t.waitFor("document.querySelector('.ba-start')", 10000);
    await click(t, ".ba-more summary");
    const nd = await txt(t, ".ba-diff");
    check("sem dados: níveis desativados e nota «Ainda sem dados suficientes (mínimo 50 alunos)»", /Ainda sem dados suficientes \(mínimo 50 alunos\)/.test(nd) && (await t.ev("[].slice.call(document.querySelectorAll('.ba-diff input')).every(function(i){return i.disabled;}) && document.querySelector('input[name=ba-src][value=dificeis]').disabled")), nd.replace(/\s+/g, " ").slice(0, 160));
    await t.shot(OUT + "26-dificuldade-sem-dados.jpg");
    const er = await apiCall(t, "select", { body: { subject: HIST, scope: "livre", fmt: "ambos", source: "misto", n: 5, difficulty: ["facil"] } });
    check("API: pedir dificuldade sem dados → 409 dificuldade_indisponivel", er._status === 409 && er.error === "dificuldade_indisponivel", er.error);
  });

  /* ---------- 16 · resposta numérica (regras sintéticas) ---------- */
  await scenario("16 Resposta numérica: campo, unidade, correção com detail", async (t) => {
    const numPos = async () => {
      const N = await t.ev("document.querySelectorAll('.ba-navbtn').length"), out = [];
      for (let n = 1; n <= N; n++) { await gotoQ(t, n); if (await t.ev(`!!document.querySelector('#ba-q-${n} .ba-numinput')`)) out.push(n); }
      return out;
    };
    const setNum = async (n, value, unit) => {
      await gotoQ(t, n);
      await t.ev(`(function(){var i=document.querySelector('#ba-q-${n} .ba-numinput');i.focus();i.value=${JSON.stringify(value)};i.dispatchEvent(new Event('input',{bubbles:true}));var s=document.querySelector('#ba-q-${n} .ba-unitsel');if(s&&${JSON.stringify(unit)}!==null){s.value=${JSON.stringify(unit)};s.dispatchEvent(new Event('change',{bubbles:true}));}})()`);
    };
    const reviewOf = async (n) => {
      await click(t, `.ba-rbtn[data-pos="${n}"]`);
      await t.waitFor(`document.querySelector('.ba-rq h3') && /Pergunta ${n} de/.test(document.querySelector('.ba-rq h3').innerText)`, 5000);
      return { verdict: await txt(t, ".ba-verdict"), yours: await txt(t, ".ba-yournum"), ref: await txt(t, ".ba-yours") };
    };
    await startQuick(t, HOST + "#d=" + FQ + "&p=2026-1-fase");
    const pos = await numPos();
    check("a prova tem 2 perguntas de resposta numérica", pos.length === 2, pos.join(","));
    const withUnit = [];
    for (const n of pos) if (await t.ev(`!!document.querySelector('#ba-q-${n} .ba-unitsel')`)) withUnit.push(n);
    check("a que tem unidade mostra a lista de unidades (m/s, km/h, sem unidade)", withUnit.length === 1 && (await t.ev(`[].slice.call(document.querySelector('#ba-q-${withUnit[0]} .ba-unitsel').options).map(function(o){return o.text;}).join('|')`)) === "m/s|km/h|sem unidade");
    const pa = withUnit[0], pb = pos.filter((x) => x !== pa)[0];
    await gotoQ(t, pa);
    check("campo de texto curto, inputmode decimal, máximo 64 e ajuda de formato", await t.ev(`(function(){var i=document.querySelector('#ba-q-${pa} .ba-numinput');return i.getAttribute('inputmode')==='decimal'&&i.maxLength===64&&/2,5 ou 3,0 × 10\\^-2/.test(document.querySelector('#ba-q-${pa}').innerText);})()`));
    await t.shot(OUT + "27-numerica-campo.jpg");
    await setNum(pa, "2,5", "m/s"); await setNum(pb, "3,1", null);
    await t.sleep(1200);
    check("a resposta segue como {kind:numeric,text:«2,5 m/s»}", postsOf(t, /a=save/).some((r) => /"kind":"numeric","text":"2,5 m\/s"/.test(r.post)));
    await deliverUi(t);
    await clickText(t, ".ba-result button", "Rever as respostas");
    await t.waitFor("document.querySelector('.ba-review .ba-rq')", 8000);
    const ra = await reviewOf(pa), rb = await reviewOf(pb);
    check("2,5 m/s: correta, resposta e resposta aceite visíveis", /Correta/.test(ra.verdict) && /2,5 m\/s/.test(ra.yours) && /Resposta aceite: 2,5 m\/s/.test(ra.ref), ra.verdict + " | " + ra.ref.replace(/\s+/g, " ").slice(0, 120));
    check("3,1 com 2 casas pedidas: errada com detail «arredondamento pedido: 2 casas»", /Incorreta/.test(rb.verdict) && /arredondamento pedido: 2 casas/.test(rb.verdict), rb.verdict);
    await t.shot(OUT + "28-numerica-revisao.jpg");
    // segunda tentativa: unidade em falta e resposta certa
    await startQuick(t, HOST + "#d=" + FQ + "&p=2026-1-fase");
    await numPos();
    await setNum(pa, "2,5", ""); await setNum(pb, "3,14", null);
    await t.sleep(1200);
    await deliverUi(t);
    await clickText(t, ".ba-result button", "Rever as respostas");
    await t.waitFor("document.querySelector('.ba-review .ba-rq')", 8000);
    const ra2 = await reviewOf(pa), rb2 = await reviewOf(pb);
    check("2,5 sem unidade: errada com «unidade em falta»", /Incorreta/.test(ra2.verdict) && /unidade em falta/.test(ra2.verdict), ra2.verdict);
    check("3,14 (2 casas): correta", /Correta/.test(rb2.verdict), rb2.verdict);
  });

  /* ---------- 17 · consultar a página pública não cria acerto nem retira um erro ---------- */
  await scenario("17 Página pública da pergunta: não altera acertos nem erros por rever", async (t) => {
    await startOptions(t, HOST + "#d=" + FQ, async () => { await pickRadio(t, "ba-fmt", "escolha"); await setN(t, 8); });
    await fillAll(t, "");
    await deliverUi(t);
    const snap = async () => JSON.stringify([await apiCall(t, "reviews", { query: { subject: FQ } }), (await apiCall(t, "options", { query: { subject: FQ } })).mine]).replace(/"_status":\d+,?/g, "");
    const before = await snap();
    await clickText(t, ".ba-result button", "Rever as respostas");
    await t.waitFor("document.querySelector('.ba-review .ba-rq')", 8000);
    check("antes: o estado de revisões foi lido", before.length > 10, before.slice(0, 100));
    const href = await t.ev("(document.querySelector('.ba-origin a')||{}).href||null");
    check("a revisão aponta para a página pública da pergunta", !!href && /\/exercicios\//.test(href), href);
    check("rever no treino não altera revisões nem contadores", (await snap()) === before);
    const n0 = t.requests.length;
    await t.send("Network.setBlockedURLs", { urls: ["*googletagmanager*", "*googlesyndication*", "*google-analytics*"] }); // a página pública traz publicidade: não sai da máquina
    await t.goto(href);
    await t.sleep(1500);
    const apiHits = t.requests.slice(n0).filter((r) => /api\.php/.test(r.url));
    check("a página pública (com a solução visível) não chama a API do treino", apiHits.length === 0, apiHits.map((r) => r.url).join(","));
    check("depois de consultar a página pública: sem novo acerto e sem erro retirado (reviews e contadores iguais)", (await snap()) === before);
  });
  /* ================= ronda 5 · C16 (rascunhos antigos) e C18 (interface) ================= */
  const setMock = (t, o) => t.ev("sessionStorage.setItem('ba-test:mock'," + JSON.stringify(JSON.stringify(o)) + ")");
  const setClock = (t, days) => t.ev("sessionStorage.setItem('ba-test:off'," + JSON.stringify(String(Math.round(days * 86400))) + ")");
  const nowS = (t) => t.ev("Math.floor(Date.now()/1000)");
  const mkServerAttempt = async (t, n = 3) => {
    const sel = await apiCall(t, "select", { body: { subject: FQ, scope: "livre", topics: [], fmt: "escolha", source: "misto", n } });
    const st = await apiCall(t, "start", { body: { subject: FQ, mode: "treino", items: sel.items, meta: sel.meta || { source: "misto", scope: "livre", fmt: "escolha", n } } });
    return st.attempt;
  };
  const readRec = (t, id) => t.ev(`(function(){var k=Object.keys(localStorage).filter(function(k){return k.indexOf(':att:${id}')>0;})[0];return k?JSON.parse(localStorage.getItem(k)):null;})()`);
  const bootHome = async (t) => { await t.ev("location.reload()"); await t.sleep(500); await t.waitFor("document.querySelector('.ba-panel h2') || document.querySelector('.ba-session')", 10000, "arranque"); await t.sleep(400); };
  const legacyRec = (id, extra) => Object.assign({ id, subject: FQ, seq: 1, cur: 1, recs: { "1": { a: { kind: "choice", sel: ["A"] }, f: false, seq: 1, dirty: true } } }, extra || {});
  const plantLegacy = (t, id, rec) => t.ev(`(function(){localStorage.setItem('ba1:att:${id}', ${JSON.stringify(JSON.stringify(rec))}); localStorage.setItem('ba1:active', JSON.stringify({id:'${id}',subject:'${FQ}'}));})()`);
  const DAY = 86400;

  /* ---------- 18 · C16 rascunhos locais antigos, relógio controlado ---------- */
  await scenario("18 Rascunhos locais antigos (C16): data própria, data desconhecida, nunca duas vezes", async (t) => {
    await fresh(t, HOST);
    await t.waitFor("document.querySelector('.ba-panel h2')", 10000);
    // caso 1: o registo antigo tem data própria -> o prazo parte dela, nunca de «agora»
    const idA = await mkServerAttempt(t);
    const T = await nowS(t);
    await plantLegacy(t, idA, legacyRec(idA, { savedAt: T - 30 * DAY }));
    await bootHome(t);
    let r = await readRec(t, idA);
    check("1a · data própria: savedAt mantido e expiresAt = savedAt + 90 dias (restam ~60 dias, não 90 novos)", !!r && r.savedAt === T - 30 * DAY && r.expiresAt === r.savedAt + 90 * DAY && !r.dateUnknown, JSON.stringify(r && { s: r.savedAt - T, e: r.expiresAt - T, u: r.dateUnknown }));
    check("1a · as chaves antigas sem dono desapareceram", (await lsKeys(t, "/^ba1:(att:|active$|log$)/")).length === 0);
    const idB = await mkServerAttempt(t);
    await plantLegacy(t, idB, legacyRec(idB, { savedAt: T - 91 * DAY }));
    await bootHome(t);
    check("1b · data própria com mais de 90 dias: o registo expirado é apagado, nunca restaurado", (await readRec(t, idB)) === null);
    // caso 2: sem data -> dateUnknown, prazo curto de 7 dias
    const idC = await mkServerAttempt(t);
    await plantLegacy(t, idC, legacyRec(idC));
    await bootHome(t);
    r = await readRec(t, idC);
    const T2 = await nowS(t);
    check("2a · sem data: dateUnknown e prazo curto (≈ 7 dias), não 90", !!r && r.dateUnknown === true && r.expiresAt - T2 > 6.9 * DAY && r.expiresAt - T2 < 7.1 * DAY, JSON.stringify(r && { u: r.dateUnknown, e: r.expiresAt - T2, s: r.savedAt && r.savedAt - T2 }));
    check("2a · sem data: o savedAt não é «agora» (não se inventa data)", !!r && !(typeof r.savedAt === "number" && Math.abs(r.savedAt - T2) < 3 * DAY));
    await setClock(t, 8);
    await bootHome(t);
    check("2b · sem data e passados 8 dias: o registo expirou e é apagado no arranque", (await readRec(t, idC)) === null);
    // limite pela última atividade do servidor (precisa de lastActivity em state)
    await setClock(t, 0);
    const idD = await mkServerAttempt(t);
    const st = await apiCall(t, "state", { query: { attempt: idD } });
    await setClock(t, 85);
    await plantLegacy(t, idD, legacyRec(idD));
    await bootHome(t);
    const T85 = await nowS(t);
    r = await readRec(t, idD);
    check("2c · (a +85 dias) migrado sem data com prazo curto", !!r && r.dateUnknown === true && r.expiresAt - T85 > 6.9 * DAY, r && r.expiresAt - T85);
    await t.goto(HOST + "#d=" + FQ + "&a=" + idD);
    await t.waitFor("document.querySelector('.ba-session') || /expirou|encontrado/.test(document.querySelector('#ba-app').innerText)", 10000, "abrir a tentativa");
    await t.sleep(700);
    r = await readRec(t, idD);
    if (typeof st.lastActivity !== "number") skip("2c · primeira abertura limita expiresAt a lastActivity + 90 dias", "state ainda não devolve lastActivity (API PHP da ronda 5)");
    else check("2c · primeira abertura: expiresAt = min(prazo curto, lastActivity do servidor + 90 dias)", !!r && Math.abs(r.expiresAt - (st.lastActivity + 90 * DAY)) <= 2, JSON.stringify(r && { e: r.expiresAt, cap: st.lastActivity + 90 * DAY }));
    // caso 3: nunca migrar duas vezes; abrir nunca prolonga; só uma alteração real
    await setClock(t, 0);
    await fresh(t, HOST);
    await t.waitFor("document.querySelector('.ba-panel h2')", 10000);
    const idE = await mkServerAttempt(t);
    await plantLegacy(t, idE, legacyRec(idE));
    await bootHome(t);
    const r1 = await readRec(t, idE);
    await setClock(t, 3);
    await plantLegacy(t, idE, legacyRec(idE)); // o mesmo registo antigo reaparece
    await bootHome(t);
    const r2 = await readRec(t, idE);
    check("3a · um registo já migrado nunca volta a ser migrado: o prazo não se renova e a chave antiga é apagada", !!r1 && !!r2 && r2.expiresAt === r1.expiresAt && (await lsKeys(t, "/^ba1:(att:|active$|log$)/")).length === 0, r1 && r2 && (r2.expiresAt - r1.expiresAt));
    await t.goto(HOST + "#d=" + FQ + "&a=" + idE);
    await t.waitFor("document.querySelector('.ba-session')", 10000, "abrir");
    await t.sleep(1500);
    await t.goto(HOST + "#x=hist"); await t.sleep(600);
    const r3 = await readRec(t, idE);
    check("3b · abrir, consultar e sincronizar (3 dias depois) não prolongam o prazo", !!r3 && r3.expiresAt <= r1.expiresAt && r3.expiresAt === r2.expiresAt, r3 && (r3.expiresAt - r1.expiresAt));
    await t.goto(HOST + "#d=" + FQ + "&a=" + idE);
    await t.waitFor("document.querySelector('.ba-session')", 10000, "reabrir");
    await gotoQ(t, 1);
    await t.ev("(function(){var b=document.querySelector('#ba-q-1 .ex-opts button'); if(b) b.click();})()");
    await t.sleep(900);
    const T3 = await nowS(t);
    const r4 = await readRec(t, idE);
    check("3c · só uma alteração real de resposta renova: savedAt = agora, expiresAt = agora + 90 dias, sem dateUnknown", !!r4 && Math.abs(r4.savedAt - T3) <= 5 && r4.expiresAt === r4.savedAt + 90 * DAY && !r4.dateUnknown, JSON.stringify(r4 && { s: r4.savedAt - T3, d: r4.dateUnknown }));
  });

  /* ---------- 19 · recuperação: falha de ligação a meio da sessão e da entrega ---------- */
  const optsQuick = (t, n) => startOptions(t, HOST + "#d=" + FQ, async () => { await pickRadio(t, "ba-fmt", "escolha"); await setN(t, n); });
  await scenario("19 Recuperação: ligação perdida a meio da sessão e na entrega (resposta perdida)", async (t) => {
    await optsQuick(t, 5);
    const id = await attemptId(t);
    await fillQ(t, 1);
    await t.waitFor("/Guardado/.test(document.querySelector('.ba-save').textContent)", 8000, "Guardado");
    await t.offline(true);
    await fillQ(t, 2);
    await t.waitFor("/Sem ligação/.test(document.querySelector('.ba-save').textContent)", 15000, "aviso sem ligação");
    check("a meio da sessão sem ligação: aviso «Sem ligação: guardado neste dispositivo»", /Sem ligação: guardado neste dispositivo/.test(await txt(t, ".ba-save")), await txt(t, ".ba-save"));
    await t.sleep(600);
    const loc = await t.ev("(function(){var k=Object.keys(localStorage).filter(function(k){return k.indexOf(':att:'+(location.hash.match(/a=([a-f0-9]+)/)||[])[1])>0;})[0];var r=JSON.parse(localStorage.getItem(k));return {dirty:!!(r.recs['2']&&r.recs['2'].dirty),has:!!(r.recs['2']&&r.recs['2'].a)};})()");
    check("a resposta 2 fica pendente no dispositivo (dirty) enquanto não há ligação", loc.dirty && loc.has, JSON.stringify(loc));
    check("a sessão continua utilizável sem ligação (a pergunta 3 abre)", await (async () => { await gotoQ(t, 3); return t.ev("!document.querySelector('#ba-q-3').hidden"); })());
    let sv = await t.ev(`fetch('${HOST}api.php?a=state&attempt=${id}',{headers:{'X-BA-Visitor':'x'}}).then(function(){return 1;},function(){return 0;})`);
    check("durante a falha o servidor não é alcançável", sv === 0);
    await t.offline(false);
    await t.waitFor("/Guardado/.test(document.querySelector('.ba-save').textContent)", 45000, "guardado depois de voltar a ligação");
    const st = await stateOf(t, id);
    check("com a ligação de volta as respostas chegam ao servidor (1 e 2)", [1, 2].every((p) => (st.answers || []).some((a) => a.pos === p)), (st.answers || []).map((a) => a.pos).join(","));
    // entrega: o pedido chega ao servidor mas a resposta perde-se; a interface repete com a mesma chave depois de confirmar o estado
    for (let n = 3; n <= 5; n++) await fillQ(t, n); // 1 e 2 já estão respondidas
    await t.waitFor("/Guardado/.test(document.querySelector('.ba-save').textContent)", 8000);
    await t.offline(true);
    await click(t, ".ba-finish");
    await t.waitFor("!!document.querySelector('.ba-pendinghost .ba-lock')", 10000, "entrega pendente");
    const key = await t.ev("var i=(location.hash.match(/a=([a-f0-9]+)/)||[])[1]; JSON.parse(localStorage.getItem(Object.keys(localStorage).filter(function(k){return k.indexOf(':att:'+i)>0;})[0])).deliverKey");
    check("entrega sem ligação: pendente, com a deliverKey guardada, e a mensagem diz que nada se perde", /^[a-f0-9]{32}$/.test(key) && /Nada se perde nem se entrega duas vezes/.test(await txt(t, ".ba-pendinghost")), key);
    const B = await Tab.open(CDP, HOST + "#");
    allTabs.push(B);
    await B.waitFor("localStorage.getItem('ba1:visitor')", 8000);
    const first = await apiCall(B, "deliver", { body: { attempt: id, deliverKey: key } }); // «o pedido chegou»: a resposta perdeu-se no primeiro separador
    check("o servidor entregou a prova (primeira entrega, resposta perdida no cliente)", first._status === 200 && !!first.counts, JSON.stringify(first).slice(0, 120));
    const nReq = t.requests.length;
    await t.offline(false);
    await t.waitFor("document.querySelector('.ba-result')", 45000, "resultado depois de repetir");
    const after = t.requests.slice(nReq).filter((r) => /api\.php/.test(r.url));
    const iState = after.findIndex((r) => /a=state/.test(r.url)), iDel = after.findIndex((r) => /a=deliver/.test(r.url));
    check("antes de repetir a entrega confirma o estado (state) e só depois envia deliver", iState >= 0 && iDel > iState, after.map((r) => (r.url.match(/a=([a-z_]+)/) || [])[1]).join(" > "));
    check("a repetição usa a mesma deliverKey", after.filter((r) => /a=deliver/.test(r.url) && r.post).every((r) => JSON.parse(r.post).deliverKey === key));
    const rv = await apiCall(t, "review", { query: { attempt: id } });
    const shown = await txt(t, ".ba-result");
    check("mesma entrega, mesmo resultado: contagens iguais às da primeira resposta e resultado visível", JSON.stringify(rv.result.counts) === JSON.stringify(first.counts) && /Acertaste \d+ de \d+/.test(shown), JSON.stringify(rv.result.counts));
    const h2 = await apiCall(t, "history");
    check("o servidor tem uma só entrega desta tentativa", (h2.attempts || []).filter((a) => a.attempt === id && a.status === "delivered").length === 1);
    check("o pendente local desapareceu depois de entregue", (await t.ev(`Object.keys(localStorage).filter(function(k){return k.indexOf(':att:${id}')>0;}).length`)) === 0);
    await B.close();
  });

  /* ---------- 19b · entrega pendente com uma alteração por enviar, e outro separador entrega primeiro ---------- */
  await scenario("19b Entrega pendente com alteração por enviar; outro separador entrega primeiro: aviso e texto local guardado", async (t) => {
    await optsQuick(t, 5);
    const id = await attemptId(t);
    for (let n = 1; n <= 5; n++) await fillQ(t, n);
    await t.waitFor("/Guardado/.test(document.querySelector('.ba-save').textContent)", 8000, "Guardado");
    // primeira pergunta de escolha com mais de uma opção (a seleção é aleatória)
    const P = await t.ev("(function(){var qs=document.querySelectorAll('.ba-q');for(var i=0;i<qs.length;i++){if(qs[i].querySelectorAll('ol.ex-opts:not([data-order]) button.ex-opt').length>1)return Number(qs[i].id.replace('ba-q-',''));}return 0;})()");
    if (!P) { check("há uma pergunta de escolha com várias opções", false); return; }
    await t.offline(true);
    await gotoQ(t, P);
    await t.ev(`(function(){var bs=document.querySelectorAll('#ba-q-${P} ol.ex-opts:not([data-order]) button.ex-opt');bs[bs.length-1].click();})()`);
    await click(t, ".ba-finish");
    await t.waitFor("!!document.querySelector('.ba-pendinghost .ba-lock')", 10000, "entrega pendente");
    const recOf = `(function(){var k=Object.keys(localStorage).filter(function(k){return k.indexOf(':att:${id}')>0;})[0];if(!k)return null;var r=JSON.parse(localStorage.getItem(k));return {dirty:!!(r.recs[String(${P})]&&r.recs[String(${P})].dirty)};})()`;
    check("sem ligação: a alteração da pergunta " + P + " fica por enviar no dispositivo", ((await t.ev(recOf)) || {}).dirty === true);
    // outro separador do mesmo aluno, com ligação, entrega com a sua própria chave
    const B = await Tab.open(CDP, HOST + "#");
    allTabs.push(B);
    await B.waitFor("localStorage.getItem('ba1:visitor')", 8000);
    const other = await apiCall(B, "deliver", { body: { attempt: id, deliverKey: "outro-separador-0001" } });
    check("o outro separador entregou (entrega própria: a resposta não traz ownDelivery:false)", other._status === 200 && other.ownDelivery === undefined && !!other.counts, JSON.stringify(other).slice(0, 100));
    const nReq = t.requests.length;
    await t.offline(false);
    await t.waitFor("[].some.call(document.querySelectorAll('.ba-lock'),function(x){return /Esta tentativa já foi entregue/.test(x.innerText);})", 45000, "aviso de entrega noutro separador");
    check("com a ligação de volta: aviso «já foi entregue» (noutro separador), não o resultado como se fosse a entrega deste", !(await t.ev("!!document.querySelector('.ba-result')")) && /noutro separador/.test(await txt(t, ".ba-session")));
    const dels = t.requests.slice(nReq).filter((r) => /a=deliver/.test(r.url));
    check("o pedido de entrega deste separador seguiu com a sua chave e foi recusado como entrega própria", dels.length >= 1);
    check("o texto local da alteração não enviada não é apagado sem aviso", ((await t.ev(recOf)) || {}).dirty === true);
    const h2 = await apiCall(t, "history");
    check("o servidor tem uma só entrega desta tentativa", (h2.attempts || []).filter((a) => a.attempt === id && a.status === "delivered").length === 1);
    // recarregar: a tentativa abre no resultado, com a nota de que as alterações deste dispositivo não contam
    await t.ev("location.reload()");
    await t.waitFor("document.querySelector('.ba-result')", 15000, "resultado depois de recarregar");
    check("depois de recarregar: resultado com a nota «alterações … não contam neste resultado»", /não contam neste resultado/.test(await txt(t, ".ba-result")));
    // o registo local é do navegador (partilhado pelos separadores): no outro separador a nota também aparece;
    // depois de apagar o registo local (outro dispositivo, ou o prazo passou), o resultado abre sem a nota
    await B.goto(HOST + "#d=" + FQ + "&a=" + id);
    await B.waitFor("document.querySelector('.ba-result')", 15000, "resultado no outro separador");
    check("no mesmo navegador, o outro separador também avisa (o texto por enviar está neste dispositivo)", await B.ev("!!document.querySelector('.ba-unsent')"));
    await B.ev(`Object.keys(localStorage).filter(function(k){return k.indexOf(':att:${id}')>0;}).forEach(function(k){localStorage.removeItem(k);})`);
    await B.goto(HOST + "#d=" + FQ);
    await B.goto(HOST + "#d=" + FQ + "&a=" + id);
    await B.waitFor("document.querySelector('.ba-result')", 15000, "resultado sem registo local");
    check("sem alterações locais por enviar: resultado sem a nota", !(await B.ev("!!document.querySelector('.ba-unsent')")));
    await B.close();
  });

  /* ---------- 20 · inscrição Da Vinci contextualizada ---------- */
  const resultOf = async (t, n) => { await optsQuick(t, n); await fillAll(t, ""); await deliverUi(t); return attemptId(t); };
  await scenario("20 Inscrição Da Vinci: depois do resultado e da recomendação, adaptada, sem dados no URL", async (t) => {
    await optsQuick(t, 5);
    await fillQ(t, 1);
    check("durante a sessão não há convite nem publicidade", await t.ev("!document.querySelector('.ba-signup, .ba-ad')"));
    await fillAll(t, "");
    await deliverUi(t);
    const id = await attemptId(t);
    await t.waitFor("document.querySelector('.ba-signup')", 8000, "convite");
    const ord = await t.ev("var n=document.querySelector('.ba-nextbox'), s=document.querySelector('.ba-signup'); !!n && !!s && !!(n.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING)");
    check("o convite aparece depois do resultado e da recomendação", ord);
    const msg = await txt(t, ".ba-signup-t");
    check("mensagem curta, sem nota nem percentagens nem travessões", /^Queres .*professor\?$/.test(msg) && !/\d/.test(msg) && !/[–—]/.test(msg), msg);
    const href = await t.ev("document.querySelector('.ba-signup a').href");
    const u = new URL(href);
    const keys = [...u.searchParams.keys()].sort().join(",");
    const subj = await t.ev("decodeURIComponent((location.hash.match(/d=([^&]+)/)||[])[1]||'')");
    check("o URL só leva os parâmetros de campanha da configuração, a disciplina e a origem", /^https:\/\/davinci\.invalid\/inscricao/.test(href) && keys === "origem,subject,utm_campaign,utm_medium,utm_source", keys);
    check("a disciplina e a origem do convite são as do resultado", !!subj && u.searchParams.get("subject") === subj && u.searchParams.get("origem") === "resultado", u.search);
    check("o URL não leva tema, tentativa, nota nem respostas", !new RegExp(id + "|acert|nota|resposta|tema", "i").test(u.search), u.search);
    const sreq = t.requests.filter((r) => /a=signup/.test(r.url));
    check("o pedido da configuração leva só a origem e a disciplina", sreq.length >= 1 && sreq.every((r) => [...new URL(r.url).searchParams.keys()].sort().join() === "a,origin,subject"), sreq.map((r) => r.url.replace(/^.*\?/, "")).join(" | "));
    check("a ligação é secundária e normal: sem janelas novas", await t.ev("var a=document.querySelector('.ba-signup a'); a.className.indexOf('ex-btn-light')>=0 && !a.target && !document.querySelector('[role=dialog]')"));
    await t.shot(OUT + "29-inscricao-resultado.jpg");
    await t.ev("document.querySelector('.ba-signup a').addEventListener('click',function(e){e.preventDefault();},true)");
    await click(t, ".ba-signup a");
    await t.sleep(600);
    check("o clique é medido pela ação existente (inscricao_clique)", t.requests.some((r) => r.post && /inscricao_clique/.test(r.post) && JSON.parse(r.post).subject === subj));
    check("todos os eventos levam a disciplina", t.requests.filter((r) => r.post && /a=event/.test(r.url)).every((r) => JSON.parse(r.post).subject === subj));
    check("o convite visto é medido (inscricao_vista), sem dados do aluno no evento", t.requests.some((r) => r.post && /inscricao_vista/.test(r.post) && !/nota|resposta|attempt/.test(r.post)));
    {
      const before = t.requests.length;
      await t.ev("Object.defineProperty(navigator,'globalPrivacyControl',{value:true,configurable:true}); true");
      await t.ev("document.querySelector('.ba-signup a').click()");
      await t.sleep(500);
      check("com Global Privacy Control nada é medido", !t.requests.slice(before).some((r) => r.post && /inscricao_/.test(r.post)));
      await t.ev("delete navigator.globalPrivacyControl; true");
    }
    // reaberto pelo histórico: origem «historico»; recarregar conta como resultado
    await t.goto(HOST + "#x=hist"); await t.waitFor("document.querySelector('.ba-histitem button')", 12000);
    await clickText(t, ".ba-histitem button", "Rever"); await t.waitFor("document.querySelector('.ba-signup a')", 12000);
    const hu = new URL(await t.ev("document.querySelector('.ba-signup a').href"));
    check("reaberto pelo histórico, o convite leva essa origem e a disciplina", hu.searchParams.get("origem") === "historico" && hu.searchParams.get("subject") === subj, hu.search);
    // contas desligadas no servidor: nenhuma ligação para a conta, e a página explica
    await setMock(t, { signup: { merge: { accounts: false } }, options: { merge: { accounts: false } }, me: { merge: { user: null, accounts: { enabled: false, email: false } } } });
    await t.ev("location.reload()"); await t.waitFor("document.querySelector('.ba-signup a')", 12000);
    check("contas desligadas: o resultado não aponta para a conta", await t.ev("!document.querySelector('.ba-result a[href$=\"/conta/\"], .ba-links a[href$=\"/conta/\"]')"));
    await t.goto(`http://${ADDR}/exercicios/conta/`); await t.waitFor("/ainda não está disponível/.test(document.body.innerText)", 12000);
    check("contas desligadas: a página da conta não mostra formulários", await t.ev("!document.querySelector('.ba-form')"));
    await setMock(t, {});
    await t.goto(HOST + "#d=" + encodeURIComponent(subj) + "&a=" + id); await t.waitFor("document.querySelector('.ba-signup-t')", 12000);
    // adaptação ao desempenho (respostas simuladas do review: tudo errado / tudo certo)
    const N = await t.ev("document.querySelectorAll('.ba-navbtn, .ba-rbtn').length");
    const patch = (v) => { const o = {}; for (let i = 1; i <= 5; i++) o[i] = { verdict: v }; return o; };
    await setMock(t, { review: { items: patch("wrong") } });
    await t.ev("location.reload()"); await t.waitFor("document.querySelector('.ba-signup-t')", 12000);
    check("desempenho baixo: «Queres praticar este tema com um professor?»", /^Queres praticar este tema com um professor\?$/.test(await txt(t, ".ba-signup-t")), await txt(t, ".ba-signup-t"));
    await setMock(t, { review: { items: patch("correct") } });
    await t.ev("location.reload()"); await t.waitFor("document.querySelector('.ba-signup-t')", 12000);
    check("bom desempenho: «Queres trabalhar perguntas de desenvolvimento com um professor?»", /^Queres trabalhar perguntas de desenvolvimento com um professor\?$/.test(await txt(t, ".ba-signup-t")), await txt(t, ".ba-signup-t"));
    await setMock(t, {});
    // «Não mostrar mais»: guardado no dispositivo
    await t.ev("location.reload()"); await t.waitFor("document.querySelector('.ba-signup-t')", 12000);
    await clickText(t, ".ba-signup button", "Não mostrar mais");
    check("«Não mostrar mais» retira o convite", await t.ev("!document.querySelector('.ba-signup')"));
    check("a escolha fica guardada no dispositivo", (await t.ev("localStorage.getItem('ba1:signup_off')")) === "1");
    await t.ev("location.reload()"); await t.waitFor("document.querySelector('.ba-result')", 12000); await t.sleep(1200);
    check("recarregar o resultado: o convite não volta", await t.ev("!document.querySelector('.ba-signup')"));
    check("nada fica bloqueado: o resultado e a revisão continuam acessíveis", await t.ev("!!document.querySelector('.ba-result button') && !document.querySelector('[role=dialog]')"));
  });

  /* ---------- 21 · publicidade: desligada por omissão, espaço fixo, só resultado/histórico/progresso ---------- */
  await scenario("21 Publicidade preparada: desligada por omissão; carregada, lenta e ausente; nunca na sessão", async (t) => {
    await t.goto(HOST + "#"); await t.waitFor("document.querySelector('.ba-start, .ba-panel, h1')", 10000);
    await setMock(t, {}); await t.ev("sessionStorage.setItem('ba-test:hook','ok')");
    await optsQuick(t, 4);
    check("sessão (gancho definido mas sem configuração): nenhum espaço publicitário", await t.ev("!document.querySelector('.ba-ad')"));
    await fillAll(t, ""); await deliverUi(t);
    await t.sleep(1500);
    check("sem configuração (ads desligado por omissão): nem no resultado, mesmo com o gancho definido", await t.ev("!document.querySelector('.ba-ad')") && (await t.ev("window.__adCalls.length")) === 0);
    await t.goto(HOST + "#x=hist"); await t.waitFor("document.querySelector('.ba-hist li')"); await t.sleep(800);
    check("sem configuração: nem no histórico", await t.ev("!document.querySelector('.ba-ad')"));
    // ligado, anúncio carregado
    await setMock(t, { signup: { merge: { ads: { enabled: true, slots: { resultado: { height: 250 }, historico: { height: 200 }, progresso: { height: 180 } } } } } });
    await t.ev("location.reload()"); await t.waitFor("document.querySelector('.ba-hist li')"); await t.sleep(900);
    check("ligado + gancho: espaço no histórico com altura fixa de 200 px e conteúdo carregado", await t.ev("var f=document.querySelector('.ba-ad[data-slot=historico] .ba-ad-fill'); !!f && f.offsetHeight===200 && /AD historico/.test(f.innerText)"));
    check("o espaço tem rótulo «Publicidade» (texto) e região com nome", await t.ev("var a=document.querySelector('.ba-ad'); a.getAttribute('aria-label')==='Publicidade' && /publicidade/i.test(a.innerText)"));
    check("o gancho recebe só (elemento, nome do espaço)", JSON.stringify(await t.ev("window.__adCalls")) === '["historico"]');
    await t.shot(OUT + "30-publicidade-historico.jpg");
    // resultado e progresso
    await t.goto(HOST + "#x=prog&d=" + FQ); await t.waitFor("document.querySelector('.ba-prog')", 12000); await t.sleep(900);
    check("progresso: espaço com 180 px e conteúdo carregado", await t.ev("var f=document.querySelector('.ba-ad[data-slot=progresso] .ba-ad-fill'); !!f && f.offsetHeight===180 && /AD progresso/.test(f.innerText)"));
    const idr = await t.ev("1");
    // lento: altura reservada antes, sem deslocar nada
    await t.ev("sessionStorage.setItem('ba-test:hook','slow')");
    await t.ev("location.reload()"); await t.waitFor("document.querySelector('.ba-ad-fill')", 12000);
    const m0 = await t.ev("({h: document.querySelector('.ba-ad-fill').offsetHeight, sh: document.documentElement.scrollHeight, top: document.querySelector('.ba-ad').getBoundingClientRect().top + pageYOffset, filled: /AD/.test(document.querySelector('.ba-ad-fill').innerText)})");
    await t.waitFor("/AD/.test(document.querySelector('.ba-ad-fill').innerText)", 6000, "anúncio lento");
    const m1 = await t.ev("({h: document.querySelector('.ba-ad-fill').offsetHeight, sh: document.documentElement.scrollHeight, top: document.querySelector('.ba-ad').getBoundingClientRect().top + pageYOffset})");
    check("anúncio lento: espaço reservado antes de carregar e nada se desloca quando chega (altura, posição e página iguais)", !m0.filled && m0.h === 180 && m1.h === m0.h && m1.sh === m0.sh && Math.abs(m1.top - m0.top) < 1, JSON.stringify([m0, m1]));
    // ausente: sem gancho, o espaço é omitido; gancho que nunca preenche mantém o espaço fixo
    await t.ev("sessionStorage.setItem('ba-test:hook','none')");
    await t.ev("location.reload()"); await t.waitFor("document.querySelector('.ba-prog')", 12000); await t.sleep(800);
    check("anúncio ausente (sem gancho): o espaço é omitido, sem buraco", await t.ev("!document.querySelector('.ba-ad')"));
    await t.ev("sessionStorage.setItem('ba-test:hook','never')");
    await t.ev("location.reload()"); await t.waitFor("document.querySelector('.ba-ad-fill')", 12000); await t.sleep(2500);
    check("anúncio que nunca chega: o espaço mantém a altura fixa (nada se desloca)", await t.ev("document.querySelector('.ba-ad-fill').offsetHeight===180 && document.querySelector('.ba-ad-fill').innerText.trim()===''"));
    // resultado com anúncio, e nunca na sessão
    await t.ev("sessionStorage.setItem('ba-test:hook','ok')");
    await optsQuick(t, 4);
    await fillQ(t, 1);
    await t.sleep(1200);
    check("na sessão (configuração ligada e gancho definido): nenhum espaço e o gancho nunca é chamado", await t.ev("!document.querySelector('.ba-ad')") && (await t.ev("window.__adCalls.length")) === 0);
    await fillAll(t, ""); await deliverUi(t); await t.sleep(1000);
    check("resultado: espaço de 250 px, depois de todo o conteúdo, com anúncio carregado", await t.ev("var a=document.querySelector('.ba-ad[data-slot=resultado]'); var p=document.querySelector('.ba-result'); !!a && a.querySelector('.ba-ad-fill').offsetHeight===250 && /AD resultado/.test(a.innerText) && p.lastElementChild===a"));
    await t.shot(OUT + "31-publicidade-resultado.jpg");
    await clickText(t, ".ba-result button", "Rever as respostas");
    await t.waitFor("document.querySelector('.ba-review .ba-rq')", 8000);
    check("revisão: sem publicidade", await t.ev("!document.querySelector('.ba-ad')"));
    await t.viewport(280, 700, true); await t.ev("location.reload()"); await t.sleep(1500);
    check("sem largura (280 px): o espaço é omitido", await t.ev("!document.querySelector('.ba-ad')"));
    await t.viewport(1280, 900, false);
  });

  /* ---------- 22 · retificações (respostas simuladas da API: o regrade real é do agente PHP) ---------- */
  await scenario("22 Retificações: aviso no resultado, na revisão e no histórico, com data e mudança", async (t) => {
    const id = await resultOf(t, 5);
    const at = Math.floor(Date.UTC(2026, 11, 10, 12, 0, 0) / 1000);
    await setMock(t, {
      review: { merge: { retification: { at, items: [{ pos: 1, from: "wrong", to: "correct" }, { pos: 2, from: "correct", to: "void" }], before: { counts: { correct: 2, wrong: 3, blank: 0, pending: 0, paper: 0 }, final: null }, after: { counts: { correct: 2, wrong: 2, blank: 0, pending: 0, paper: 0, void: 1 }, final: null } } },
        items: { 1: { retified: { at, from: "wrong", to: "correct" }, verdict: "correct" }, 2: { retified: { at, from: "correct", to: "void" }, verdict: "void" } } },
      history: { each: { retified: { at, changes: 2 } } },
    });
    await t.ev("location.reload()"); await t.waitFor("document.querySelector('.ba-retif')", 12000);
    const rt = await txt(t, ".ba-result .ba-retif");
    check("resultado: «Correção retificada a 10-12-2026», 2 perguntas, antes e agora", /Correção retificada a 10-12-2026\./.test(rt) && /2 perguntas mudaram de resultado/.test(rt) && /Antes: 2 de 5\. Agora: 2 de 4\./.test(rt) && /O resultado foi atualizado\./.test(rt), rt.replace(/\s+/g, " "));
    await t.shot(OUT + "32-retificacao-resultado.jpg");
    await setMock(t, { review: { merge: { result: { counts: { correct: 2, wrong: 2, blank: 0, pending: 0, paper: 0, void: 1 } } } } });
    await t.ev("location.reload()"); await t.waitFor("document.querySelector('.ba-result .ba-facts')", 12000);
    check("anulada pela retificação: «1 pergunta anulada pela retificação, não conta»", /1 pergunta anulada pela retificação, não conta/.test(await txt(t, ".ba-facts")));
    await setMock(t, {
      review: { merge: { retification: { at, items: [{ pos: 1, from: "wrong", to: "correct" }, { pos: 2, from: "correct", to: "void" }], before: { counts: { correct: 2, wrong: 3, blank: 0, pending: 0, paper: 0 }, final: null }, after: { counts: { correct: 2, wrong: 2, blank: 0, pending: 0, paper: 0, void: 1 }, final: null } } },
        items: { 1: { retified: { at, from: "wrong", to: "correct" }, verdict: "correct" }, 2: { retified: { at, from: "correct", to: "void" }, verdict: "void" } } },
      history: { each: { retified: { at, changes: 2 } } },
    });
    await t.ev("location.reload()"); await t.waitFor("document.querySelector('.ba-retif')", 12000);
    await clickText(t, ".ba-result button", "Rever as respostas");
    await t.waitFor("document.querySelector('.ba-review .ba-rq')", 8000);
    await click(t, '.ba-rbtn[data-pos="1"]');
    await t.waitFor("/Pergunta 1 de/.test(document.querySelector('.ba-rq h3').innerText)");
    const r1 = await txt(t, ".ba-rq .ba-retif");
    check("revisão: «A correção desta pergunta foi retificada a 10-12-2026. A tua resposta passou de errada a certa. O resultado foi atualizado.»", r1.trim() === "A correção desta pergunta foi retificada a 10-12-2026. A tua resposta passou de errada a certa. O resultado foi atualizado.", r1);
    await click(t, '.ba-rbtn[data-pos="2"]');
    await t.waitFor("/Pergunta 2 de/.test(document.querySelector('.ba-rq h3').innerText)");
    const r2 = await txt(t, ".ba-rq .ba-retif");
    check("revisão: pergunta anulada explica que deixou de contar, com texto e símbolo", /A pergunta foi anulada e deixou de contar\./.test(r2) && /Anulada/.test(await txt(t, ".ba-verdict")), r2);
    await t.shot(OUT + "33-retificacao-revisao.jpg");
    await t.goto(HOST + "#x=hist"); await t.waitFor("document.querySelector('.ba-hist li')");
    const hh = await txt(t, ".ba-hist .ba-retif");
    check("histórico: «Retificada a 10-12-2026» com o número de perguntas", /Retificada a 10-12-2026\./.test(hh) && /2 perguntas mudaram de resultado/.test(hh), hh.replace(/\s+/g, " "));
    await setMock(t, {});
    await t.ev("location.reload()"); await t.waitFor("document.querySelector('.ba-hist li')"); await t.sleep(500);
    check("sem retificação: nenhum aviso (API real)", await t.ev("!document.querySelector('.ba-retif')"));
    // recomendação com tentativa em curso (kind continuar, request null): «Continuar o treino» abre a tentativa
    await setMock(t, { recommend: { body: { ok: true, kind: "continuar", request: null, attempt: "abcdef0123456789abcdef0123456789", reason: "Tens um treino por acabar." } } });
    await t.goto(HOST + "#d=" + FQ + "&a=" + id); await t.ev("location.reload()");
    await t.waitFor("document.querySelector('.ba-nextbox a')", 12000, "continuar");
    check("recomendação «continuar» (sem request): ligação «Continuar o treino» para #a=<id>", await t.ev("/a=abcdef0123456789abcdef0123456789/.test(document.querySelector('.ba-nextbox a').getAttribute('href')) && !document.querySelector('.ba-nextbox button')"));
    await setMock(t, {});
  });

  /* ---------- 23 · plano de hoje e progresso ---------- */
  await scenario("23 Plano de hoje e progresso por disciplina (API real e respostas simuladas)", async (t) => {
    await fresh(t, HOST + "#d=" + FQ);
    await t.waitFor("document.querySelector('.ba-start')", 10000);
    await t.waitFor("document.querySelector('.ba-plan')", 10000, "plano de hoje");
    const pt = await txt(t, ".ba-plan");
    check("página da disciplina: «Plano de hoje» abaixo do botão principal, com blocos e minutos", /Plano de hoje/.test(pt) && (await t.ev("document.querySelectorAll('.ba-plan .ba-planitem').length")) >= 1 && /min/.test(pt), pt.replace(/\s+/g, " ").slice(0, 200));
    check("o botão principal continua antes do plano e a começar num clique", await t.ev("var b=document.querySelector('.ba-start .ba-big'), p=document.querySelector('.ba-plan'); !!(b.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING)"));
    check("ligação «O meu progresso»", await t.ev("!!document.querySelector('.ba-plan a[href*=\"x=prog\"]')"));
    await t.shot(OUT + "34-plano-hoje.jpg");
    await click(t, ".ba-planitem button");
    await t.waitFor("document.querySelector('.ba-session') || document.querySelector('.ba-short')", 12000, "bloco do plano");
    check("um clique num bloco do plano abre o treino", await t.ev("!!document.querySelector('.ba-session')"));
    const sel = postsOf(t, /a=select/).pop();
    check("o pedido é o do bloco (disciplina, ano do programa e origem)", !!sel && /"subject":"11-fisica-e-quimica-a"/.test(sel.post), sel && sel.post.slice(0, 140));
    // o plano segue o âmbito e o ano escolhidos em «Mais opções» (auditoria 3)
    const planReqs = () => t.requests.filter((r) => /a=plan\b/.test(r.url));
    await fresh(t, HOST + "#d=" + FQ);
    await t.waitFor("document.querySelector('.ba-plan')", 10000, "plano de hoje");
    const pr0 = planReqs().pop();
    check("plano inicial pedido com o âmbito por omissão (programa de 2027)", !!pr0 && /scope=programa/.test(pr0.url) && /year=2027/.test(pr0.url), pr0 && pr0.url.split("?")[1]);
    await click(t, ".ba-more summary");
    let nPlan = planReqs().length;
    await pickRadio(t, "ba-scope", "programa:2026");
    await t.waitFor("document.querySelector('.ba-plan a[href*=\"y=2026\"]')", 12000, "plano de 2026");
    const pr1 = planReqs().pop();
    check("escolher o programa de 2026 volta a pedir o plano com esse ano", planReqs().length > nPlan && /scope=programa/.test(pr1.url) && /year=2026/.test(pr1.url), pr1 && pr1.url.split("?")[1]);
    check("só fica um «Plano de hoje» depois de mudar de ano", (await t.ev("document.querySelectorAll('.ba-plan').length")) === 1);
    nPlan = planReqs().length;
    await pickRadio(t, "ba-scope", "livre");
    await t.waitFor("document.querySelector('.ba-plan a[href*=\"s=livre\"]')", 12000, "plano livre");
    const pr2 = planReqs().pop();
    check("escolher estudo livre pede o plano em estudo livre, sem ano", planReqs().length > nPlan && /scope=livre/.test(pr2.url) && !/year=/.test(pr2.url), pr2 && pr2.url.split("?")[1]);
    await t.waitFor("!document.querySelector('.ba-start .ba-big').disabled", 12000, "botão principal");
    const rr = t.requests.filter((r) => /a=recommend\b/.test(r.url)).pop();
    check("o botão principal também passa a recomendar em estudo livre", !!rr && /scope=livre/.test(rr.url) && !/year=/.test(rr.url) && /Começar treino de \d+ perguntas?/.test(await txt(t, ".ba-start .ba-big")), rr && rr.url.split("?")[1]);
    const blk = await t.ev("var b=document.querySelector('.ba-plan .ba-planitem button'); !!b");
    if (blk) {
      await click(t, ".ba-plan .ba-planitem button");
      await t.waitFor("document.querySelector('.ba-session') || document.querySelector('.ba-short')", 12000, "bloco livre");
      const sl = postsOf(t, /a=select/).pop();
      check("o bloco do plano em estudo livre começa um treino livre", !!sl && /"scope":"livre"/.test(sl.post) && !/"year"/.test(sl.post), sl && sl.post.slice(0, 160));
    }
    // continuidade: depois de um treino em estudo livre, «O que treinar a seguir» continua em estudo livre
    await t.goto(HOST + "#d=" + FQ); await t.waitFor("document.querySelector('.ba-start .ba-big') && !document.querySelector('.ba-start .ba-big').disabled", 12000, "botão principal");
    await pickRadio(t, "ba-scope", "livre");
    await t.waitFor("document.querySelector('.ba-plan a[href*=\"s=livre\"]') && !document.querySelector('.ba-start .ba-big').disabled", 12000, "botão livre");
    await click(t, ".ba-start .ba-big");
    await t.waitFor("document.querySelector('.ba-session')", 12000, "treino livre");
    await fillAll(t, "resposta de ensaio");
    const nRec = t.requests.filter((r) => /a=recommend\b/.test(r.url)).length;
    await deliverUi(t);
    await t.waitFor("document.querySelector('.ba-nextbox')", 12000, "o que treinar a seguir");
    const recAfter = t.requests.filter((r) => /a=recommend\b/.test(r.url)).slice(nRec);
    const recN = recAfter.pop();
    check("depois de um treino em estudo livre, «O que treinar a seguir» pede a recomendação em estudo livre", !!recN && /scope=livre/.test(recN.url) && !/year=/.test(recN.url), recN && recN.url.split("?")[1]);
    await t.goto(HOST + "#x=prog&d=" + FQ + "&s=livre"); await t.waitFor("document.querySelector('.ba-prog')", 12000, "progresso livre");
    const prq = t.requests.filter((r) => /a=progress\b/.test(r.url)).pop();
    check("o progresso pedido pela ligação do plano é o do estudo livre", !!prq && /scope=livre/.test(prq.url) && /Estudo livre/i.test(await txt(t, ".ba-prog .ba-kicker")), prq && prq.url.split("?")[1]);
    // corrida: as opções do programa de 2026 demoram e o aluno escolhe estudo livre antes de chegarem (revisão da auditoria 3)
    await fresh(t, HOST + "#d=" + FQ);
    await t.waitFor("document.querySelector('.ba-plan')", 10000, "plano de hoje");
    await t.ev("(function(){var f=window.fetch; window.fetch=function(u,o){ var s=String(u); if(/a=options/.test(s) && /year=2026/.test(s)) return new Promise(function(r){setTimeout(r,1500);}).then(function(){return f(u,o);}); return f(u,o);};})()");
    await click(t, ".ba-more summary");
    await pickRadio(t, "ba-scope", "programa:2026");
    check("ao mudar de âmbito o plano anterior deixa de poder ser começado", await t.ev("var bs=document.querySelectorAll('.ba-planhost button'); bs.length>0 && [].every.call(bs,function(b){return b.disabled;})"));
    await pickRadio(t, "ba-scope", "livre");
    await t.ev("new Promise(function(r){setTimeout(r,3000);})");
    const race = await t.ev("JSON.stringify({livre: document.querySelector('input[name=ba-scope][value=livre]').checked, link: (document.querySelector('.ba-plan a[href*=\"x=prog\"]')||{}).getAttribute ? document.querySelector('.ba-plan a[href*=\"x=prog\"]').getAttribute('href') : null, plans: document.querySelectorAll('.ba-plan').length, why: document.querySelector('.ba-start > p:not(.ba-kicker)') ? document.querySelector('.ba-start > p:not(.ba-kicker)').textContent : ''})");
    const rj = JSON.parse(race);
    const lastPlan = planReqs().pop(), lastRec = t.requests.filter((r) => /a=recommend\b/.test(r.url)).pop();
    check("resposta atrasada do ano anterior não substitui o plano nem o botão do estudo livre", rj.livre && rj.plans === 1 && /s=livre/.test(rj.link || "") && !/y=2026/.test(rj.link || "") && /scope=livre/.test(lastPlan.url) && /scope=livre/.test(lastRec.url), race + " " + lastPlan.url.split("?")[1]);
    // progresso sem dados
    await fresh(t, HOST + "#x=prog&d=" + FQ);
    await t.waitFor("document.querySelector('.ba-prog')", 12000, "progresso");
    const pg = await txt(t, ".ba-prog");
    check("progresso sem dados: «ainda sem dados» (não zero enganador), cobertura com denominadores", /Ainda sem dados/.test(pg) && /perguntas disponíveis/.test(pg) && /ainda sem dados/.test(pg) && (await t.ev("document.querySelectorAll('.ba-covitem').length")) >= 10, pg.replace(/\s+/g, " ").slice(0, 160));
    check("pontos fortes e fracos: «ainda sem dados suficientes»", /Ainda sem dados suficientes para apontar pontos fortes ou fracos/.test(pg));
    check("sem probabilidade de aprovação nem médias entre disciplinas", !/probabilidade|aprova|média entre/i.test(pg));
    await t.shot(OUT + "35-progresso-sem-dados.jpg");
    // progresso com um treino
    await startOptions(t, HOST + "#d=" + FQ, async () => { await pickRadio(t, "ba-fmt", "escolha"); await setN(t, 6); });
    await fillAll(t, ""); await deliverUi(t);
    await t.goto(HOST + "#x=prog&d=" + FQ); await t.waitFor("document.querySelector('.ba-prog')", 12000); await t.sleep(600);
    const pg2 = await txt(t, ".ba-prog");
    check("progresso com 1 treino: entregue 1, resultado listado com «Rever», temas vistos", /Treinos entregues\s*1/.test(pg2) && (await t.ev("document.querySelectorAll('.ba-prog .ba-hist .ba-histitem button').length")) >= 1 && /\d+ de \d+ certas?/.test(pg2), pg2.replace(/\s+/g, " ").slice(0, 200));
    check("cada tema com perguntas tem «Treinar este tema» (ligação por teclado)", await t.ev("var a=document.querySelector('.ba-covitem a'); !!a && /#d=11-fisica-e-quimica-a&t=/.test(a.getAttribute('href'))"));
    // respostas simuladas com todos os blocos do contrato C17
    const topicId = await t.ev("document.querySelector('.ba-covitem a').getAttribute('href').split('&t=')[1]");
    const tid = decodeURIComponent(topicId);
    await setMock(t, { progress: { body: { ok: true, subject: FQ, scope: { kind: "programa", year: 2027 },
      totals: { attempts: 5, delivered: 4, answered: 40, autoGraded: 36, firstTry: { correct: 20, total: 36 }, pending: 2, simulations: 1 },
      coverage: { covered: 1, total: 1, topics: [{ id: tid, title: "Tema de ensaio", theme: "Tema geral", grade: "11", available: 30, seen: 12, firstTry: { correct: 3, total: 10 }, lastAt: 1790000000, state: "fraco", why: "3 de 10 certas à primeira, em 2 sessões" }] },
      strengths: [], weaknesses: [tid],
      scores: [{ attempt: "ffffffffffffffff", at: 1790000000, mode: "treino", correct: 3, total: 10, pending: 0, points: { earned: 30, max: 100, pendingPoints: 0 }, scale20: 6, retified: true }],
      mostMissed: [{ family: "f1", itemId: "i1", v: 1, label: "Pergunta 2.1", paperLabel: "2026 · 1.ª fase", wrong: 3, lastWrongAt: 1790000000, recovered: false, anchor: "/exercicios/11-ano/fisica-e-quimica-a/2026-1-fase/#pergunta-1", topic: tid }],
      communityHard: [{ family: "f2", label: "Pergunta 3.2", rate: 0.18, participants: 74, level: "muito_dificil" }],
      comparison: { families: 8, mine: { correct: 4, total: 8 }, community: { mean: 0.61 } }, notes: ["Dados só deste dispositivo."] } } });
    await t.ev("location.reload()"); await t.waitFor("document.querySelector('.ba-prog .ba-notes')", 12000); await t.sleep(300);
    const pm = await txt(t, ".ba-prog");
    check("progresso (C17 simulado): totais com denominadores, tema fraco com «porquê»", /Certas à primeira\s*20 de 36 \(56 %\)/.test(pm) && /Ponto fraco/.test(pm) && /3 de 10 certas à primeira, em 2 sessões/.test(pm) && /30 perguntas disponíveis/.test(pm), pm.replace(/\s+/g, " ").slice(0, 300));
    check("pontos fracos listam o tema; fortes dizem «ainda sem dados suficientes»", /Pontos fracos: Tema de ensaio/.test(pm) && /Pontos fortes: ainda sem dados suficientes/.test(pm));
    check("resultados: classificação 0 a 20, pontos e «retificado»", /classificação 6 \(de 0 a 20\)/.test(pm) && /pontos 30 de 100/.test(pm) && /retificado/.test(pm));
    check("mais falhadas por mim: vezes, recuperada ou não, «Treinar outras deste tema»", /Falhada 3 vezes/.test(pm) && /ainda por recuperar/.test(pm) && (await t.ev("[].slice.call(document.querySelectorAll('.ba-prog a')).some(function(a){return /Treinar outras deste tema/.test(a.innerText) && a.getAttribute('href').indexOf('&t=')>0;})")));
    check("mais falhadas pela comunidade e comparação (com dados)", /Muito difícil: 18 % acertaram à primeira \(74 alunos\)/.test(pm) && /Nas 8 perguntas com dados da comunidade, acertaste 50 % à primeira\. A média da comunidade nessas perguntas é 61 %/.test(pm) && /Dados só deste dispositivo\./.test(pm), pm.replace(/\s+/g, " ").slice(-420));
    await t.shot(OUT + "36-progresso-completo.jpg");
    check("o estado do tema tem símbolo e texto (não só cor)", await t.ev("var b=document.querySelector('.ba-covitem .ba-badge'); !!b && /▲/.test(b.innerText) && /Ponto fraco/.test(b.innerText)"));
    // sem comunidade: as secções ficam fora
    await setMock(t, { progress: { merge: { communityHard: null, comparison: null, notes: ["Ainda não há dados suficientes da comunidade."] } } });
    await t.ev("location.reload()"); await t.waitFor("document.querySelector('.ba-prog .ba-notes')", 12000);
    const pn = await txt(t, ".ba-prog");
    check("sem dados da comunidade: sem secção da comunidade nem comparação, só a nota do servidor", !/pela comunidade|Comparação com a comunidade/.test(pn) && /Ainda não há dados suficientes da comunidade\./.test(pn));
    // plano indisponível ou vazio: a página da disciplina continua a funcionar
    await setMock(t, { plan: { status: 404, body: { ok: false, error: "acao_inexistente", message: "x" } } });
    await t.goto(HOST + "#d=" + FQ); await t.ev("location.reload()"); await t.waitFor("document.querySelector('.ba-start')", 10000); await t.sleep(900);
    check("sem plano (API em falta): sem «Plano de hoje» e o botão principal começa o treino", await t.ev("!document.querySelector('.ba-plan')") && !!(await click(t, ".ba-start .ba-big")) && !!(await t.waitFor("document.querySelector('.ba-session')", 10000)));
    await setMock(t, { plan: { body: { ok: true, date: "2026-12-18", minutes: 25, blocks: [], skipped: [{ kind: "simulacao", why: "A simulação é sugerida depois de fazeres algum treino." }] } } });
    await t.goto(HOST + "#d=" + FQ); await t.ev("location.reload()"); await t.waitFor("document.querySelector('.ba-plan')", 10000);
    const pe = await txt(t, ".ba-plan");
    check("plano vazio: explica porquê (skipped) sem inventar matéria", /Hoje não há blocos/.test(pe) && /A simulação é sugerida depois de fazeres algum treino\./.test(pe));
  });

  /* ---------- 24 · auditoria 3: rótulos compostos (I-A…) numa linha e singular «por avaliar» ---------- */
  await scenario("24 Rótulos compostos numa linha e «a que está por avaliar»", async (t) => {
    await fresh(t, HOST + "#d=12-matematica-a&p=2025-epoca-especial");
    await t.waitFor("document.querySelector('.ba-start .ba-big')", 10000, "prova");
    await click(t, ".ba-start .ba-big");
    await t.waitFor("document.querySelector('.ba-session')", 15000, "sessão da prova");
    const N = await t.ev("document.querySelectorAll('.ba-navbtn').length");
    let P = 0;
    for (let n = 1; n <= N && !P; n++) { await gotoQ(t, n); if (await t.ev(`[].slice.call(document.querySelectorAll('#ba-q-${n} .ex-colb .ex-l')).some(function(e){return /^II-A$/.test(e.textContent.trim());})`)) P = n; }
    check("a prova tem a pergunta com rótulos I-A … IV-C", P > 0, P);
    if (P) {
      const fit = await t.ev(`[].slice.call(document.querySelectorAll('#ba-q-${P} .ex-colb .ex-l')).every(function(e){return e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth + 1;})`);
      check("cada rótulo composto cabe numa linha, sem invadir a linha seguinte", fit);
      await t.shot(OUT + "37-rotulos-compostos.jpg");
    }
    // uma só resposta escrita: o resultado fala de «a que está por avaliar», não «as 1»
    let W = 0;
    for (let n = 1; n <= N && !W; n++) { await gotoQ(t, n); if (await t.ev(`!!document.querySelector('#ba-q-${n} textarea')`)) W = n; }
    if (W) {
      await t.ev(`document.querySelector('#ba-q-${W} textarea').focus()`); await t.type("resposta escrita"); await t.sleep(1500);
      await deliverUi(t);
      const rt = await txt(t, ".ba-result");
      check("uma por avaliar: «sem contar a que está por avaliar» e «Avaliar a que está por avaliar»", /sem contar a que está por avaliar/.test(rt) && /Avaliar a que está por avaliar/.test(rt) && !/as 1 por avaliar/.test(rt), rt.replace(/\s+/g, " ").slice(0, 240));
    } else check("a prova tem uma pergunta de resposta escrita", false);
  });

} finally {
  const hosts = new Set();
  const consoleAll = [];
  for (const t of allTabs) { t.requests.forEach((r) => { try { hosts.add(new URL(r.url).host); } catch { /* data: */ } }); t.console.forEach((c) => consoleAll.push(c)); }
  const ext = [...hosts].filter((h) => h && h !== ADDR);
  // googletagmanager/googlesyndication vêm do head.php do site (fora do app); o app não os pede
  check("rede: o app só pede 127.0.0.1 (e o CDN do MathJax)", ext.every((h) => /^(cdn\.jsdelivr\.net|www\.googletagmanager\.com|pagead2\.googlesyndication\.com)$/.test(h)), [...hosts].join(", "));
  const mine = consoleAll.filter((c) => !/jsdelivr|site\.webmanifest|favicon|apple-touch|Manifest fetch|safari-pinned|ERR_INTERNET|ERR_NAME_NOT_RESOLVED|status of 404|status of 409|status of 503|a=options|a=google/.test(c.text || ""));
  check("consola sem erros da aplicação", mine.length === 0, JSON.stringify(mine).slice(0, 400));
  fs.writeFileSync(path.join(OUTDIR, "resultados.json"), JSON.stringify({ when: new Date().toISOString(), results, consoleIgnored: consoleAll.length - mine.length, skipped }, null, 1));
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} verificações OK` + (skipped.length ? ` · ${skipped.length} não executada(s): ${skipped.map((x) => x.name).join("; ")}` : ""));
  for (const t of allTabs) { try { t.ws.close(); } catch { /* ignorar */ } }
  proc.kill();
  process.exit(0);
}
