// Ensaio de browser do treino (Chrome headless via DevTools). Uso: node run.mjs  (servidor em 127.0.0.1:8795; ver RESULTADOS.md)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch, Tab } from "./cdp.mjs";

// Perfil temporário do browser fora do repositório (BA_UI_TMP para escolher outra pasta).
const SCR = process.env.BA_UI_TMP || path.join(os.tmpdir(), "bomaluno-ui-test");
const HOST = "http://127.0.0.1:8795/exercicios/treino/";
const OUT = new URL("./capturas/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const only = process.argv[2] || "";
const results = [];
const allTabs = [];
function check(name, ok, detail) { results.push({ name, ok: !!ok, detail: detail === undefined ? "" : String(detail) }); console.log((ok ? "OK   " : "FALHA"), name, detail === undefined ? "" : "· " + detail); }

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
  if (only && !name.startsWith(only)) return;
  console.log("\n== " + name);
  let t;
  try { t = await Tab.open(9333); allTabs.push(t); await fn(t); }
  catch (e) { check(name + " · erro de execução", false, e.message); try { await t.shot(OUT + "erro-" + name.slice(0, 2) + ".jpg"); console.log((await t.ev("document.querySelector('#ba-app').innerText")).slice(0, 300)); console.log(JSON.stringify((t.responses || []).filter((x) => x.status !== 200))); console.log(t.requests.filter((x) => /a=save/.test(x.url)).map((x) => (x.post || "").slice(0, 90)).join("\n")); } catch { /* ignorar */ } }
}

