// Fase K.2: junta as propostas das frentes (data/question-quality/k2/<frente>/propostas.json) a corrections.json
// como «proposta» (nunca «aprovada»), origem «k2».
//
//   node --import ./scripts/bom-aluno/register.mjs scripts/question-quality/k2-aplicar.mjs [--ficheiro <propostas.json> ...]
//        [--dir <pasta de dados>] [--gravar]
//
// - Sem --ficheiro lê todos os data/question-quality/k2/**/propostas.json.
// - --dir: pasta de dados (corrections.json); senão QQ_DATA_DIR; senão data/question-quality.
// - Cada proposta é validada (assertCorrectionShape) e verificada contra a pergunta atual, tal como o painel a vê
//   (checkCorrection, com as imagens a existir na pasta da prova).
// - Se o loc já tem correção «proposta» ou «adiada», combina num `multi` (a anterior primeiro), mantém o estado e acrescenta
//   uma entrada ao histórico. «aprovada», «rejeitada», «revertida» e «obsoleta» nunca são tocadas (ficam como recusadas).
// - Por omissão só simula e imprime o resumo por frente. Só grava com --gravar (com o trinco das correções e uma cópia
//   corrections.json.k2-<hora>.bak ao lado). Idempotente: correr duas vezes não duplica nada.
import fs from "node:fs";
import path from "node:path";

import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const vals = (n) => args.flatMap((a, i) => (a === n && args[i + 1] ? [args[i + 1]] : []));
const gravar = flag("--gravar");
const repo = process.cwd();

const { qualityDir, withLock } = await import("../../src/lib/questionQuality/store.ts");
const { assertCorrectionShape } = await import("../../src/lib/questionQuality/recovery.ts");
const { checkCorrection, contentHash, locOf, readCorrections, saveCorrections, correctionsFile } = await import("../../src/lib/questionQuality/corrections.ts");
const { sha1 } = await import("../../src/lib/questionQuality/core.ts");
const { maxRisk } = await import("../../src/lib/questionQuality/eligibility.ts");

const dirArg = vals("--dir")[0];
const dir = dirArg ? path.resolve(dirArg) : qualityDir();

function proposalFiles() {
  const given = vals("--ficheiro");
  if (given.length) return given.map((f) => path.resolve(f));
  // as propostas vivem ao lado de corrections.json (respeita --dir e QQ_DATA_DIR); --propostas escolhe outra pasta
  const root = path.resolve(vals("--propostas")[0] || path.join(dir, "k2"));
  const out = [];
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === "propostas.json") out.push(p);
    }
  };
  walk(root);
  return out.sort();
}

