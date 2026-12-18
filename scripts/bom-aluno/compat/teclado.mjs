// Ensaio de teclado e da árvore de acessibilidade do treino (Chrome headless pelo DevTools Protocol, teclas reais).
// Corre contra o servidor de ensaio dos cenários de navegador (php -S 127.0.0.1:8795). Não substitui um leitor de ecrã real:
// confirma que tudo se faz só com Tab, Enter e Espaço, que o foco é visível e que a árvore de acessibilidade tem papéis e nomes.
// Uso: node scripts/bom-aluno/compat/teclado.mjs <pasta-temporária>
import fs from "node:fs";
import path from "node:path";
import { launch, Tab } from "../../../src/site-export/bomaluno/ui-tests/cdp.mjs";

const HOST = "http://127.0.0.1:8795/exercicios/treino/";
const PORT = 9335;
const tmp = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("uso: node teclado.mjs <pasta-temporária>"); process.exit(2); }
fs.mkdirSync(tmp, { recursive: true });
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail: String(detail ?? "") }); console.log((ok ? "OK    " : "FALHA ") + name + (detail !== "" && !ok ? " · " + detail : "")); };

const KEYS = { Tab: { code: "Tab", key: "Tab", keyCode: 9 }, Enter: { code: "Enter", key: "Enter", keyCode: 13, text: "\r" }, Space: { code: "Space", key: " ", keyCode: 32, text: " " } };
async function press(t, name, shift = false) {
  const k = KEYS[name];
  const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode, nativeVirtualKeyCode: k.keyCode, modifiers: shift ? 8 : 0 };
  await t.send("Input.dispatchKeyEvent", { type: k.text ? "keyDown" : "rawKeyDown", ...base, ...(k.text ? { text: k.text, unmodifiedText: k.text } : {}) });
  await t.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  await t.sleep(60);
}
const ACTIVE = "(function(){var e=document.activeElement; if(!e||e===document.body) return null; return {tag:e.tagName.toLowerCase(), cls:String(e.className||''), text:(e.getAttribute('aria-label')||e.textContent||'').trim().slice(0,60), pos:e.getAttribute('data-pos'), outline:getComputedStyle(e).outlineStyle+' '+getComputedStyle(e).outlineWidth, shadow:getComputedStyle(e).boxShadow};})()";
async function tabUntil(t, test, max = 80) {
  for (let i = 0; i < max; i++) {
    await press(t, "Tab");
    const a = await t.ev(ACTIVE);
    if (a && test(a)) return { a, presses: i + 1 };
  }
  return null;
}
const visibleFocus = (a) => a && ((a.outline && !/^none/.test(a.outline) && !/ 0px$/.test(a.outline)) || (a.shadow && a.shadow !== "none"));