const { proc } = await launch(SCR + "/chrome-profile-run");
try {
  /* ---------- 1 · História A: percurso completo ---------- */
  await scenario("1 História A (623): percurso completo", async (t) => {
    await startQuick(t, HOST + "#d=12-historia-a");
    const id = await attemptId(t);
    check("início: a tentativa fica no fragmento (#a=)", !!id, id);
    const N = await t.ev("document.querySelectorAll('.ba-navbtn').length");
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
    check("revisão: mesma numeração (10 botões)", (await t.ev("document.querySelectorAll('.ba-rnav .ba-rbtn').length")) === 10);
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
    await gotoQ(t, 1);
    check("barra de ferramentas de Física e Química (notação científica, letras gregas, setas)", await t.ev("var b=document.querySelector('#ba-q-1 .ba-tools'); !!b && /Notação científica/.test(b.innerText) && /α/.test(b.innerText) && /⇌/.test(b.innerText) && /Índice químico/.test(b.innerText)"));
    const tools1 = await t.ev("document.querySelector('#ba-q-1 .ba-tools').innerText");
    // a barra é a mesma em todas as perguntas
    const n2 = await t.ev("document.querySelectorAll('.ba-navbtn').length");
    if (n2 > 1) { await gotoQ(t, 2); const tools2 = await t.ev("document.querySelector('#ba-q-2 .ba-tools') && document.querySelector('#ba-q-2 .ba-tools').innerText"); check("a barra é igual noutra pergunta", tools1 === tools2); await gotoQ(t, 1); }
    await t.ev("document.querySelector('#ba-q-1 textarea').focus()");
    await t.type("Velocidade ");
    await clickText(t, "#ba-q-1 .ba-tool", "Notação científica");
    const afterIns = await t.ev("document.querySelector('#ba-q-1 textarea').value");
    check("«Notação científica» insere modelo com espaços □", /\$□ \\times 10\^\{□\}\$/.test(afterIns), afterIns);
    const sel = await t.ev("var a=document.querySelector('#ba-q-1 textarea'); a.value.slice(a.selectionStart,a.selectionEnd)");
    check("o primeiro □ fica selecionado para preencher", sel === "□", sel);
    await t.type("3,0");
    await clickText(t, "#ba-q-1 .ba-tool", "Seguinte □");
    await t.type("8");
    await t.ev("var a=document.querySelector('#ba-q-1 textarea'); var i=a.value.indexOf('$', a.selectionStart); a.selectionStart=a.selectionEnd=i+1;");
    await t.type(" m/s e ");
    await clickText(t, "#ba-q-1 .ba-tool", "Fórmula");
    await t.type("v = \\frac{d}{t}");
    const val = await t.ev("document.querySelector('#ba-q-1 textarea').value");
    check("texto + fórmula escritos", /3,0 \\times 10\^\{8\}\$ m\/s e \$v = \\frac\{d\}\{t\}\$/.test(val), val);
    // desfazer do browser
    await t.send("Input.dispatchKeyEvent", { type: "keyDown", modifiers: 2, key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, commands: ["undo"] });
    await t.send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 2, key: "z", code: "KeyZ", windowsVirtualKeyCode: 90 });
    const afterUndo = await t.ev("document.querySelector('#ba-q-1 textarea').value");
    check("desfazer (Ctrl+Z) do browser altera o texto", afterUndo !== val, afterUndo);
    await t.type("v = \\frac{d}{t}");
    await click(t, "#ba-q-1 .ba-tool[aria-pressed]");
    check("pré-visualização opcional abre", await t.ev("!document.querySelector('#ba-q-1 .ba-preview').hidden"));
    await t.shot(OUT + "05-editor-fq.jpg");
    const before = await t.ev("document.querySelector('#ba-q-1 textarea').value");
    await t.sleep(1500); // debounce + gravação
    await t.waitFor("/Guardado/.test(document.querySelector('.ba-save').textContent)", 8000, "Guardado");
    await t.ev("location.reload()");
    await t.sleep(800);
    await t.waitFor("document.querySelector('.ba-session')", 12000, "retoma");
    await gotoQ(t, 1);
    const after = await t.ev("document.querySelector('#ba-q-1 textarea').value");
    check("recarregar a meio mantém o texto com fórmula", after === before && after.includes("\\frac"), after.slice(0, 80));
    const stt = await stateOf(t, id);
    const a1 = (stt.answers || []).filter((x) => x.pos === 1)[0];
    check("o servidor tem o mesmo texto (state)", a1 && a1.answer.text === before);
    // texto -> papel: pergunta qual fica
    if (n2 > 1) {
      await gotoQ(t, 2);
      await t.ev("document.querySelector('#ba-q-2 textarea').focus()"); await t.type("rascunho na dois");
      await clickText(t, "#ba-q-2 .ba-paperbtn", "Resolvi no papel");
      check("papel com texto escrito: pergunta qual fica", await t.ev("!document.querySelector('#ba-q-2 .ba-ask').hidden"));
      await clickText(t, "#ba-q-2 .ba-ask button", "Ficar com o texto");
      check("«Ficar com o texto» mantém a resposta de texto", (await t.ev("document.querySelector('#ba-q-2 textarea').value")) === "rascunho na dois");
      await clickText(t, "#ba-q-2 .ba-paperbtn", "Resolvi no papel");
      await clickText(t, "#ba-q-2 .ba-ask button", "Ficar com «Resolvi no papel»");
      check("escolher papel: resposta passa a papel", await t.ev("document.querySelector('.ba-navbtn[data-pos=\"2\"]').getAttribute('data-state')==='paper'"));
      await click(t, "#ba-q-2 .ba-paperon button");
      check("voltar a escrever recupera o rascunho", (await t.ev("document.querySelector('#ba-q-2 textarea').value")) === "rascunho na dois");
      await click(t, "#ba-q-2 .ba-paperbtn"); await clickText(t, "#ba-q-2 .ba-ask button", "Ficar com «Resolvi no papel»");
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
    await fillQ(t, 21);
    await gotoQ(t, 2);
    await fillQ(t, 2);
    const first = await t.ev("[].slice.call(document.querySelectorAll('#ba-q-2 .ex-opts button')).map(function(b){return b.getAttribute('aria-pressed')}).join()");
    await t.ev("(function(){var b=document.querySelectorAll('#ba-q-2 .ex-opts button'); (b.length>1? b[1] : b[0]).click();})()");
    const second = await t.ev("[].slice.call(document.querySelectorAll('#ba-q-2 .ex-opts button')).map(function(b){return b.getAttribute('aria-pressed')}).join()");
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
    const b = await Tab.open(9333, url);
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
    if (withDoc) {
      const ta = await t.ev(`!!document.querySelector('#ba-q-${withDoc} textarea')`);
      await t.shot(OUT + "12-movel-pergunta.jpg");
      if (ta) { await t.ev(`document.querySelector('#ba-q-${withDoc} textarea').focus()`); await t.type("texto no telemóvel"); }
      await clickText(t, `#ba-q-${withDoc} .ba-tabs button`, "Documento");
      check("separador Documento mostra o documento e esconde a pergunta", await t.ev(`getComputedStyle(document.querySelector('#ba-q-${withDoc} .ba-doc')).display!=='none' && getComputedStyle(document.querySelector('#ba-q-${withDoc} .ba-main')).display==='none'`));
      await t.shot(OUT + "13-movel-documento.jpg");
      await clickText(t, `#ba-q-${withDoc} .ba-tabs button`, "Pergunta e resposta");
      if (ta) check("voltar à pergunta mantém o texto", (await t.ev(`document.querySelector('#ba-q-${withDoc} textarea').value`)) === "texto no telemóvel");
      else check("voltar à pergunta mostra a resposta", await t.ev(`getComputedStyle(document.querySelector('#ba-q-${withDoc} .ba-main')).display!=='none'`));
    }
    await t.viewport(1280, 900, false);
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
    await t.goto("http://127.0.0.1:8795/exercicios/conta/");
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
    await fillQ(t, 1, "Rascunho de teste local."); await t.sleep(1500);
    const ks = await lsKeys(t, "/^ba1:v[0-9a-f]{12}:att:/");
    check("chave com dono: ba1:v<visitante>:att:<id>", ks.length === 1 && ks[0].endsWith(":att:" + id), ks.join(","));
    const rec = await t.ev(`JSON.parse(localStorage.getItem(${JSON.stringify(ks[0])}))`);
    check("registo local com savedAt/expiresAt a 90 dias", rec && rec.expiresAt - rec.savedAt === 90 * 86400 && Math.abs(rec.savedAt - Date.now() / 1000) < 120, rec && (rec.expiresAt - rec.savedAt));
    check("sem chaves antigas sem dono", (await lsKeys(t, "/^ba1:(att:|active$|log$)/")).length === 0);
    const key = ks[0], ownerPfx = key.slice(0, key.indexOf(":att:"));
    const away = async (js) => { await t.goto(HOST + "api.php?a=nada"); await t.ev(js); await t.goto(HOST + "#d=" + FQ + "&a=" + id); await t.ev("location.reload()"); };
    // restauro local válido
    await away(`(function(){var r=JSON.parse(localStorage.getItem(${JSON.stringify(key)}));r.recs['1']={a:{kind:'text',text:'LOCAL-VALIDO'},f:false,seq:99999,dirty:true};localStorage.setItem(${JSON.stringify(key)},JSON.stringify(r));})()`);
    await t.waitFor("document.querySelector('.ba-session')", 10000);
    await gotoQ(t, 1);
    check("texto local por enviar e dentro do prazo é restaurado", (await t.ev("document.querySelector('#ba-q-1 textarea').value")) === "LOCAL-VALIDO");
    await t.sleep(1500);
    // texto local expirado: nunca restaurado, apagado no arranque
    await away(`(function(){var r=JSON.parse(localStorage.getItem(${JSON.stringify(key)}));var n=Date.now()/1000;r.recs['1']={a:{kind:'text',text:'LOCAL-EXPIRADO'},f:false,seq:999999,dirty:true};r.savedAt=n-91*86400;r.expiresAt=n-86400;localStorage.setItem(${JSON.stringify(key)},JSON.stringify(r));})()`);
    await t.waitFor("document.querySelector('.ba-session')", 10000);
    await gotoQ(t, 1);
    check("texto local expirado não é restaurado", (await t.ev("document.querySelector('#ba-q-1 textarea').value")) !== "LOCAL-EXPIRADO");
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
    check("chaves antigas migradas para o dono (com prazo de 90 dias) e apagadas", oldLeft.length === 0 && migRec && migRec.expiresAt - migRec.savedAt === 90 * 86400, oldLeft.join(","));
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
    await t.goto("http://127.0.0.1:8795/exercicios/conta/");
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
} finally {
  const hosts = new Set();
  const consoleAll = [];
  for (const t of allTabs) { t.requests.forEach((r) => { try { hosts.add(new URL(r.url).host); } catch { /* data: */ } }); t.console.forEach((c) => consoleAll.push(c)); }
  const ext = [...hosts].filter((h) => h && h !== "127.0.0.1:8795");
  // googletagmanager/googlesyndication vêm do head.php do site (fora do app); o app não os pede
  check("rede: o app só pede 127.0.0.1 (e o CDN do MathJax)", ext.every((h) => /^(cdn\.jsdelivr\.net|www\.googletagmanager\.com|pagead2\.googlesyndication\.com)$/.test(h)), [...hosts].join(", "));
  const mine = consoleAll.filter((c) => !/jsdelivr|site\.webmanifest|favicon|apple-touch|Manifest fetch|safari-pinned|ERR_INTERNET|ERR_NAME_NOT_RESOLVED|status of 404|status of 409|status of 503|a=options|a=google/.test(c.text || ""));
  check("consola sem erros da aplicação", mine.length === 0, JSON.stringify(mine).slice(0, 400));
  fs.writeFileSync(new URL("./resultados.json", import.meta.url), JSON.stringify({ when: new Date().toISOString(), results, consoleIgnored: consoleAll.length - mine.length }, null, 1));
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} verificações OK`);
  for (const t of allTabs) { try { t.ws.close(); } catch { /* ignorar */ } }
  proc.kill();
  process.exit(0);
}