const stepsOf = (p) => (p.op === "multi" ? p.steps : [p]);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Junta as propostas (lidas dos ficheiros) a `file`, em memória, e devolve o relatório. Exportada para os testes. */
export function juntarPropostas(file, batches, site, identity, now) {
  const report = {};
  for (const b of batches) {
    const r = (report[b.frente] ||= { novas: 0, combinadas: 0, jaPresentes: 0, recusadas: 0, motivos: {} });
    const refuse = (loc, why) => { r.recusadas++; (r.motivos[why] ||= []).push(loc); };
    for (const p of b.propostas) {
      const loc = String(p?.loc || "");
      try {
        assertCorrectionShape(p?.payload);
      } catch (e) { refuse(loc, `forma inválida: ${e.message}`); continue; }
      const hit = site.get(loc);
      if (!hit) { refuse(loc, "pergunta desconhecida (loc não existe)"); continue; }
      const { q, e, p: paper } = hit;
      const jobId = loc.split("#")[0];
      const baseHash = contentHash(q);
      const cur = file.corrections[loc];
      if (cur && !["proposta", "adiada"].includes(cur.status)) { refuse(loc, `já tem correção «${cur.status}»: não é tocada`); continue; }
      if (cur && cur.baseHash !== baseHash) { refuse(loc, "a pergunta mudou desde a proposta existente"); continue; }
      if (cur && stepsOf(p.payload).every((s) => stepsOf(cur.payload).some((x) => same(x, s)))) { r.jaPresentes++; continue; }

      const steps = cur ? [...stepsOf(cur.payload), ...stepsOf(p.payload).filter((s) => !stepsOf(cur.payload).some((x) => same(x, s)))] : stepsOf(p.payload);
      if (steps.length > 20) { refuse(loc, "mais de 20 passos depois de combinar"); continue; }
      const payload = cur || steps.length > 1 ? { op: "multi", steps } : steps[0];
      try { assertCorrectionShape(payload); } catch (err) { refuse(loc, `forma inválida depois de combinar: ${err.message}`); continue; }
      const bad = checkCorrection(q, payload, { jobId });
      if (bad) { refuse(loc, `não encaixa na pergunta atual: ${bad}`); continue; }

      const id = `cor_${sha1(`${loc}|${baseHash}|${JSON.stringify(payload)}`, 12)}`;
      const extra = { fonte: p.fonte || "", risco: p.risco || "", nota: p.nota || "" };
      if (!cur) {
        file.corrections[loc] = {
          id, loc, itemId: identity.itemOf(paper, e, q), v: e.version || "1", baseHash, payload, verdict: "recuperavel", form: payload.op,
          reason: extra.nota || `proposta K.2 (${b.frente})`, evidence: extra.fonte ? [extra.fonte] : [], status: "proposta", createdAt: now, updatedAt: now,
          origin: "k2", ...extra, history: [{ at: now, by: "k2-aplicar", action: "proposta", note: b.frente }],
        };
        r.novas++;
      } else {
        cur.history.push({ at: now, by: "k2-aplicar", action: "combinada", note: `${b.frente}: ${extra.nota || extra.fonte}`.slice(0, 300), payload: cur.payload, baseHash: cur.baseHash });
        Object.assign(cur, {
          id, payload, updatedAt: now, origin: cur.origin === "k1" ? "k1" : "k2",
          evidence: [...(cur.evidence || []), ...(extra.fonte ? [extra.fonte] : [])],
          fonte: [cur.fonte, extra.fonte].filter(Boolean).join(" | "), // uma combinação nunca baixa o risco: fica o maior (uma proposta K.1 sem risco conta como médio)
          risco: maxRisk(cur.risco || (cur.origin === "k1" || cur.status === "adiada" || !cur.origin || cur.origin === "auditor" ? "medio" : ""), extra.risco || "medio"), nota: [cur.nota, extra.nota].filter(Boolean).join(" | "),
        });
        r.combinadas++;
      }
    }
  }
  return report;
}

async function main() {
const files = proposalFiles();
const batches = files.map((f) => {
  const j = JSON.parse(fs.readFileSync(f, "utf8"));
  if (!Array.isArray(j.propostas)) throw new Error(`${f}: falta «propostas»`);
  return { frente: j.frente || path.basename(path.dirname(f)), file: f, propostas: j.propostas };
});

const { loadSiteData } = await import("../../src/lib/siteExport/model.ts");
const { loadIdentity } = await import("../../src/lib/bomAluno/identity.ts");
const { papers } = await loadSiteData({ corrections: false });
const site = new Map();
for (const p of papers) for (const e of p.versions) for (const q of e.questions) site.set(locOf(e.jobId || e.key, e, q), { p, e, q });
const identity = loadIdentity();
const now = new Date().toISOString();

let report;
if (gravar) {
  report = withLock(dir, "corrections", () => {
    const file = readCorrections(dir);
    const rep = juntarPropostas(file, batches, site, identity, now);
    const changed = Object.values(rep).some((r) => r.novas || r.combinadas);
    if (changed) {
      const f = correctionsFile(dir);
      if (fs.existsSync(f)) fs.copyFileSync(f, `${f}.k2-${now.replace(/[:.]/g, "-")}.bak`);
      saveCorrections(file, dir);
    }
    return rep;
  });
} else {
  report = juntarPropostas(structuredClone(readCorrections(dir)), batches, site, identity, now);
}

console.log(`${gravar ? "GRAVADO" : "SIMULAÇÃO (nada gravado; usa --gravar)"} em ${correctionsFile(dir)}`);
console.log(`ficheiros: ${files.length}`);
for (const [frente, r] of Object.entries(report)) {
  console.log(`\n${frente}: novas ${r.novas}, combinadas ${r.combinadas}, já presentes ${r.jaPresentes}, recusadas ${r.recusadas}`);
  for (const [why, locs] of Object.entries(r.motivos)) console.log(`  - ${locs.length} × ${why}${locs.length <= 3 ? ` (${locs.join(", ")})` : ` (ex.: ${locs[0]})`}`);
}
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
