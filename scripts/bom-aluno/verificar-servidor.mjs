// Verifica um site publicado por fora, só com pedidos HTTP. Serve para o ensaio local e para o dia do lançamento.
//
//   node scripts/bom-aluno/verificar-servidor.mjs --site https://www.examesnacionais.com.pt/exercicios/
//        [--paginas 25]     quantas páginas do sitemap abrir
//        [--sem-treino]     o site está sem o Bom Aluno (treino/ e conta/ não devem existir)
//        [--desligado]      primeiro envio com enabled => false: a API tem de responder 503
//        [--treino]         faz também um treino completo de visitante (ESCREVE uma tentativa de ensaio na base)
//        [--json]
//
// Sem --treino só lê e não altera dados do treino (a API conta os pedidos por minuto, como para qualquer visita).
// Sai com 1 se algum ponto falhar. Avisos não fazem falhar.
import { pathToFileURL } from "node:url";

const H = { "X-Requested-With": "bomaluno", "Content-Type": "application/json" };
const TIMEOUT = 20000;

async function req(url, o = {}) {
  try {
    const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), ...o });
    return { status: r.status, h: r.headers, text: await r.text() };
  } catch (e) {
    return { status: 0, h: new Headers(), text: "", error: e.cause?.code || e.name };
  }
}
const parse = (t) => { try { return JSON.parse(t); } catch { return null; } };

