// Fase K.2.1: cópia de segurança dos dados privados da qualidade (não reconstruíveis e fora do git).
//
//   node scripts/question-quality/k2-copia.mjs criar [--destino <pasta>] [--rotulo <texto>] [--extra <ficheiro|pasta> ...]
//   node scripts/question-quality/k2-copia.mjs verificar <pasta-da-copia>
//   node scripts/question-quality/k2-copia.mjs restaurar <pasta-da-copia> <pasta-vazia>
//
// «criar» copia (nunca move nem apaga) para <destino>/<data>-<rotulo>/ e escreve manifesto.json com o tamanho, a data de
// modificação e o sha256 de cada ficheiro, o commit do código e contagens das correções. O destino por omissão é
// ../backups-qualidade (ao lado do repositório, fora do git e das pastas temporárias). «verificar» volta a calcular os
// hashes da cópia; «restaurar» copia para uma pasta vazia e confirma cada hash. Nada escreve em data/.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

// O que entra: tudo o que não se reconstrói a partir do código e dos PDFs públicos sem custo.
// (data/question-quality/cache é reconstruível e fica de fora; data/output inteiro tem ~3 GB e entra só com --output.)
const BASE = [
  "data/question-quality", // correções, decisões, histórico, resultados da K.1, execuções da auditoria, cópias anteriores
  "data/jobs.json",
  "data/queue.json",
  "data/bom-aluno", // identidade e configuração local do Bom Aluno
  "data/site-export-manifest.json",
];
// os caminhos acima são relativos à raiz do repositório: recusar correr noutra pasta (senão a cópia sairia vazia)
if (!fs.existsSync("data/question-quality") || !fs.existsSync("scripts/question-quality/k2-copia.mjs"))
  throw new Error("corre este script na raiz do repositório (exam-crew): data/question-quality não existe aqui");
const EXCLUIR = [/^data\/question-quality\/cache(\/|$)/];

const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const rel = (p) => p.split(path.sep).join("/");
function walk(p, out) {
  if (!fs.existsSync(p)) return out;
  const st = fs.statSync(p);
  if (st.isFile()) out.push(rel(p));
  else for (const e of fs.readdirSync(p)) walk(path.join(p, e), out);
  return out;
}
const k1Assets = () => {
  const out = [];
  if (!fs.existsSync("data/output")) return out;
  for (const job of fs.readdirSync("data/output")) {
    const d = path.join("data/output", job, "assets", "options");
    if (!fs.existsSync(d)) continue;
    for (const sub of fs.readdirSync(d)) if (/^k\d/.test(sub)) walk(path.join(d, sub), out);
  }
  // recortes novos da K.2 (data/output/<job>/assets/k2/): não estão nos originais e não se reconstroem
  for (const job of fs.readdirSync("data/output")) walk(path.join("data/output", job, "assets", "k2"), out);
  return out;
};

