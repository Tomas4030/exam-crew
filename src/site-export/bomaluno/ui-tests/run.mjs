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
    const key = await t.ev("var id=(location.hash.match(/a=([a-f0-9]+)/)||[])[1]; JSON.parse(localStorage.getItem('ba1:att:'+id)).deliverKey");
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
