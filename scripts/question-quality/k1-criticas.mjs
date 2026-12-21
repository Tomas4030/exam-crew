// Fase K.1.2: propostas de reparação das perguntas críticas, confirmadas uma a uma nos PDFs oficiais.
// Cada proposta é verificada contra o conteúdo atual (checkCorrection) e entra como «proposta» (origem k1), nunca
// aprovada. As que precisariam de ficheiros novos ficam só como evidência, com exclusão temporária recomendada.
//   node --import ./scripts/bom-aluno/register.mjs scripts/question-quality/k1-criticas.mjs [--gravar]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
process.chdir(repo);
const { loadSiteData } = await import("../../src/lib/siteExport/model.ts");
const { contentHash, locOf, checkCorrection, readCorrections, saveCorrections } = await import("../../src/lib/questionQuality/corrections.ts");
const { qualityDir, withLock, writeJsonAtomic } = await import("../../src/lib/questionQuality/store.ts");
const { sha1 } = await import("../../src/lib/questionQuality/core.ts");

// Verificado à mão nos PDFs (ver docs/question-quality/K1-VALIDACAO.md); as páginas contam a partir de 1.
const CASES = [
  { loc: "exam_1797004843735_eduqa_agm427#grupo_i_q3", rule: "criterios.chave_contraditoria",
    fonte: "Critérios 639 EE 2023 (versão única), p. 7: «3. Chave de resposta: (A)»; enunciado p. 3",
    payload: { op: "fix", source: "Critérios de classificação 639, época especial 2023, p. 7", answer: "A" },
    nota: "A resposta extraída (C) estava errada; o critério extraído (A) coincide com o PDF." },
  { loc: "exam_1797005065746_eduqa_9crw4k#grupo_i_q4", rule: "criterios.chave_contraditoria",
    fonte: "Critérios 639 EE 2022 (versão única), p. 9: «4. Chave: (D)» (a camada de texto tem um «B)» escondido que não se vê na página)",
    payload: { op: "fix", source: "Critérios de classificação 639, época especial 2022, p. 9", answer: "D" },
    nota: "A resposta extraída (A) estava errada; o texto «(D)B)» do critério extraído vem de texto escondido no PDF." },
  { loc: "exam_1797015771284_eduqa_fsgntl#parte_b_q3_4", rule: "imagens.corrompida",
    fonte: "Enunciado 550 EE 2021, p. 12: as quatro opções são texto (intensity, certainty, hope, irony)",
    payload: { op: "fix", source: "Enunciado 550, época especial 2021, p. 12", dropOptionImages: ["A"] },
    nota: "A imagem da opção A (95 bytes) é um resto vazio; o texto da opção está completo." },
  { loc: "exam_1796406366556_100_8nxgg4#grupo_ii_q7", rule: "imagens.corrompida",
    fonte: "Enunciado 639 2015 2.ª fase, p. 6: opções em texto (permissão, certeza, possibilidade, obrigação)",
    payload: { op: "fix", source: "Enunciado 639, 2.ª fase 2015, p. 6", dropOptionImages: ["A", "B", "C"] },
    nota: "As imagens B e C (98-99 bytes) estão vazias e a A é um recorte do próprio texto; o texto das opções está completo." },
  { loc: "exam_1796659194960_7_dibcsp#q1_6", rule: "opcoes.vazia",
    fonte: "Enunciado 715 2010 1.ª fase, p. 6: as quatro opções são esquemas; as imagens existentes correspondem ao PDF",
    payload: { op: "fix", source: "Enunciado 715, 1.ª fase 2010, p. 6", linkOptionImages: { A: "assets/options/q1_6_option_a.png", B: "assets/options/q1_6_option_b.png", C: "assets/options/q1_6_option_c.png", D: "assets/options/q1_6_option_d.png" } },
    nota: "As imagens existiam na pasta da prova mas não estavam ligadas às opções." },
];
const EVIDENCE_ONLY = [
  { loc: "exam_1796659106769_18_jt11lg#grupo_v_q2_1", rule: "opcoes.vazia", recomendacao: "exclusao_temporaria",
    fonte: "Enunciado 715 2016 2.ª fase, p. 12: quatro gráficos x(t)",
    recuperado: [path.join(process.env.QQ_DATA_DIR || "data/question-quality", "k1", "recuperadas", "fq2016f2_v2_1_C.png"), path.join(process.env.QQ_DATA_DIR || "data/question-quality", "k1", "recuperadas", "fq2016f2_v2_1_D.png")],
    nota: "Faltam as imagens das opções C e D. Foram recortadas do PDF oficial, mas juntá-las exige escrever na pasta da prova (não autorizado nesta fase)." },
  { loc: "exam_1797009175339_eduqa_2ezzb1#grupo_i_q2", rule: "imagens.corrompida", recomendacao: "exclusao_temporaria",
    fonte: "Enunciado 142 2002 1.ª fase 2.ª chamada, p. 3: nota à margem «₁H ₂He»",
    recuperado: [path.join(process.env.QQ_DATA_DIR || "data/question-quality", "k1", "recuperadas", "qui2002_grupo_i_q2_figura.png")],
    nota: "A figura (90 bytes) está vazia; o recorte do PDF foi recuperado, mas substituí-la exige escrever na pasta da prova." },
];