const { proc } = await launch(path.join(tmp, "perfil"), PORT);
let t;
try {
  t = await Tab.open(PORT);
  await t.goto("http://127.0.0.1:8795/exercicios/");
  await t.ev("localStorage.clear()");
  await t.goto(HOST + "#d=12-historia-a");
  await t.waitFor("document.querySelector('.ba-start .ba-big')", 15000);

  // 1. Começar só com o teclado
  const st = await tabUntil(t, (a) => /ba-big/.test(a.cls));
  check("Tab chega ao botão principal «Começar treino»", !!st, st ? st.presses + " Tab" : "não chegou");
  check("o foco do teclado é visível no botão principal", st && visibleFocus(st.a), st && (st.a.outline + " / " + st.a.shadow));
  await press(t, "Enter");
  await t.waitFor("document.querySelector('.ba-session')", 15000, "sessão");
  check("Enter no botão principal começa a sessão", await t.ev("!!document.querySelector('.ba-session')"));

  // 2. Navegar entre perguntas só com o teclado até uma pergunta com opções (a seleção é aleatória), e responder com Espaço
  async function navTo(n) {
    const isN = (a) => /ba-navbtn/.test(a.cls) && a.pos === String(n);
    let hit = await tabUntil(t, isN, 120);
    if (!hit) { for (let k = 0; k < 120 && !hit; k++) { await press(t, "Tab", true); const a = await t.ev(ACTIVE); if (a && isN(a)) hit = { a }; } }
    if (!hit) return false;
    await press(t, "Enter"); await t.sleep(300);
    return await t.ev(`!!document.querySelector('#ba-q-${n}') && !document.querySelector('#ba-q-${n}').hidden`);
  }
  let P = 0, navOk = true;
  for (let n = 2; n <= 10 && !P; n++) {
    if (!(await navTo(n))) { navOk = false; break; }
    if (await t.ev(`!!document.querySelector('#ba-q-${n} .ex-opt')`)) P = n;
  }
  check("a navegação por perguntas é alcançável com o teclado (Tab até ao número, Enter abre a pergunta)", navOk);
  if (!P && navOk && (await navTo(1)) && (await t.ev("!!document.querySelector('#ba-q-1 .ex-opt')"))) P = 1;
  check("há uma pergunta de escolha na sessão", !!P, "nenhuma das 10 tem opções");
  if (P) {
    const op = await tabUntil(t, (a) => /ex-opt/.test(a.cls));
    check("Tab chega a uma opção de resposta", !!op, op ? op.presses + " Tab" : "");
    check("o foco é visível na opção", op && visibleFocus(op.a), op && (op.a.outline + " / " + op.a.shadow));
    await press(t, "Space");
    await t.sleep(300);
    check("Espaço escolhe a opção (aria-pressed)", await t.ev(`!!document.querySelector('#ba-q-${P} .ex-opt[aria-pressed=true]')`));
  }

  // 3. Entregar só com o teclado
  const fin = await tabUntil(t, (a) => /ba-finish/.test(a.cls), 200) || await (async () => { for (let i = 0; i < 200; i++) { await press(t, "Tab", true); const a = await t.ev(ACTIVE); if (a && /ba-finish/.test(a.cls)) return { a }; } return null; })();
  check("Tab chega a «Terminar e entregar»", !!fin);
  await press(t, "Enter");
  await t.waitFor("document.querySelector('.ba-confirm') || document.querySelector('.ba-result')", 10000);
  const conf = await t.ev("!!document.querySelector('.ba-confirm')");
  if (conf) {
    const inConfirm = await t.ev("(function(){var c=document.querySelector('.ba-confirm'); return !!c && c.contains(document.activeElement);})()");
    check("ao abrir a confirmação o foco passa para ela", inConfirm, JSON.stringify(await t.ev(ACTIVE)));
    const go = await tabUntil(t, (a) => /Terminar e entregar/.test(a.text) && a.tag === "button" && !/ba-finish/.test(a.cls), 40);
    check("Tab chega ao botão de confirmar a entrega", !!go);
    await press(t, "Enter");
  }
  await t.waitFor("document.querySelector('.ba-result')", 20000, "resultado");
  check("entrega feita só com o teclado: resultado visível", await t.ev("!!document.querySelector('.ba-result h2')"));
  const live = await t.ev("[].slice.call(document.querySelectorAll('[aria-live],[role=status],[role=alert]')).length");
  check("há regiões anunciadas (aria-live/status/alert) para os avisos", live > 0, live);

  // 4. Árvore de acessibilidade: papéis e nomes do resultado
  await t.send("Accessibility.enable");
  const ax = await t.send("Accessibility.getFullAXTree");
  const nodes = (ax.nodes || []).filter((n) => !n.ignored);
  const roleOf = (n) => n.role && n.role.value;
  const nameOf = (n) => (n.name && n.name.value || "").trim();
  const interactive = nodes.filter((n) => ["button", "link", "textbox", "checkbox", "radio", "combobox"].includes(roleOf(n)));
  const unnamed = interactive.filter((n) => !nameOf(n));
  check("árvore de acessibilidade: controlos interativos com nome", interactive.length > 0 && unnamed.length === 0, unnamed.length + " sem nome de " + interactive.length);
  const headings = nodes.filter((n) => roleOf(n) === "heading").map(nameOf);
  check("árvore de acessibilidade: o resultado tem cabeçalho («Acertaste …»)", headings.some((h) => /Acertaste|Resultado/.test(h)), headings.slice(0, 6).join(" | "));
  check("árvore de acessibilidade: um só cabeçalho de nível 1", nodes.filter((n) => roleOf(n) === "heading" && (n.properties || []).some((p) => p.name === "level" && p.value.value === 1)).length === 1);
  // ficheiros da raiz do site (fora da pasta de ensaio) e domínios externos bloqueados de propósito pelo ensaio não são erros da aplicação
  const cons = t.console.filter((c) => c.type !== "warning" && !/site\.webmanifest|favicon|ERR_NAME_NOT_RESOLVED/.test(c.text));
  check("consola sem erros da aplicação", cons.length === 0, cons.slice(0, 3).map((c) => c.text).join(" | "));
} catch (e) {
  check("execução sem exceções", false, e.message);
} finally {
  try { await t?.close(); } catch { /* ignorar */ }
  try { proc.kill(); } catch { /* já terminou */ }
}
const ok = results.filter((r) => r.ok).length;
console.log(`\n${ok}/${results.length} verificações OK (teclado e acessibilidade)`);
fs.writeFileSync(path.join(tmp, "teclado-resultados.json"), JSON.stringify({ when: new Date().toISOString(), results }, null, 1));
process.exit(ok === results.length ? 0 : 1);
