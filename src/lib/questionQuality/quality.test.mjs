// Fase K: motor de qualidade das perguntas (recuperação, correções, revisões, política, duplicados, regras e motor).
//   node --import ./scripts/bom-aluno/register.mjs --test src/lib/questionQuality/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { analyzeRecovery, applyCorrection, CorrectionMismatch } from "./recovery.ts";
import { provenRecovery } from "./proof.ts";
import { applyApprovedCorrections, contentHash, locOf, mergeProposals, updateCorrection } from "./corrections.ts";
import { currentReview, readReviews, saveReviews, setReview, addReprocess, readReprocess } from "./reviews.ts";
import { activeExclusions, decide, DEFAULT_POLICY, readPolicy, savePolicy, simulate } from "./policy.ts";
import { findDuplicates } from "./duplicates.ts";
import { incompleteCommand, RULE_BY_ID } from "./rules.ts";
import { runAudit, pruneRuns } from "./engine.ts";
import { renderItem } from "../bomAluno/catalog.ts";
import { interactionOf } from "../siteExport/interact.ts";
import { subjectByExamCode } from "../siteExport/subjects.ts";

const MAT = subjectByExamCode("635");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "qq-"));
const base = { type: "fill_blank", points: "12", weight: 1, figures: [], topics: [], criterion: "", criterionPoints: "", page: 1, needsContext: false, group: "", multi: false, isChoice: false };
const q = (o) => ({ ...base, id: "q1", number: "1", label: "1", statement: "Complete o texto seguinte.", options: [], answer: "", ...o });
const exam = (qs, extra = {}) => ({ key: "k1", jobId: "job_test_1", subject: MAT, grade: "12", kind: "exame", year: "2025", phase: "1", version: "1", code: "635",
  questions: qs, sourceUrl: "", criteriaUrl: "", audio: [], pointsTotal: 200, assets: new Map(), createdAt: "2026-01-01", slug: "2025-1-fase", ...extra });
const paper = (e) => ({ id: `p-${e.key}`, subject: MAT, grade: "12", kind: "exame", year: e.year, phase: e.phase, code: "635", slug: e.slug, versions: [e] });
const evalOf = (qq, e = exam([qq])) => renderItem(qq, e, "/exercicios/", null).eval;

const composite = (sep = "-") => q({
  options: ["I", "II", "III"].flatMap((n) => ["A", "B", "C"].map((l) => ({ letter: `${n}${sep}${l}`, text: `${n}${l} texto` }))),
  answer: "I → A); II → C); III → B)", criterion: "I → a)  II → c)  III → b)\nNível 3: Completa o texto com as 3 opções corretas. 12",
});

// ---------------------------------------------------------------- recuperação

test("recuperação: escolha por espaço com «I-A» e com «I A» vira uma escolha por espaço que o treino corrige", () => {
  for (const sep of ["-", " "]) {
    const qq = composite(sep);
    assert.equal(evalOf(qq), "self");
    const rec = provenRecovery({ q: qq, exam: exam([qq]) }, analyzeRecovery(qq, "self"));
    assert.equal(rec.verdict, "recuperavel", rec.reason);
    assert.equal(rec.form, "escolha_por_espaco");
    assert.equal(rec.keySource, "ambos");
    const fixed = applyCorrection(qq, rec.correction);
    assert.deepEqual(fixed.parts.map((p) => [p.n, p.answer]), [["I", "A"], ["II", "C"], ["III", "B"]]);
    assert.equal(evalOf(fixed), "choice");
    assert.equal(qq.parts, undefined, "a pergunta original não é tocada");
  }
});

test("recuperação: resposta e critério em desacordo ficam para revisão humana", () => {
  const qq = composite();
  qq.criterion = "I → b)  II → c)  III → b)";
  const rec = analyzeRecovery(qq, "self");
  assert.equal(rec.verdict, "revisao_humana");
  assert.match(rec.reason, /não coincidem/);
  assert.equal(rec.correction, undefined);
});

test("recuperação: correspondência letra → romano com chave completa é recuperável e as opções ficam intactas", () => {
  const qq = q({
    type: "matching", statement: "Faça corresponder a cada letra o número romano.",
    options: [..."ABC"].map((l) => ({ letter: l, text: `Expressão ${l}` })).concat(["I", "II", "III", "IV"].map((r) => ({ letter: r, text: `Termo ${r}` }))),
    answer: "A – IV; B – I; C – II", criterion: "A – IV; B – I; C – II",
  });
  const rec = provenRecovery({ q: qq, exam: exam([qq]) }, analyzeRecovery(qq, "self"));
  assert.equal(rec.verdict, "recuperavel", rec.reason);
  const fixed = applyCorrection(qq, rec.correction);
  assert.equal(fixed.options.length, qq.options.length);
  assert.deepEqual(interactionOf(fixed).key ?? fixed.quality.pairs.key, fixed.quality.pairs.key);
  assert.equal(evalOf(fixed), "pairs");
});

test("recuperação: critério de resposta escrita é falso positivo; sem chave nenhuma é informação insuficiente", () => {
  const fp = q({ type: "open_answer", options: [{ letter: "I", text: "a" }, { letter: "II", text: "b" }, { letter: "III", text: "c" }],
    criterion: "Tópicos de resposta: I. É falsa, porque… A classificação é feita de acordo com os níveis de desempenho." });
  assert.equal(analyzeRecovery(fp, "self").verdict, "falso_positivo");
  const none = q({ options: [{ letter: "A", text: "x" }, { letter: "B", text: "y" }, { letter: "C", text: "z" }] });
  assert.ok(["informacao_insuficiente", "revisao_humana"].includes(analyzeRecovery(none, "self").verdict));
  assert.equal(analyzeRecovery(none, "self").correction, undefined);
});

