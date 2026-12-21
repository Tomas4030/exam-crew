// Auditoria de qualidade das perguntas (Fase K). Só lê as provas; escreve em data/question-quality/.
// Não usa IA, não chama serviços externos, não reprocessa exames e não aprova correções.
//
//   node --import ./scripts/bom-aluno/register.mjs scripts/question-quality/auditar.mjs [opções]
//
//   (sem opções)              auditoria completa (incremental: só volta a analisar o que mudou)
//   --disciplina <slug|código> só uma disciplina (ex.: matematica-a, 635, 12-matematica-a)
//   --prova <job id|chave>    só uma prova
//   --pergunta <id ba…>       só uma pergunta (id estável do Bom Aluno)
//   --alteradas               só as perguntas que mudaram desde a última análise
//   --com-erros               só as perguntas com problemas na última auditoria completa
//   --sem-propostas           não junta propostas de correção a corrections.json
//   --parar-apos <n>          para depois de n provas (para testar a retoma)
//   --json                    escreve o resumo em JSON no fim
//   --apagar-antigas <n>      só apaga execuções antigas em data/question-quality/runs (mantém as n últimas e a mais
//                             recente completa) e termina; não audita
import path from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : undefined; };
const flag = (n) => args.includes(`--${n}`);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
process.chdir(repo);

const { runAudit, pruneRuns } = await import("../../src/lib/questionQuality/engine.ts");
if (flag("apagar-antigas")) {
  const keep = Number(opt("apagar-antigas"));
  if (!Number.isInteger(keep) || keep < 1) { console.error("--apagar-antigas precisa de um número inteiro (1 ou mais): quantas execuções manter."); process.exit(2); }
  const gone = pruneRuns(keep);
  console.log(gone.length ? `Apagadas ${gone.length} execuções: ${gone.join(", ")}` : "Nada a apagar.");
  process.exit(0);
}
const scope = {};
if (opt("disciplina")) scope.disciplina = opt("disciplina");
if (opt("prova")) scope.prova = opt("prova");
if (opt("pergunta")) scope.pergunta = opt("pergunta");
if (flag("alteradas")) scope.alteradas = true;
if (flag("com-erros")) scope.comErros = true;

let last = 0;
const s = await runAudit({
  scope,
  noProposals: flag("sem-propostas"),
  stopAfterExams: opt("parar-apos") !== undefined ? Number(opt("parar-apos")) : undefined,
  onProgress: ({ done, total }) => {
    const now = Date.now();
    if (now - last > 2000 || done === total) { last = now; process.stderr.write(`\r${done}/${total} provas`); }
  },
});
process.stderr.write("\n");
if (flag("json")) { console.log(JSON.stringify(s, null, 1)); process.exit(0); }
const n = (x) => x.toLocaleString("pt-PT");
console.log(`Auditoria ${s.runId} (${s.status}${s.full ? ", completa" : ", parcial"})`);
console.log(`Provas: ${n(s.exams)} (${n(s.examsWithIssues)} com problemas) · perguntas: ${n(s.questions)} · ocorrências: ${n(s.occurrences)}`);
console.log("Estados:", Object.entries(s.byState).map(([k, v]) => `${k} ${n(v)}`).join(", "));
console.log(`Perguntas com erro confirmado: ${n(s.confirmedQuestions)} · só suspeitas: ${n(s.suspectOnlyQuestions)} · falsos positivos já revistos: ${n(s.falsePositivesExcluded)}`);
console.log("Recuperação:", Object.entries(s.recovery).map(([k, v]) => `${k} ${n(v)}`).join(", "));
console.log(`Duplicados: ${n(s.duplicates.families)} famílias, ${n(s.duplicates.questions)} perguntas`, JSON.stringify(s.duplicates.byRelation), JSON.stringify(s.duplicates.byScope));
if (s.proposals) console.log("Propostas de correção:", JSON.stringify(s.proposals), "(nenhuma aprovada)");
console.log(`Política (${s.policy.modo}):`, JSON.stringify(s.policy.porDecisao), `saem do treino ${s.policy.saemDoTreino}, perdem correção automática ${s.policy.perdemCorrecaoAutomatica}`);
console.log(`Cache: regras calculadas ${n(s.cache.rulesComputed)}, reaproveitadas ${n(s.cache.rulesReused)}; perguntas alteradas ${n(s.cache.questionsChanged)}, iguais ${n(s.cache.questionsUnchanged)}`);
console.log(`Tempo: carregar ${(s.perf.loadMs / 1000).toFixed(1)} s, auditar ${(s.perf.auditMs / 1000).toFixed(1)} s, total ${(s.perf.totalMs / 1000).toFixed(1)} s · CPU ${(s.perf.cpuUserMs / 1000).toFixed(1)} s · memória máx. ${s.perf.peakRssMb} MB · disco ${(s.perf.diskBytes / 1048576).toFixed(1)} MB`);