function criar(args) {
  const opt = (k, def) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : def; };
  const destino = path.resolve(opt("--destino", path.join("..", "backups-qualidade")));
  const rotulo = (opt("--rotulo", "copia") || "copia").replace(/[^\w.-]+/g, "-");
  const extras = []; args.forEach((a, i) => { if (a === "--extra") extras.push(args[i + 1]); });
  const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
  const pasta = path.join(destino, `${stamp}-${rotulo}`);
  if (fs.existsSync(pasta)) throw new Error(`já existe: ${pasta}`);

  const files = new Set();
  for (const b of BASE) walk(b, []).forEach((f) => { if (!EXCLUIR.some((r) => r.test(f))) files.add(f); });
  k1Assets().forEach((f) => files.add(f));
  if (args.includes("--output")) walk("data/output", []).forEach((f) => files.add(f));
  const lista = [...files].sort();

  const entradas = [];
  for (const f of lista) {
    const alvo = path.join(pasta, "repo", f);
    fs.mkdirSync(path.dirname(alvo), { recursive: true });
    fs.copyFileSync(f, alvo, fs.constants.COPYFILE_EXCL);
    const st = fs.statSync(f);
    entradas.push({ caminho: f, bytes: st.size, modificado: st.mtime.toISOString(), sha256: sha(alvo) });
  }
  // ficheiros de fora do repositório (provas e cópias que estavam em pastas temporárias)
  for (const e of extras) {
    for (const f of walk(e, [])) {
      const nome = rel(path.relative(path.dirname(path.resolve(e)), path.resolve(f)));
      const alvo = path.join(pasta, "extra", nome);
      fs.mkdirSync(path.dirname(alvo), { recursive: true });
      fs.copyFileSync(f, alvo, fs.constants.COPYFILE_EXCL);
      const st = fs.statSync(f);
      entradas.push({ caminho: `extra/${nome}`, origem: f, bytes: st.size, modificado: st.mtime.toISOString(), sha256: sha(alvo) });
    }
  }
  let commit = null;
  try { commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(); } catch { /* sem git */ }
  const corr = (() => { try { return JSON.parse(fs.readFileSync("data/question-quality/corrections.json", "utf8")).corrections; } catch { return {}; } })();
  const porEstado = {};
  for (const c of Object.values(corr)) porEstado[c.status] = (porEstado[c.status] || 0) + 1;
  const manifesto = {
    formato: 1, criadoEm: new Date().toISOString(), rotulo, commit,
    origem: process.cwd(), ficheiros: entradas.length, bytes: entradas.reduce((s, e) => s + e.bytes, 0),
    correcoes: { total: Object.keys(corr).length, porEstado },
    inclui: [...BASE, "data/output/*/assets/options/k*/**", ...(args.includes("--output") ? ["data/output/**"] : []), ...extras.map((e) => `extra: ${e}`)],
    excluido: ["data/question-quality/cache (reconstruível)", ...(args.includes("--output") ? [] : ["data/output (exceto recortes k*; usar --output)"])],
    entradas,
  };
  fs.writeFileSync(path.join(pasta, "manifesto.json"), JSON.stringify(manifesto, null, 1));
  console.log(`cópia: ${pasta}\n${entradas.length} ficheiros, ${(manifesto.bytes / 1e6).toFixed(1)} MB; correções ${manifesto.correcoes.total} ${JSON.stringify(porEstado)}`);
  return pasta;
}

function verificar(pasta) {
  const m = JSON.parse(fs.readFileSync(path.join(pasta, "manifesto.json"), "utf8"));
  const erros = [];
  for (const e of m.entradas) {
    const f = path.join(pasta, e.caminho.startsWith("extra/") ? e.caminho : path.join("repo", e.caminho));
    if (!fs.existsSync(f)) erros.push(`falta ${e.caminho}`);
    else if (sha(f) !== e.sha256) erros.push(`hash diferente ${e.caminho}`);
  }
  console.log(`${m.entradas.length} ficheiros verificados, ${erros.length} erro(s)`); erros.slice(0, 20).forEach((x) => console.log(" ", x));
  return erros.length === 0;
}

function restaurar(pasta, alvo) {
  alvo = path.resolve(alvo); pasta = path.resolve(pasta);
  const dentro = (base, p) => { const r = path.relative(base, p); return r && !r.startsWith("..") && !path.isAbsolute(r); };
  if (fs.existsSync(alvo) && fs.readdirSync(alvo).length) throw new Error(`a pasta de restauro tem de estar vazia: ${alvo}`);
  const m = JSON.parse(fs.readFileSync(path.join(pasta, "manifesto.json"), "utf8"));
  let ok = 0; const erros = [];
  for (const e of m.entradas) {
    const src = path.join(pasta, e.caminho.startsWith("extra/") ? e.caminho : path.join("repo", e.caminho));
    const dst = path.join(alvo, e.caminho);
    if (!dentro(alvo, dst) || !dentro(pasta, src)) { erros.push(`caminho fora da cópia/destino: ${e.caminho}`); continue; }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst, fs.constants.COPYFILE_EXCL);
    if (sha(dst) === e.sha256) ok++; else erros.push(e.caminho);
  }
  console.log(`restaurados ${ok}/${m.entradas.length} com o hash certo; ${erros.length} erro(s)`);
  return erros.length === 0;
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "criar") criar(rest);
else if (cmd === "verificar") process.exitCode = verificar(rest[0]) ? 0 : 1;
else if (cmd === "restaurar") process.exitCode = restaurar(rest[0], rest[1]) ? 0 : 1;
else { console.log("uso: criar [--destino d] [--rotulo r] [--extra f] [--output] | verificar <copia> | restaurar <copia> <pasta-vazia>"); process.exitCode = 2; }