test("recuperação: uma correção que não encaixa nas opções é recusada (CorrectionMismatch)", () => {
  const qq = composite();
  assert.throws(() => applyCorrection(qq, { op: "parts", parts: [{ n: "I", idx: [0, 1, 2], answer: "Z" }, { n: "II", idx: [3, 4, 5], answer: "A" }] }), CorrectionMismatch);
  assert.throws(() => applyCorrection(qq, { op: "choice", keep: [99], move: [], answer: "A" }), CorrectionMismatch);
  assert.throws(() => applyCorrection(qq, { op: "pairs", slots: ["A", "B"], key: { A: "IX", B: "I" } }), CorrectionMismatch);
});

// ---------------------------------------------------------------- correções

function proposalFor(qq, e) {
  const rec = analyzeRecovery(qq, "self");
  return { loc: locOf(e.jobId, e, qq), itemId: "batest0001", v: "1", baseHash: contentHash(qq), payload: rec.correction, verdict: rec.verdict, form: rec.form, reason: rec.reason, evidence: rec.evidence };
}

test("correções: proposta → aprovada → aplicada na exportação; pergunta que muda → obsoleta e deixa de se aplicar; reverter", () => {
  const qq = composite();
  const e = exam([qq]);
  const file = { v: 1, corrections: {} };
  assert.deepEqual(mergeProposals(file, [proposalFor(qq, e)], "2026-01-01T00:00:00Z"), { added: 1, replaced: 0, kept: 0, obsolete: 0, retired: 0 });
  assert.equal(mergeProposals(file, [proposalFor(qq, e)]).kept, 1, "a mesma proposta não se duplica");
  const loc = locOf(e.jobId, e, qq);
  // por aprovar, nada muda na exportação
  const e0 = exam([composite()]);
  assert.equal(applyApprovedCorrections(e.jobId, e0, file).applied, 0);
  assert.equal(e0.questions[0].parts, undefined);
  assert.throws(() => updateCorrection(file, loc, { action: "approve", by: "" }), /responsável|quem/i);
  updateCorrection(file, loc, { action: "approve", by: "revisor" });
  const e1 = exam([composite()]);
  assert.equal(applyApprovedCorrections(e.jobId, e1, file).applied, 1);
  assert.equal(evalOf(e1.questions[0], e1), "choice");
  assert.match(e1.questions[0].quality.correction, /^cor_/);
  // a pergunta muda depois da aprovação
  const changed = composite();
  changed.statement += " (texto revisto)";
  const e2 = exam([changed]);
  const r2 = applyApprovedCorrections(e.jobId, e2, file);
  assert.equal(r2.applied, 0);
  assert.match(r2.warnings[0], /mudou/);
  assert.equal(mergeProposals(file, [proposalFor(changed, e2)]).replaced, 0);
  // (a mesma loc com outro conteúdo e a correção aprovada passa a obsoleta)
  const f2 = { v: 1, corrections: {} };
  mergeProposals(f2, [proposalFor(qq, e)]);
  updateCorrection(f2, loc, { action: "approve", by: "revisor" });
  assert.equal(mergeProposals(f2, [proposalFor(changed, e2)]).obsolete, 1);
  assert.equal(f2.corrections[loc].status, "obsoleta");
  updateCorrection(f2, loc, { action: "revert", by: "revisor", note: "não interessa" });
  assert.equal(f2.corrections[loc].status, "revertida");
  assert.ok(f2.corrections[loc].history.length >= 3);
  assert.throws(() => updateCorrection(f2, loc, { action: "approve", by: "revisor" }), /Não é possível/);
});

test("correções: uma auditoria completa retira da fila as propostas que deixou de fazer, sem tocar nas decididas", () => {
  const qq = composite();
  const e = exam([qq]);
  const file = { v: 1, corrections: {} };
  mergeProposals(file, [proposalFor(qq, e)]);
  const r = mergeProposals(file, [], undefined, { retireMissing: true });
  assert.equal(r.retired, 1);
  assert.equal(Object.values(file.corrections)[0].status, "obsoleta");
  assert.equal(mergeProposals(file, [proposalFor(qq, e)]).replaced, 1, "volta a proposta se o auditor a voltar a fazer");
  updateCorrection(file, locOf(e.jobId, e, qq), { action: "reject", by: "revisor" });
  assert.equal(mergeProposals(file, [], undefined, { retireMissing: true }).retired, 0);
});

// ---------------------------------------------------------------- revisões, reprocessamento e política

test("revisões: valem para a revisão do conteúdo em que foram feitas e guardam histórico", () => {
  const dir = tmp();
  const f = readReviews(dir);
  assert.throws(() => setReview(f, { itemId: "ba1", v: "1", rev: "r1", status: "falso_positivo", by: " " }), /responsável/);
  setReview(f, { itemId: "ba1", v: "1", rev: "r1", rule: "enunciado.truncado", status: "falso_positivo", by: "ana" });
  setReview(f, { itemId: "ba1", v: "1", rev: "r1", rule: "enunciado.truncado", status: "confirmado", by: "rui" });
  saveReviews(f, dir);
  const g = readReviews(dir);
  assert.equal(currentReview(g, "ba1", "1", "r1", "enunciado.truncado").status, "confirmado");
  assert.equal(currentReview(g, "ba1", "1", "r2", "enunciado.truncado"), null, "a pergunta mudou: a decisão deixa de contar");
  assert.equal(g.reviews["ba1@1|enunciado.truncado"].history.length, 2);
  assert.throws(() => setReview(g, { itemId: "ba1", v: "1", rev: "r1", rule: "x", status: "validada", by: "ana" }), /inteira/);
});

test("reprocessamento: só fica preparado (sem duplicar) e exige responsável", () => {
  const dir = tmp();
  addReprocess(dir, { itemId: "ba1", v: "1", jobId: "job", reason: "opções em falta", by: "ana" });
  addReprocess(dir, { itemId: "ba1", v: "1", jobId: "job", reason: "outra vez", by: "ana" });
  assert.equal(readReprocess(dir).requests.length, 1);
  assert.equal(readReprocess(dir).requests[0].status, "pedido");
  assert.throws(() => addReprocess(dir, { itemId: "ba2", v: "1", jobId: "job", reason: "x", by: "" }));
});

