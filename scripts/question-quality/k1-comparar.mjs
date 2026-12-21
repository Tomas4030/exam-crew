// Fase K.1.9: compara duas construções locais (build-local.mjs --bomaluno --estatico): a de base e a feita com a cópia
// isolada do estado de qualidade (QQ_DATA_DIR) em que as propostas validadas ficam aprovadas. Só lê.
//
//   node scripts/question-quality/k1-comparar.mjs <pasta antes> <pasta depois> [--json <saída.json>]
//
// Por item do catálogo (id@v): forma de correção (eval), exclusões, chave (kh), revisão, âncora. Páginas públicas
// (fora de _app/): ficheiros acrescentados, retirados e alterados. Verifica também que nenhum ficheiro público contém
// a chave de um item corrigido automaticamente (o catálogo fica em _app/, negado ao público por .htaccess).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";

const [a, b] = process.argv.slice(2);
const jout = process.argv.includes("--json") ? process.argv[process.argv.indexOf("--json") + 1] : null;
if (!a || !b) { console.error("uso: k1-comparar.mjs <antes> <depois> [--json saída]"); process.exit(2); }
const base = (d) => path.join(d, "exercicios");
const AUTO = new Set(["choice", "order", "pairs", "tf", "numeric"]);

function items(dir) {
  const m = new Map();
  const p = path.join(base(dir), "_app", "bomaluno", "provas");
  for (const f of fs.readdirSync(p)) {
    const j = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(p, f))));
    for (const [k, it] of Object.entries(j.items)) m.set(k, { ...it, _file: f });
  }
  return m;
}
function walk(dir, rel = "", out = new Map()) {
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = path.posix.join(rel, e.name);
    if (e.isDirectory()) { if (r !== "_app") walk(dir, r, out); }
    else out.set(r, crypto.createHash("sha1").update(fs.readFileSync(path.join(dir, r))).digest("hex"));
  }
  return out;
}

const A = items(a), B = items(b);
const r = {
  itensAntes: A.size, itensDepois: B.size, idsSoAntes: [], idsSoDepois: [],
  passamAAutomatica: [], perdemAutomatica: [], mudamDeForma: [], passamAExcluidas: [], deixamDeSerExcluidas: [],
  mudaChave: 0, mudaRevisao: 0, mudaAncora: [], byEvalAntes: {}, byEvalDepois: {},
};
for (const [k, x] of A) { r.byEvalAntes[x.eval] = (r.byEvalAntes[x.eval] || 0) + 1; if (!B.has(k)) r.idsSoAntes.push(k); }
for (const [k, y] of B) {
  r.byEvalDepois[y.eval] = (r.byEvalDepois[y.eval] || 0) + 1;
  const x = A.get(k);
  if (!x) { r.idsSoDepois.push(k); continue; }
  const tag = `${k} ${y.file} ${y.label}: ${x.eval}→${y.eval}`;
  if (!AUTO.has(x.eval) && AUTO.has(y.eval)) r.passamAAutomatica.push(tag);
  else if (AUTO.has(x.eval) && !AUTO.has(y.eval)) r.perdemAutomatica.push(tag);
  else if (x.eval !== y.eval) r.mudamDeForma.push(tag);
  if (x.eval !== "excluded" && y.eval === "excluded") r.passamAExcluidas.push(`${tag} [${(y.excl || []).join(",")}]`);
  if (x.eval === "excluded" && y.eval !== "excluded") r.deixamDeSerExcluidas.push(tag);
  if (x.kh !== y.kh) r.mudaChave++;
  if (x.rev !== y.rev) r.mudaRevisao++;
  if (x.anchor !== y.anchor) r.mudaAncora.push(`${k}: ${x.anchor} → ${y.anchor}`);
}
const PA = walk(base(a)), PB = walk(base(b));
r.publicas = { antes: PA.size, depois: PB.size, acrescentadas: [...PB.keys()].filter((k) => !PA.has(k)), retiradas: [...PA.keys()].filter((k) => !PB.has(k)), alteradas: [...PB.keys()].filter((k) => PA.has(k) && PA.get(k) !== PB.get(k)) };
const ht = path.join(base(b), "_app", "bomaluno", ".htaccess");
r.appNegadoAoPublico = fs.existsSync(ht) && /Require all denied|Deny from all/.test(fs.readFileSync(ht, "utf8"));
const out = { ...r, idsSoAntes: r.idsSoAntes.length, idsSoDepois: r.idsSoDepois.length, exemplosIdsSoAntes: r.idsSoAntes.slice(0, 5), exemplosIdsSoDepois: r.idsSoDepois.slice(0, 5) };
if (jout) fs.writeFileSync(jout, JSON.stringify(out, null, 1));
const short = { ...out };
for (const k of ["passamAAutomatica", "perdemAutomatica", "mudamDeForma", "passamAExcluidas", "deixamDeSerExcluidas", "mudaAncora"]) short[k] = `${out[k].length}${out[k].length ? ` (ex.: ${out[k].slice(0, 2).join(" | ")})` : ""}`;
short.publicas = { antes: PA.size, depois: PB.size, acrescentadas: r.publicas.acrescentadas.length, retiradas: r.publicas.retiradas.length, alteradas: r.publicas.alteradas.length, exAlteradas: r.publicas.alteradas.slice(0, 5) };
console.log(JSON.stringify(short, null, 1));