/** Cliente da API de um visitante. */
export function visitor(site) {
  let token = "";
  const call = async (a, { body, query } = {}) => {
    const u = `${site}treino/api.php?` + new URLSearchParams({ a, ...(query || {}) });
    const r = await req(u, { method: body ? "POST" : "GET", headers: { ...H, ...(token ? { "X-BA-Visitor": token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { ...r, json: parse(r.text) };
  };
  return { call, async open() { const r = await call("visitor", { body: {} }); token = r.json?.token || r.json?.visitor || ""; return r; }, get token() { return token; } };
}

/** Uma resposta plausível (primeira opção) para a pergunta pública `it`. */
export function firstAnswer(it) {
  if (it.eval === "choice" && it.shape !== "parts" && it.ui?.options?.length) return { kind: "choice", sel: [it.ui.options[0].l ?? it.ui.options[0].letter ?? "A"] };
  if (it.eval === "self") return { kind: "text", text: "Resposta de ensaio: ação, coração e x² = 4." };
  return { kind: "blank" };
}

export async function verify(site, o = {}) {
  site = site.replace(/\/?$/, "/");
  const out = [];
  const add = (area, ok, text) => out.push({ area, level: ok === true ? "ok" : ok === "aviso" ? "aviso" : "erro", text });
  const u = new URL(site);

  // páginas públicas
  const home = await req(site);
  add("Páginas", home.status === 200 && /<\/html>\s*$/.test(home.text), `página inicial: ${home.status || home.error}`);
  const sm = await req(site + "sitemap.xml");
  const locs = [...sm.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1].replace(/&amp;/g, "&")).pathname);
  add("Páginas", sm.status === 200 && locs.length > 0, `sitemap: ${sm.status || sm.error}, ${locs.length} endereços`);
  add("Páginas", !locs.some((p) => /\/(treino|conta)\//.test(p)), "treino e conta fora do sitemap");
  const n = Math.min(o.paginas ?? 25, locs.length);
  const bad = [];
  let slow = 0;
  for (let i = 0; i < n; i++) {
    const p = locs[Math.floor((i * locs.length) / n)];
    const t0 = Date.now();
    const r = await req(u.origin + p);
    slow = Math.max(slow, Date.now() - t0);
    const canon = (r.text.match(/<link rel="canonical" href="([^"]+)"/) || [])[1];
    if (r.status !== 200) bad.push(`${p} (${r.status || r.error})`);
    else if (!/<\/html>\s*$/.test(r.text)) bad.push(`${p} (página incompleta)`);
    else if (!canon || new URL(canon).pathname !== p) bad.push(`${p} (canonical errado)`);
    else if (/<b>(Warning|Fatal error|Notice|Deprecated|Parse error)<\/b>/.test(r.text)) bad.push(`${p} (erro de PHP à vista)`);
  }
  add("Páginas", !bad.length, `${n} páginas do sitemap abertas${bad.length ? ", com problemas: " + bad.slice(0, 5).join("; ") : `, a mais lenta em ${slow} ms`}`);
  if (locs.length > 1) {
    const p = locs[1];
    const r = await req(u.origin + p.replace(/\/$/, ""));
    add("Páginas", r.status === 301 && new URL(r.h.get("location") || "/", u.origin).pathname === p, `endereço sem barra final: ${r.status}`);
  }
  const nf = await req(site + "nao-existe-mesmo/");
  add("Páginas", nf.status === 404, `página inexistente: ${nf.status}`);

  // primeiro pedido à API: num servidor acabado de preparar é ele que fecha _dados/ (criada à mão para o config.php)
  const v = visitor(site);
  const op = await v.call("options");

  // pastas fechadas: 403 (ou 404) e nunca conteúdo
  const closed = ["_inc/head.php", "_inc/export-manifest.json", "_app/", "_app/page.php", "_app/paginas.json", "_app/bomaluno/", "_app/bomaluno/catalogo.json", "_app/bomaluno/config.exemplo.php",
    "_app/bomaluno/lib/cli.php", "_app/bomaluno/lib/api.php", "_dados/", "_dados/config.php", "_dados/bomaluno.sqlite", "_dados/outbox/"];
  const sub = (home.text.match(/href="[^"]*\/exercicios\/(1[12]-ano)\/([a-z0-9-]+)\/"/) || []).slice(1).join("-").replace("-ano-", "-");
  if (sub) closed.push(`_app/bomaluno/disciplinas/${sub}.json`);
  const open = [];
  for (const c of closed) {
    const r = await req(site + c);
    if (r.status !== 403 && r.status !== 404) open.push(`${c} (${r.status || r.error})`);
  }
  add("Pastas fechadas", !open.length, open.length ? `ABERTAS À WEB: ${open.join("; ")}. Confirmar os .htaccess e o AllowOverride` : `${closed.length} endereços internos recusados`);
  const left = [];
  for (const c of ["_aplicar.php", "_apagar.txt"]) if ((await req(site + c)).status !== 404) left.push(c);
  add("Pastas fechadas", left.length ? "aviso" : true, left.length ? `ficou no servidor: ${left.join(", ")} (abrir o _aplicar.php com a chave)` : "ficheiros do envio já apagados");

  // https e cabeçalhos
  if (u.protocol === "https:") {
    const r = await req(site.replace("https:", "http:"));
    add("HTTPS", [301, 308].includes(r.status) && (r.h.get("location") || "").startsWith("https://"), `http passa a https: ${r.status || r.error}`);
  }
  if (/\d/.test(home.h.get("x-powered-by") || "")) add("Cabeçalhos", "aviso", "o servidor mostra a versão do PHP (expose_php = Off no alojamento)");

  // aplicação de treino
  const tr = await req(site + "treino/"), ct = await req(site + "conta/");
  if (o.semTreino) {
    add("Treino", tr.status === 404 && ct.status === 404, `sem Bom Aluno: treino ${tr.status}, conta ${ct.status}`);
    return out;
  }
  for (const [k, r] of [["treino", tr], ["conta", ct]]) {
    add("Treino", r.status === 200 && /id="ba-app"/.test(r.text), `página ${k}: ${r.status || r.error}`);
    add("Treino", /<meta name="robots" content="[^"]*noindex/.test(r.text), `${k} com noindex`);
    add("Treino", !/googletagmanager|adsbygoogle|gtag\(/.test(r.text), `${k} sem medição nem publicidade da Google`);
  }
  for (const m of new Set([...tr.text.matchAll(/(?:src|href)="([^"]*\/treino\/app\.(?:js|css)\?v=[^"]+)"/g)].map((x) => x[1]))) {
    const r = await req(new URL(m, site).href, { headers: { "Accept-Encoding": "gzip" } });
    const type = r.h.get("content-type") || "";
    add("Treino", r.status === 200 && (/\.js\?/.test(m) ? /javascript/ : /css/).test(type), `${m.split("/").pop()}: ${r.status}, ${type}`);
    if (!r.h.get("content-encoding")) add("Treino", "aviso", `${m.split("/").pop().split("?")[0]} segue sem compressão (${Math.round(r.text.length / 1024)} KB)`);
  }

  // API
  if (o.desligado) {
    add("API", op.status === 503 && op.json?.error === "desativado", `desligada: ${op.status} ${op.json?.error || ""}`);
    return out;
  }
  const un = await v.call("nao_existe");
  add("API", un.status === 404 && un.json?.error === "acao_desconhecida", `ação desconhecida: ${un.status}`);
  add("API", (un.h.get("cache-control") || "").includes("no-store") && /noindex/.test(un.h.get("x-robots-tag") || ""), "respostas sem cache e sem indexação");
  const api = `${site}treino/api.php?a=visitor`;
  add("API", (await req(api)).status === 405, "criar visitante por GET recusado");
  add("API", (await req(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status === 400, "escrita sem o cabeçalho da aplicação recusada");
  add("API", (await req(api, { method: "POST", headers: { "X-Requested-With": "bomaluno", "Content-Type": "text/plain" }, body: "{}" })).status === 415, "escrita sem JSON recusada");
  if (!o.treino) return out;

  // treino completo de visitante (escreve)
  try {
    const need = (r, what) => { if (!r.json?.ok) throw new Error(`${what}: ${r.status || r.error} ${r.json?.error || ""}`); return r.json; };
    need(await v.open(), "visitante");
    const subs = need(await v.call("options"), "disciplinas").subjects;
    add("Treino completo", subs.length > 0, `${subs.length} disciplinas`);
    const sid = (subs.find((s) => /matematica-a|teste/.test(s.id)) || subs[0]).id;
    const sel = need(await v.call("select", { body: { subject: sid, scope: "livre", topics: [], fmt: "ambos", source: "misto", n: 5 } }), "escolher perguntas");
    const st = need(await v.call("start", { body: { subject: sid, mode: sel.mode || "treino", items: sel.items, meta: sel.meta || {} } }), "começar");
    const leak = JSON.stringify(st);
    add("Treino completo", !/"(key|solutionHtml|criterionHtml)":(?!null|"")/.test(leak), "as respostas certas não vão para o navegador antes da entrega");
    let seq = 0;
    for (const it of st.items) need(await v.call("save", { body: { attempt: st.attempt, pos: it.pos, seq: ++seq, flagged: false, answer: firstAnswer(it) } }), `guardar ${it.pos}`);
    const other = visitor(site);
    need(await other.open(), "segundo visitante");
    add("Treino completo", (await other.call("state", { query: { attempt: st.attempt } })).status === 404, "outro visitante não vê este treino");
    const early = await v.call("review", { query: { attempt: st.attempt } });
    add("Treino completo", early.status === 409, "a correção não abre antes da entrega");
    const deliverKey = `ensaio-${Date.now()}`;
    const d1 = need(await v.call("deliver", { body: { attempt: st.attempt, deliverKey } }), "entregar");
    const d2 = need(await v.call("deliver", { body: { attempt: st.attempt, deliverKey } }), "repetir a entrega");
    add("Treino completo", JSON.stringify(d1) === JSON.stringify(d2), "repetir a entrega dá o mesmo resultado");
    const rv = need(await v.call("review", { query: { attempt: st.attempt } }), "rever");
    const txt = rv.items.find((i) => i.eval === "self");
    add("Treino completo", rv.items.length === st.items.length, `${rv.items.length} perguntas na revisão`);
    if (txt) add("Treino completo", JSON.stringify(txt).includes("ação, coração e x²"), "acentos e símbolos guardados sem erros");
    need(await v.call("history"), "histórico");
  } catch (e) {
    add("Treino completo", false, e.message);
  }
  return out;
}

export function print(out) {
  for (const r of out) console.log(r.level.toUpperCase().padEnd(6), r.area + ":", r.text);
  const e = out.filter((r) => r.level === "erro").length, a = out.filter((r) => r.level === "aviso").length;
  console.log(`${out.length - e - a} certos, ${a} avisos, ${e} erros`);
  return e;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const val = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
  const site = val("site");
  if (!site || !/^https?:\/\//.test(site)) { console.error("uso: verificar-servidor.mjs --site https://…/exercicios/ [--paginas 25] [--sem-treino | --desligado | --treino] [--json]"); process.exit(2); }
  const out = await verify(site, { paginas: val("paginas") ? +val("paginas") : undefined, semTreino: args.includes("--sem-treino"), desligado: args.includes("--desligado"), treino: args.includes("--treino") });
  const errors = args.includes("--json") ? (console.log(JSON.stringify(out, null, 1)), out.filter((r) => r.level === "erro").length) : print(out);
  process.exit(errors ? 1 : 0);
}