test("política: simulação por omissão, decisões e exclusões só quando ativa", () => {
  const dir = tmp();
  assert.equal(readPolicy(dir).modo, "simulacao");
  assert.equal(activeExclusions(dir), null);
  assert.equal(decide({ evalNow: "choice" }, [{ rule: "imagens.corrompida", severity: "HIGH" }], DEFAULT_POLICY), "exclusao_temporaria");
  assert.equal(decide({ evalNow: "choice" }, [{ rule: "criterios.chave_contraditoria", severity: "HIGH" }], DEFAULT_POLICY), "sem_correcao_automatica");
  assert.equal(decide({ evalNow: "self" }, [], DEFAULT_POLICY), "autoavaliacao");
  assert.equal(decide({ evalNow: "choice" }, [], DEFAULT_POLICY), "disponivel");
  const sim = simulate([{ q: { itemId: "ba1", v: "1", evalNow: "choice", usable: true }, findings: [{ rule: "imagens.corrompida", severity: "HIGH" }] }], DEFAULT_POLICY);
  assert.equal(sim.impact.saemDoTreino, 1);
  fs.writeFileSync(path.join(dir, "decisoes.json"), JSON.stringify({ decisions: { "ba1@1": { d: "exclusao_temporaria", rev: "r1" } } }));
  assert.equal(activeExclusions(dir), null, "em simulação a exportação não muda");
  savePolicy({ ...DEFAULT_POLICY, modo: "ativo" }, "ana", dir);
  assert.deepEqual([...activeExclusions(dir)], [["ba1@1", { d: "exclusao_temporaria", rev: "r1" }]]);
  assert.throws(() => savePolicy(DEFAULT_POLICY, "", dir));
});

// ---------------------------------------------------------------- duplicados

test("duplicados: idênticas, opções reordenadas e quase iguais formam famílias; nada é removido", () => {
  const long = "Considere uma esfera de massa conhecida que desce um plano inclinado sem atrito a partir do repouso até atingir a base do plano";
  const mk = (loc, statement, options, extra = {}) => ({ loc, statement, options, paperKey: "635|2025|1", year: "2025", phase: "1", v: "1", subject: "12-mat", ...extra });
  const items = [
    mk("a", long, ["opção um", "opção dois"]),
    mk("b", long, ["opção um", "opção dois"], { paperKey: "635|2024|1", year: "2024" }),
    mk("c", long, ["opção dois", "opção um"], { paperKey: "635|2023|2", year: "2023" }),
    mk("d", long.replace("a partir do repouso", "a partir do repouso absoluto"), ["opção um", "opção dois"], { paperKey: "635|2022|1", year: "2022" }),
    mk("e", "Texto completamente diferente sobre funções reais de variável real e os seus limites no infinito", ["x", "y"]),
    mk("f", "curta", []),
  ];
  const { families } = findDuplicates(items);
  const all = families.flatMap((f) => f.members);
  assert.ok(all.includes("a") && all.includes("b") && all.includes("c") && all.includes("d"));
  assert.ok(!all.includes("e") && !all.includes("f"));
  assert.equal(new Set(families.map((f) => f.id)).size, families.length);
  assert.equal(items.length, 6, "a entrada não é alterada");
});

// ---------------------------------------------------------------- regras

test("regras: frações e raízes completas não são falsos alarmes; as incompletas são", () => {
  assert.equal(incompleteCommand("\\frac{1}{2} + \\dfrac{\\pi}{3} + \\frac12 + \\sqrt[3]{x} + \\frac{a^{2}}{b_{1}}"), -1);
  assert.ok(incompleteCommand("x = \\frac{1}") >= 0);
  assert.ok(incompleteCommand("\\sqrt") >= 0);
  assert.ok(RULE_BY_ID.get("opcoes.escolha_como_escrita"));
});

// ---------------------------------------------------------------- motor: cache, âmbitos, interrupção e retoma

function dataset() {
  const e1 = exam([composite(), q({ id: "q2", number: "2", label: "2", type: "multiple_choice", isChoice: true, statement: "Qual é o valor de x quando a função atinge o máximo no intervalo considerado?",
    options: [{ letter: "A", text: "1" }, { letter: "B", text: "" }, { letter: "C", text: "3" }, { letter: "D", text: "4" }], answer: "C" })]);
  const e2 = exam([q({ id: "q1", number: "1", label: "1", type: "multiple_choice", isChoice: true, statement: "Escolha a opção correta sobre o declive da reta tangente ao gráfico.",
    options: [{ letter: "A", text: "a" }, { letter: "B", text: "b" }], answer: "A" })], { key: "k2", jobId: "job_test_2", year: "2024", slug: "2024-1-fase" });
  return { papers: [paper(e1), paper(e2)], taxonomy: new Map() };
}