const { papers } = await loadSiteData({ corrections: false });
const byLoc = new Map();
for (const p of papers) for (const e of p.versions) for (const q of e.questions) byLoc.set(locOf(e.jobId || e.key, e, q), { p, e, q });
const now = new Date().toISOString();
const out = [];
for (const c of CASES) {
  const hit = byLoc.get(c.loc);
  if (!hit) { out.push({ ...c, resultado: "FONTE_INDISPONIVEL", erro: "pergunta não encontrada" }); continue; }
  const err = checkCorrection(hit.q, c.payload);
  out.push({ ...c, resultado: err ? "INCORRETA" : "CORRIGIDA_EM_PROPOSTA", erro: err || undefined, baseHash: contentHash(hit.q) });
}
for (const c of EVIDENCE_ONLY) out.push({ ...c, resultado: "NECESSITA_NOVA_EXTRACAO" });
console.log(JSON.stringify(out.map((x) => ({ loc: x.loc, resultado: x.resultado, erro: x.erro })), null, 1));

if (process.argv.includes("--gravar")) {
  const { loadIdentity } = await import("../../src/lib/bomAluno/identity.ts");
  const idn = loadIdentity();
  const dir = qualityDir();
  withLock(dir, "corrections", () => {
    const f = readCorrections(dir);
    for (const x of out.filter((y) => y.resultado === "CORRIGIDA_EM_PROPOSTA")) {
      const { p, e, q } = byLoc.get(x.loc);
      const cur = f.corrections[x.loc];
      if (cur && cur.status !== "proposta" && cur.status !== "obsoleta") continue; // nunca mexe numa decisão humana
      if (cur && (cur.history || []).some((h) => h.by !== "auditor" && h.by !== "k1")) continue; // nem numa proposta que alguém editou
      const id = `cor_${sha1(JSON.stringify([x.loc, x.baseHash, x.payload]), 12)}`;
      if (cur && cur.id === id && cur.status === "proposta") continue; // já gravada: correr de novo não muda nada
      f.corrections[x.loc] = {
        id, loc: x.loc, itemId: idn.itemOf(p, e, q), v: e.version || "1",
        baseHash: x.baseHash, payload: x.payload, verdict: "recuperavel", form: "reparacao_fontes_oficiais", reason: x.nota, evidence: [x.fonte, `regra: ${x.rule}`],
        status: "proposta", createdAt: now, updatedAt: now, origin: "k1",
        history: [...(cur?.history || []), { at: now, by: "k1", action: "proposta", note: "confirmada à mão nos PDFs oficiais; por aprovar" }],
      };
    }
    saveCorrections(f, dir);
  });
  writeJsonAtomic(path.join(dir, "k1", "criticas-resultado.json"), { at: now, casos: out });
  console.log("Gravado: propostas (origem k1) e data/question-quality/k1/criticas-resultado.json");
}
