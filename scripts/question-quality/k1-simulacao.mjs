// Fase K.1.9: prepara uma CÓPIA ISOLADA do estado de qualidade em que as propostas validadas tecnicamente na K.1.4
// (e as cinco reparações K.1.2) ficam «aprovada». Nada no estado real (data/question-quality/) é alterado: a cópia vai
// para a pasta indicada e serve para construir o site com QQ_DATA_DIR=<pasta> e comparar com a construção de base.
//
//   node --import ./scripts/bom-aluno/register.mjs scripts/question-quality/k1-simulacao.mjs --para <pasta fora de data/>
//
// Regras: só entram propostas cujo resultado é VALIDADA_TECNICAMENTE, ou CORRIGIDA_EM_PROPOSTA com uma alteração que
// passa a validação de forma (substitui a proposta só na cópia). Nada de INCORRETA, AMBIGUA, NOVA_EXTRACAO, etc.
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const i = args.indexOf("--para");
const out = i >= 0 ? path.resolve(args[i + 1] || "") : "";
const repo = process.cwd();
const real = process.env.QQ_DATA_DIR ? path.resolve(process.env.QQ_DATA_DIR) : path.join(repo, "data", "question-quality");
if (!out || out.toLowerCase().startsWith(path.join(repo, "data").toLowerCase())) {
  console.error("uso: k1-simulacao.mjs --para <pasta fora de data/>");
  process.exit(2);
}
const { assertCorrectionShape: validatePayload } = await import("../../src/lib/questionQuality/recovery.ts");
const { readValidation } = await import("../../src/lib/questionQuality/panel.ts");
const { DECISION_FILES } = await import("../../src/lib/questionQuality/decisions.ts");

const corr = JSON.parse(fs.readFileSync(path.join(real, "corrections.json"), "utf8"));
const val = readValidation(real);
const now = new Date().toISOString();
const res = { aprovadas: 0, substituidas: 0, ignoradas: {}, semValidacao: 0, invalidas: [] };
for (const c of Object.values(corr.corrections)) {
  if (c.status !== "proposta") continue;
  const v = val.byLoc.get(c.loc);
  if (!v) { res.semValidacao++; continue; }
  let ok = v.resultado === "VALIDADA_TECNICAMENTE";
  if (v.resultado === "CORRIGIDA_EM_PROPOSTA") {
    const alt = v.alteracaoProposta;
    if (alt && typeof alt === "object" && alt.op) {
      try { validatePayload(alt); c.payload = alt; res.substituidas++; ok = true; } catch (e) { res.invalidas.push(`${c.id}: ${e.message}`); }
    } else if (c.origin === "k1") ok = true; // reparações K.1.2: a proposta gravada já é a corrigida
  }
  if (!ok) { res.ignoradas[v.resultado] = (res.ignoradas[v.resultado] || 0) + 1; continue; }
  c.status = "aprovada";
  c.history = [...(c.history || []), { at: now, by: "simulacao-k1", action: "aprovada", note: "só na cópia isolada da K.1.9" }];
  res.aprovadas++;
}
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "corrections.json"), JSON.stringify(corr, null, 1));
// Todos os ficheiros de decisões (corrections.json já foi escrito acima, com as aprovações só da cópia), mais decisoes.json e history.json.
const copiados = [];
for (const f of [...DECISION_FILES, "decisoes.json", "history.json"]) {
  if (f === "corrections.json") continue;
  if (fs.existsSync(path.join(real, f))) { fs.copyFileSync(path.join(real, f), path.join(out, f)); copiados.push(f); }
}
res.copiados = ["corrections.json", ...copiados];
fs.writeFileSync(path.join(out, "simulacao.json"), JSON.stringify({ at: now, ...res }, null, 1));
console.log(JSON.stringify(res, null, 1));