test("motor: auditoria completa, cache incremental, âmbitos, interrupção e retoma, sem tocar nos dados", async () => {
  const dir = tmp(), idDir = tmp();
  const data = dataset();
  const before = JSON.stringify(data.papers.map((p) => p.versions[0].questions));
  const s1 = await runAudit({ dir, data, identityDir: idDir, now: "2026-12-21T10:00:00Z" });
  assert.equal(s1.status, "concluida");
  assert.equal(s1.questions, 3);
  assert.equal(s1.byState.RECOVERABLE, 1);
  assert.ok(s1.byRule["opcoes.vazia"]);
  assert.equal(s1.proposals.added, 1);
  assert.equal(s1.cache.rulesReused, 0);
  assert.equal(JSON.stringify(data.papers.map((p) => p.versions[0].questions)), before, "as perguntas não são alteradas");
  const corr = JSON.parse(fs.readFileSync(path.join(dir, "corrections.json"), "utf8"));
  assert.ok(Object.values(corr.corrections).every((c) => c.status === "proposta"), "nada aprovado automaticamente");
  assert.equal(fs.readdirSync(idDir).length, 0, "o livro de identidade não é gravado");

  // segunda execução: tudo da cache
  const s2 = await runAudit({ dir, data, identityDir: idDir, now: "2026-12-21T10:05:00Z" });
  assert.equal(s2.cache.rulesComputed, 0);
  assert.equal(s2.cache.questionsUnchanged, 3);
  assert.equal(s2.occurrences, s1.occurrences);

  // muda uma pergunta: só essa é recalculada; «alteradas» vê só essa
  data.papers[1].versions[0].questions[0].statement += " Justifique.";
  const s3 = await runAudit({ dir, data, identityDir: idDir, now: "2026-12-21T10:10:00Z", scope: { alteradas: true } });
  assert.equal(s3.cache.questionsChanged, 1);
  assert.equal(s3.questions, 1);
  assert.equal(s3.full, false);

  // âmbito por prova e por erros
  assert.equal((await runAudit({ dir, data, identityDir: idDir, now: "2026-12-21T10:15:00Z", scope: { prova: "job_test_1" } })).questions, 2);
  const withErr = await runAudit({ dir, data, identityDir: idDir, now: "2026-12-21T10:20:00Z", scope: { comErros: true } });
  assert.ok(withErr.questions >= 2 && withErr.questions <= 3);

  // interrompida a meio e retomada: a cache da primeira prova fica e a segunda é feita depois
  const dir2 = tmp();
  const part = await runAudit({ dir: dir2, data, identityDir: idDir, now: "2026-12-21T11:00:00Z", stopAfterExams: 1 });
  assert.equal(part.status, "interrompida");
  assert.equal(fs.existsSync(path.join(dir2, "latest.json")), false, "uma execução interrompida não passa a ser a última completa");
  const resumed = await runAudit({ dir: dir2, data, identityDir: idDir, now: "2026-12-21T11:01:00Z" });
  assert.equal(resumed.status, "concluida");
  assert.ok(resumed.cache.questionsUnchanged >= 2);
  assert.ok(fs.existsSync(path.join(dir2, "latest.json")));

  // limpeza explícita das execuções antigas mantém a última completa
  const gone = pruneRuns(1, dir);
  assert.ok(gone.length >= 1);
  assert.ok(fs.existsSync(path.join(dir, "runs", JSON.parse(fs.readFileSync(path.join(dir, "latest.json"), "utf8")).runId)));
});

test("recuperação: lê a chave do critério com parêntese e ponto final («III → c).») e com «I → a)  II → c)»", async () => {
  const { pairRuns } = await import("./recovery.ts");
  for (const t of ["I → b)   II → b)   III → c). Este item…", "I → a)  II → c)  III → b)", "I → A); II → C); III → B)"]) {
    assert.equal(pairRuns(t)[0]?.size, 3, t);
  }
  assert.deepEqual([...pairRuns("A) V; B) II; C) I")[0]], [["A", ["V"]], ["B", ["II"]], ["C", ["I"]]]);
});

test("recuperação: uma correção certa conta mesmo que a pergunta continue fora do treino por outro motivo", () => {
  const qq = { ...composite(), needsContext: true, statement: "Leia o texto seguinte e complete." };
  const rec = provenRecovery({ q: qq, exam: exam([qq]) }, analyzeRecovery(qq, "self"));
  assert.equal(rec.verdict, "recuperavel");
  assert.ok(rec.evidence.some((x) => /continua excluída/.test(x)));
});

test("regras afinadas pela amostra: chave de vários itens, material no próprio enunciado, compostos suspensos", async () => {
  const { RULE_BY_ID } = await import("./rules.ts");
  const run = (id, q) => RULE_BY_ID.get(id).check({ q: { options: [], figures: [], ...q }, exam: {} }, {});
  const esp = { isChoice: true, number: "3.5", label: "ACTIVIDAD A, item 3.5", answer: "C", options: [{ letter: "A", text: "x" }, { letter: "C", text: "y" }],
    criterion: "Cotação partilhada no item 3: Chave: 3.1. (B); 3.2. (B); 3.3. (A); 3.4. (D); 3.5. (C); 3.6. (B)." };
  assert.equal(run("criterios.chave_contraditoria", esp).length, 0);
  assert.equal(run("criterios.chave_contraditoria", { ...esp, answer: "A" }).length, 1);
  assert.equal(run("criterios.chave_contraditoria", { ...esp, criterion: "3. Chave de resposta: (A) 13 pontos" }).length, 1);
  const ctx = (statement) => run("enunciado.contexto_em_falta", { needsContext: true, statement });
  assert.equal(ctx("Imagina uma festa. Escreve um convite para os teus amigos. Não assines o texto.").length, 0);
  assert.equal(ctx("Construa um silogismo válido com os termos seguintes. Termo maior: pessoas com capacidade crítica. Termo médio: cidadãos.").length, 0);
  assert.equal(ctx("Os esquemas seguintes representam quatro circuitos. Qual das montagens?").length, 1);
  assert.equal(ctx("Um formato de imagem comprimido sem perdas é o").length, 0);
  assert.equal(ctx("Observe a Figura 2. Qual é a idade da rocha?").length, 1);
  assert.equal(ctx("Associa cada frase do quadro A à constituição do predicado (quadro B).").length, 1);
  assert.equal(ctx("Dados: o vértice B pertence ao Quadro e fica situado 1 cm à esquerda do Quadro e do plano.").length, 0);
  assert.equal(ctx("Determine a figura e o modo do silogismo seguinte. Não há dador de sangue que seja insensível. Ora, os egoístas são insensíveis.").length, 0);
  assert.equal(run("enunciado.ocr", { statement: "Junger Arzt sucht junge, kinder- und tierliebende Partnerin." }).length, 0);
  assert.equal(run("enunciado.ocr", { statement: "Imaginez que vous êtes écologiste. Écrivez- le maintenant." }).length, 1);
  assert.equal(run("opcoes.texto_repetido", { options: [{ letter: "II A", text: "vinte" }, { letter: "III A", text: "vinte" }] }).length, 0);
  assert.equal(run("opcoes.texto_repetido", { isChoice: true, options: [{ letter: "A", text: "vinte" }, { letter: "B", text: "vinte" }] }).length, 1);
});

test("recuperação: correspondência com distratores do lado dos elementos não vira pares (revelaria a resposta)", async () => {
  const { analyzeRecovery } = await import("./recovery.ts");
  const opts = ["A", "B", "C", "1", "2", "3", "4", "5", "6"].map((letter) => ({ letter, text: `t${letter}` }));
  const q = { statement: "Junte o início de cada frase a uma conjunção e a um fim.", type: "short", options: opts, figures: [], answer: "A) 2, 5; B) 3, 6; C) 1, 4", criterion: "", isChoice: false };
  assert.equal(analyzeRecovery(q, "self").verdict, "recuperavel");
  const q2 = { ...q, options: [...opts, { letter: "7", text: "t7" }, { letter: "8", text: "t8" }] };
  const r2 = analyzeRecovery(q2, "self");
  assert.equal(r2.verdict, "revisao_humana");
  assert.match(r2.reason, /distratores/);
});

// ---------------------------------------------------------------- revisão independente (21-12)

test("correções: forma inválida é recusada e nunca deita abaixo a exportação", async () => {
  const { checkCorrection } = await import("./corrections.ts");
  const qq = composite();
  for (const bad of [{}, { op: "xpto" }, { op: "choice", keep: [0, 1], move: [1], answer: "A" }, { op: "pairs", slots: ["I"], key: {} }, null])
    assert.notEqual(checkCorrection(qq, bad), "", `devia recusar ${JSON.stringify(bad)}`);
  // pares com um valor que não é opção (os espaços podem ser lacunas do texto, como em «a) recorda; b) muda»)
  const opts = [{ letter: "A", text: "a" }, { letter: "B", text: "b" }, { letter: "I", text: "i" }, { letter: "II", text: "ii" }];
  assert.match(checkCorrection(q({ options: opts }), { op: "pairs", slots: ["X", "Y"], key: { X: "I", Y: "III" } }), /valor que não é opção/);
  assert.equal(checkCorrection(q({ options: opts }), { op: "pairs", slots: ["X", "Y"], key: { X: "I", Y: "II" } }), "");
  // uma correção aprovada com forma inválida (escrita à mão no ficheiro) fica de fora com aviso
  const e = exam([composite()]);
  const loc = locOf(e.jobId, e, e.questions[0]);
  const file = { v: 1, corrections: { [loc]: { id: "cor_x", itemId: "ba1", loc, status: "aprovada", baseHash: contentHash(e.questions[0]), payload: { op: "xpto" }, history: [] } } };
  const r = applyApprovedCorrections(e.jobId, e, file);
  assert.equal(r.applied, 0);
  assert.match(r.warnings[0], /não aplicada/);
});

test("correções: editar uma obsoleta passa a usar o conteúdo atual e volta a poder ser aprovada", () => {
  const qq = composite();
  const e = exam([qq]);
  const file = { v: 1, corrections: {} };
  mergeProposals(file, [proposalFor(qq, e)]);
  const loc = locOf(e.jobId, e, qq);
  const c = file.corrections[loc];
  c.status = "obsoleta";
  updateCorrection(file, loc, { action: "edit", by: "ana", payload: c.payload, baseHash: "novo" });
  assert.equal(c.status, "proposta");
  assert.equal(c.baseHash, "novo");
});

test("política: com a política ativa, a exportação recebe as duas decisões que a mudam (o catálogo aplica-as)", () => {
  const dir = tmp();
  savePolicy({ ...DEFAULT_POLICY, modo: "ativo" }, "ana", dir);
  fs.writeFileSync(path.join(dir, "decisoes.json"), JSON.stringify({ decisions: { "ba1@1": { d: "sem_correcao_automatica", rev: "r1" }, "ba2@1": { d: "exclusao_temporaria", rev: "r1" } } }));
  assert.deepEqual([...activeExclusions(dir).keys()].sort(), ["ba1@1", "ba2@1"]);
  assert.ok(DEFAULT_POLICY.excluir.includes("opcoes.vazia"));
  assert.equal(readPolicy(tmp()).modo, "simulacao", "desligada por omissão");
});

test("armazenamento: o trinco serializa e é libertado mesmo com erro; apagar antigas exige um número válido", async () => {
  const { withLock } = await import("./store.ts");
  const dir = tmp();
  assert.throws(() => withLock(dir, "x", () => { throw new Error("falhou"); }), /falhou/);
  assert.equal(fs.existsSync(path.join(dir, "x.lock")), false);
  fs.writeFileSync(path.join(dir, "y.lock"), "1");
  assert.throws(() => withLock(dir, "y", () => 1, 200), /outro processo/);
  assert.equal(withLock(dir, "z", () => 7), 7);
  for (const n of [NaN, 0, -1, 1.5]) assert.throws(() => pruneRuns(n, dir), /inteiro/);
});

// ---------------------------------------------------------------- K.1.1 decisões humanas

test("decisões: cópia datada íntegra, exportação versionada, importação com fusão e conflitos, restauro", async () => {
  const d = await import("./decisions.ts");
  const a = tmp(), b = tmp();
  const e = (hist, status = "proposta") => ({ id: "c", loc: "L", status, history: hist });
  const H = (at, by, action) => ({ at, by, action });
  fs.writeFileSync(path.join(a, "corrections.json"), JSON.stringify({ v: 1, corrections: {
    L1: e([H("1", "auditor", "proposta"), H("2", "ana", "aprovada")], "aprovada"),
    L2: e([H("1", "auditor", "proposta"), H("3", "rui", "rejeitada")], "rejeitada"),
    L3: e([H("1", "auditor", "proposta")]),
  } }));
  fs.writeFileSync(path.join(b, "corrections.json"), JSON.stringify({ v: 1, corrections: {
    L1: e([H("1", "auditor", "proposta")]),
    L2: e([H("1", "auditor", "proposta"), H("4", "eva", "aprovada")], "aprovada"),
  } }));
  const bk = d.backupDecisions(b, "teste", new Date("2026-12-21T10:00:00Z"));
  assert.deepEqual(d.verifyBackup(bk.id, b), []);
  assert.throws(() => d.backupDecisions(b, "teste", new Date("2026-12-21T10:00:00Z")), /já existe/, "nunca sobrescreve uma cópia");
  const bundle = d.exportDecisions(a);
  assert.deepEqual(d.validateBundle(bundle), []);
  assert.match(d.validateBundle({ ...bundle, versao: 99 }).join(), /versão/);
  const tampered = JSON.parse(JSON.stringify(bundle)); tampered.ficheiros["corrections.json"].corrections.L1.status = "x";
  assert.match(d.validateBundle(tampered).join(), /integridade/);
  const dry = d.importDecisions(bundle, b);
  assert.equal(dry.aplicado, false);
  assert.deepEqual(dry.porFicheiro["corrections.json"], { novas: 1, atualizadas: 1, iguais: 0, conflitos: ["L2"] });
  assert.equal(JSON.parse(fs.readFileSync(path.join(b, "corrections.json"))).corrections.L1.status, "proposta", "sem aplicar nada muda");
  const r = d.importDecisions(bundle, b, { aplicar: true, now: new Date("2026-12-21T11:00:00Z") });
  assert.ok(r.backup);
  const now = JSON.parse(fs.readFileSync(path.join(b, "corrections.json"))).corrections;
  assert.equal(now.L1.status, "aprovada");
  assert.equal(now.L2.status, "aprovada", "no conflito fica a decisão local");
  assert.ok(now.L3);
  const back = d.restoreBackup(bk.id, b, new Date("2026-12-21T12:00:00Z"));
  assert.deepEqual(back.repostos, ["corrections.json"]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(b, "corrections.json"))).corrections.L3, undefined);
  assert.equal(d.listBackups(b).length, 3, "as cópias acumulam-se, nenhuma é apagada");
  assert.throws(() => d.restoreBackup("../x", b), /inválido/);
});

test("decisões: importação concorrente com o painel não perde nenhuma decisão humana (leitura, fusão e gravação com os trincos)", async () => {
  const { spawn } = await import("node:child_process");
  const { pathToFileURL } = await import("node:url");
  const d = await import("./decisions.ts");
  const a = tmp(), b = tmp();
  const H = (at, by, action) => ({ at, by, action });
  const e = (loc, hist, status) => ({ id: "c_" + loc, loc, status, history: hist });
  fs.writeFileSync(path.join(a, "corrections.json"), JSON.stringify({ v: 1, corrections: {
    X: e("X", [H("1", "auditor", "proposta"), H("5", "ana", "aprovada")], "aprovada"),
    N: e("N", [H("1", "auditor", "proposta")], "proposta"),
  } }));
  fs.writeFileSync(path.join(b, "corrections.json"), JSON.stringify({ v: 1, corrections: {
    X: e("X", [H("1", "auditor", "proposta")], "proposta"),
    Z: e("Z", [H("1", "auditor", "proposta")], "proposta"),
  } }));
  const bundleFile = path.join(a, "bundle.json");
  fs.writeFileSync(bundleFile, JSON.stringify(d.exportDecisions(a)));
  const child = path.join(a, "importar.mjs");
  fs.writeFileSync(child, [
    'import fs from "node:fs";',
    "const d = await import(process.argv[2]);",
    'const bundle = JSON.parse(fs.readFileSync(process.argv[4], "utf8"));',
    // sinal determinístico: a primeira tentativa de tomar um trinco (store.ts usa fs.writeFileSync com «wx»)
    'const orig = fs.writeFileSync; let sinal = false;',
    'fs.writeFileSync = (f, ...r) => { if (!sinal && String(f).endsWith(".lock")) { sinal = true; fs.writeSync(1, "trinco\\n"); } return orig(f, ...r); };',
    'const r = d.importDecisions(bundle, process.argv[3], { aplicar: true, now: new Date("2026-12-21T13:00:00Z") });',
    'process.stdout.write(JSON.stringify(r) + "\\n");',
  ].join("\n"));
  // o «painel» está a meio de gravar: segura o trinco das correções, como withLock faz
  const lock = path.join(b, "corrections.lock");
  fs.writeFileSync(lock, "painel", { flag: "wx" });
  const reg = pathToFileURL(path.resolve("scripts/bom-aluno/register.mjs")).href;
  const p = spawn(process.execPath, ["--import", reg, child, new URL("./decisions.ts", import.meta.url).href, b, bundleFile], { cwd: process.cwd() });
  let outText = "", errText = "";
  p.stderr.on("data", (x) => { errText += x; });
  const ready = new Promise((res, rej) => { p.stdout.on("data", (x) => { outText += x; if (outText.includes("trinco")) res(); }); p.on("exit", () => rej(new Error("o processo saiu antes de começar: " + errText))); });
  const done = new Promise((res) => p.on("exit", res));
  await ready;
  await new Promise((r) => setTimeout(r, 200)); // a importação está a tentar o trinco que o «painel» segura
  assert.equal(p.exitCode, null, "a importação não pode acabar sem o trinco");
  // a decisão humana gravada pelo painel enquanto a importação corre
  fs.writeFileSync(path.join(b, "corrections.json"), JSON.stringify({ v: 1, corrections: {
    X: e("X", [H("1", "auditor", "proposta"), H("6", "rui", "rejeitada")], "rejeitada"),
    Z: e("Z", [H("1", "auditor", "proposta"), H("7", "eva", "aprovada")], "aprovada"),
  } }));
  fs.rmSync(lock);
  assert.equal(await done, 0, errText);
  const report = JSON.parse(outText.split("\n").filter(Boolean).pop());
  const cur = JSON.parse(fs.readFileSync(path.join(b, "corrections.json"))).corrections;
  assert.equal(cur.Z.status, "aprovada", "a aprovação gravada durante a importação não se perde");
  assert.equal(cur.X.status, "rejeitada", "decisões divergentes: fica a local");
  assert.deepEqual(report.porFicheiro["corrections.json"].conflitos, ["X"], "e o conflito é relatado");
  assert.equal(cur.N.status, "proposta", "o que é novo entra");
  const bk = JSON.parse(fs.readFileSync(path.join(b, "backups", report.backup, "corrections.json"))).corrections;
  assert.equal(bk.Z.status, "aprovada", "a cópia de segurança é o estado exatamente antes de importar");
  assert.equal(fs.existsSync(lock), false, "os trincos são libertados");
});

test("K.1.2: reparação «fix» com chave oficial, imagens partidas retiradas e imagens existentes ligadas; o auditor não a retira", async () => {
  const { checkCorrection } = await import("./corrections.ts");
  const opts4 = ["A", "B", "C", "D"].map((l) => ({ letter: l, text: `op ${l}`, image: l === "B" ? "assets/options/b.png" : undefined }));
  const qq = q({ type: "multiple_choice", isChoice: true, options: opts4, answer: "(C)" });
  assert.match(checkCorrection(qq, { op: "fix", answer: "A" }), /fonte/, "exige a fonte oficial");
  assert.match(checkCorrection(qq, { op: "fix", source: "x" }), /sem alterações/);
  assert.match(checkCorrection(qq, { op: "fix", source: "x", answer: "Z" }), /tem de ser uma letra/);
  assert.match(checkCorrection(qq, { op: "fix", source: "x", answer: "E" }), /não é uma das opções/);
  assert.match(checkCorrection(qq, { op: "fix", source: "x", linkOptionImages: { A: "../segredo.png" } }), /inválido/);
  assert.match(checkCorrection(qq, { op: "fix", source: "x", linkOptionImages: { A: "assets/..\\..\\..\\segredo.png" } }), /inválido/, "barras invertidas (Windows) também são recusadas");
  assert.match(checkCorrection(qq, { op: "fix", source: "x", linkOptionImages: { A: "assets/C:/segredo.png" } }), /inválido/);
  const empty = q({ type: "multiple_choice", isChoice: true, options: [{ letter: "A", text: "", image: "assets/a.png" }, { letter: "B", text: "b" }], answer: "A" });
  assert.match(checkCorrection(empty, { op: "fix", source: "x", dropOptionImages: ["A"] }), /sem texto nem imagem/);
  const fixed = applyCorrection(qq, { op: "fix", source: "critérios p. 7", answer: "A", dropOptionImages: ["B"] });
  assert.equal(fixed.answer, "A");
  assert.equal(fixed.options[1].image, undefined);
  assert.equal(qq.options[1].image, "assets/options/b.png", "a pergunta original não muda");
  // proposta k1 sobrevive a uma auditoria completa que não a propõe
  const file = { v: 1, corrections: { L: { id: "k", loc: "L", status: "proposta", origin: "k1", history: [] }, M: { id: "m", loc: "M", status: "proposta", history: [] } } };
  mergeProposals(file, [], "2026-12-21T00:00:00Z", { retireMissing: true });
  assert.equal(file.corrections.L.status, "proposta");
  assert.equal(file.corrections.M.status, "obsoleta");
  // e também não é substituída quando o auditor volta a propor outra coisa para a mesma pergunta
  const qq2 = composite();
  const e2 = exam([qq2]);
  const p2 = proposalFor(qq2, e2);
  const f3 = { v: 1, corrections: { [p2.loc]: { id: "k1x", loc: p2.loc, status: "proposta", origin: "k1", payload: { op: "fix", source: "pdf", answer: "A" }, history: [] } } };
  assert.equal(mergeProposals(f3, [p2]).kept, 1);
  assert.equal(f3.corrections[p2.loc].id, "k1x");
  assert.equal(f3.corrections[p2.loc].payload.op, "fix");
});

test("K.1.5: cotação de critério partilhado por duas provas («3 / 6 pontos») não é diferença de cotação", async () => {
  const { RULE_BY_ID } = await import("./rules.ts");
  const run = (q) => RULE_BY_ID.get("criterios.cotacao").check({ q: { options: [], figures: [], ...q }, exam: {} }, {});
  assert.equal(run({ points: "6", criterionPoints: "3", criterion: "1.1. ... 3 / 6 pontos (C)" }).length, 0);
  assert.equal(run({ points: "7,5", criterionPoints: "15", criterion: "1.1. ... 15 / 7,5 pontos" }).length, 0);
  assert.equal(run({ points: "6", criterionPoints: "3", criterion: "1.1. ... 3 pontos (C)" }).length, 1, "uma só cotação diferente continua a contar");
  assert.equal(run({ points: "16", criterionPoints: "3", criterion: "1.1. ... 3 / 6 pontos" }).length, 1, "16 não é 6");
  assert.equal(run({ points: "6", criterionPoints: "6", criterion: "" }).length, 0);
});

test("K.1.8: painel lê a validação por lote, ignora ficheiros inválidos e exige confirmação escrita para aprovar/reverter em massa", async () => {
  const { readValidation, bulkConfirmText } = await import("./panel.ts");
  const dir = tmp();
  const v = path.join(dir, "k1", "validacao");
  fs.mkdirSync(v, { recursive: true });
  fs.writeFileSync(path.join(v, "lote-01.entrada.json"), JSON.stringify({ itens: [{}, {}, {}] }));
  fs.writeFileSync(path.join(v, "lote-01.resultado.json"), JSON.stringify({ itens: [
    { loc: "a#1", resultado: "VALIDADA_TECNICAMENTE", paginaEnunciado: 3, revisaoIndependente: "confirmada" },
    { loc: "a#2", resultado: "INCORRETA" }, { loc: 5, resultado: "X" }, null] }));
  fs.writeFileSync(path.join(v, "lote-02.entrada.json"), JSON.stringify({ itens: [{}] }));
  fs.writeFileSync(path.join(v, "lote-02.resultado.json"), "{ não é json");
  fs.writeFileSync(path.join(dir, "k1", "criticas-resultado.json"), JSON.stringify({ casos: [{ loc: "c#9", resultado: "CORRIGIDA_EM_PROPOSTA", fonte: "critérios p. 7" }] }));
  const r = readValidation(dir);
  assert.equal(r.byLoc.size, 3);
  assert.equal(r.byLoc.get("a#1").lote, "lote-01");
  assert.equal(r.byLoc.get("c#9").fonteOficial, "critérios p. 7");
  assert.deepEqual(r.lotes, [{ id: "lote-01", itens: 3, feitos: 2 }, { id: "lote-02", itens: 1, feitos: 0 }]);
  assert.equal(bulkConfirmText({ kind: "correction", action: "approve" }, 12), "APROVAR 12");
  assert.equal(bulkConfirmText({ kind: "correction", action: "revert" }, 3), "REVERTER 3");
  assert.equal(bulkConfirmText({ kind: "correction", action: "reject" }, 3), null);
  assert.equal(bulkConfirmText({ kind: "review", status: "adiada" }, 3), null);
  assert.deepEqual(readValidation(tmp()).lotes, [], "sem pasta k1: nada");
  // a validação vale só para a proposta validada: se a proposta atual mudou de id, fica DESATUALIZADA
  fs.writeFileSync(path.join(v, "lote-03.entrada.json"), JSON.stringify({ itens: [{}, {}] }));
  fs.writeFileSync(path.join(v, "lote-03.resultado.json"), JSON.stringify({ itens: [{ id: "cor_velha", loc: "d#1", resultado: "VALIDADA_TECNICAMENTE" }, { id: "cor_igual", loc: "d#2", resultado: "VALIDADA_TECNICAMENTE" }] }));
  fs.writeFileSync(path.join(dir, "corrections.json"), JSON.stringify({ v: 1, corrections: { "d#1": { id: "cor_nova", loc: "d#1", status: "proposta", history: [] }, "d#2": { id: "cor_igual", loc: "d#2", status: "proposta", history: [] }, "c#9": { id: "x", loc: "c#9", status: "proposta", history: [] } } }));
  const r2 = readValidation(dir).byLoc;
  assert.equal(r2.get("d#1").resultado, "DESATUALIZADA");
  assert.equal(r2.get("d#1").resultadoOriginal, "VALIDADA_TECNICAMENTE");
  assert.equal(r2.get("d#2").resultado, "VALIDADA_TECNICAMENTE");
  assert.equal(r2.get("c#9").resultado, "DESATUALIZADA", "reparação crítica substituída por uma proposta que não é k1");
});

test("K.1.4: correspondência com alternativas por elemento numa só lista e chave em letras locais vai para revisão humana", () => {
  const L = (i) => (i < 26 ? String.fromCharCode(65 + i) : "A" + String.fromCharCode(39 + i));
  const opts = [...["1", "2", "3"].map((n) => ({ letter: n, text: `frase ${n}` })), ...Array.from({ length: 9 }, (_, i) => ({ letter: L(i), text: `fim ${i}` }))];
  const qq = q({ type: "matching", options: opts, answer: "1) B; 2) C; 3) A" });
  const r = analyzeRecovery(qq, "self");
  assert.equal(r.verdict, "revisao_humana");
  assert.match(r.reason, /letras locais/);
  // com as letras globais (B, F, G) a chave já não parece local
  const ok = analyzeRecovery(q({ type: "matching", options: opts, answer: "1) B; 2) F; 3) G" }), "self");
  assert.doesNotMatch(ok.reason, /letras locais/);
});

test("correções: ordenação com a primeira frase já colocada pelo enunciado (fixed)", async () => {
  const { checkCorrection } = await import("./corrections.ts");
  const qq = q({ type: "ordering", options: ["A", "B", "C", "D"].map((l) => ({ letter: l, text: `frase ${l}` })) });
  // fixed tem de ser o início da ordem e não pode ocupá-la toda
  assert.match(checkCorrection(qq, { op: "order", order: ["B", "D", "A", "C"], fixed: ["D"] }), /fixed/);
  assert.match(checkCorrection(qq, { op: "order", order: ["B", "D", "A", "C"], fixed: ["B", "D", "A", "C"] }), /fixed/);
  assert.match(checkCorrection(qq, { op: "order", order: ["B", "D", "A", "C"], fixed: [] }), /fixed/);
  assert.equal(checkCorrection(qq, { op: "order", order: ["B", "D", "A", "C"], fixed: ["B"] }), "");
  const out = applyCorrection(qq, { op: "order", order: ["B", "D", "A", "C"], fixed: ["B"] });
  assert.deepEqual(out.quality.order, { fixed: ["B"] });
  assert.deepEqual(interactionOf(out, ""), { kind: "order", key: ["B", "D", "A", "C"], fixed: ["B"] });
  const it = renderItem(out, exam([out]), "/exercicios/", null);
  assert.equal(it.eval, "order");
  assert.deepEqual(it.ui.fixed, ["B"]);
  assert.deepEqual(it.key.answer, ["B", "D", "A", "C"]);
  // sem fixed fica como antes (sem ui.fixed)
  const plain = applyCorrection(qq, { op: "order", order: ["B", "D", "A", "C"] });
  assert.equal(plain.quality, undefined);
  assert.equal(renderItem(plain, exam([plain]), "/exercicios/", null).ui.fixed, undefined);
  // um fixed que já não é o início da chave é ignorado (nunca fixa uma opção errada)
  assert.deepEqual(interactionOf({ ...plain, quality: { order: { fixed: ["D"] } } }, ""), { kind: "order", key: ["B", "D", "A", "C"] });
});
