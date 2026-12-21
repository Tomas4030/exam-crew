import path from "path";
import type { Finding, QuestionSummary } from "./core";
import { qualityDir, readJson, withLock, writeJsonAtomic } from "./store";

/**
 * Política de elegibilidade das perguntas no treino com base na qualidade (Fase K6).
 *
 * Por omissão está em modo «simulacao»: calcula o que aconteceria (quantas perguntas sairiam do treino, quantas
 * deixariam de ter correção automática) sem mudar nada. Só no modo «ativo», escolhido à mão em politica.json, é que a
 * exportação do Bom Aluno passa a usar as exclusões; e mesmo aí as páginas públicas, URLs e âncoras não mudam.
 */

export type Decision = "disponivel" | "disponivel_com_registo" | "autoavaliacao" | "sem_correcao_automatica" | "exclusao_temporaria";
export const DECISION_LABEL: Record<Decision, string> = {
  disponivel: "Disponível",
  disponivel_com_registo: "Disponível, com registo do problema",
  autoavaliacao: "Autoavaliação (sem chave automática)",
  sem_correcao_automatica: "Sem correção automática (chave contraditória)",
  exclusao_temporaria: "Exclusão temporária proposta",
};

export interface Policy {
  modo: "simulacao" | "ativo";
  /** regras cujo achado confirmado ou não revisto impede resolver a pergunta: exclusão temporária */
  excluir: string[];
  /** regras que tornam a correção automática pouco fiável */
  semCorrecaoAutomatica: string[];
  /** gravidades que ficam só registadas */
  registar: string[];
  atualizadoEm?: string;
  por?: string;
}

export const DEFAULT_POLICY: Policy = {
  modo: "simulacao",
  excluir: ["enunciado.vazio", "imagens.ficheiro_em_falta", "imagens.corrompida", "criterios.chave_fora_das_opcoes", "opcoes.vazia"],
  semCorrecaoAutomatica: ["criterios.chave_contraditoria", "criterios.demonstracao_automatica"],
  registar: ["LOW", "INFO", "MEDIUM"],
};

export const policyFile = (dir = qualityDir()) => path.join(dir, "politica.json");

export function readPolicy(dir = qualityDir()): Policy {
  const p = readJson<Partial<Policy>>(policyFile(dir), {});
  return { ...DEFAULT_POLICY, ...p, modo: p.modo === "ativo" ? "ativo" : "simulacao" };
}

export function savePolicy(p: Policy, by: string, dir = qualityDir()) {
  if (!String(by || "").trim()) throw new Error("Indica quem muda a política (responsável).");
  // mesmo trinco que a importação e a reposição de decisões
  withLock(dir, "politica", () => writeJsonAtomic(policyFile(dir), { ...p, atualizadoEm: new Date().toISOString(), por: by }));
}

/** Decisão para uma pergunta, dadas as ocorrências que ainda contam (sem falsos positivos). */
export function decide(q: Pick<QuestionSummary, "evalNow">, findings: Pick<Finding, "rule" | "severity">[], p: Policy): Decision {
  if (findings.some((f) => p.excluir.includes(f.rule))) return "exclusao_temporaria";
  if (q.evalNow !== "self" && q.evalNow !== "excluded" && findings.some((f) => p.semCorrecaoAutomatica.includes(f.rule))) return "sem_correcao_automatica";
  if (q.evalNow === "self") return findings.length ? "disponivel_com_registo" : "autoavaliacao";
  return findings.some((f) => p.registar.includes(f.severity) || f.severity === "HIGH") ? "disponivel_com_registo" : "disponivel";
}

export interface PolicyImpact {
  modo: Policy["modo"];
  porDecisao: Record<Decision, number>;
  /** perguntas hoje usáveis no treino que a política tiraria (exclusão temporária) */
  saemDoTreino: number;
  /** perguntas hoje com correção automática que passariam a autoavaliação */
  perdemCorrecaoAutomatica: number;
  /** já excluídas hoje pelo próprio catálogo (contexto, figura, critério em falta…) */
  jaExcluidas: number;
}

export function simulate(rows: { q: QuestionSummary & { usable: boolean }; findings: Finding[] }[], p: Policy): { impact: PolicyImpact; decisions: Map<string, Decision> } {
  const impact: PolicyImpact = {
    modo: p.modo,
    porDecisao: { disponivel: 0, disponivel_com_registo: 0, autoavaliacao: 0, sem_correcao_automatica: 0, exclusao_temporaria: 0 },
    saemDoTreino: 0, perdemCorrecaoAutomatica: 0, jaExcluidas: 0,
  };
  const decisions = new Map<string, Decision>();
  for (const { q, findings } of rows) {
    const d = decide(q, findings, p);
    decisions.set(`${q.itemId}@${q.v}`, d);
    impact.porDecisao[d]++;
    if (!q.usable) impact.jaExcluidas++;
    else if (d === "exclusao_temporaria") impact.saemDoTreino++;
    else if (d === "sem_correcao_automatica") impact.perdemCorrecaoAutomatica++;
  }
  return { impact, decisions };
}

/**
 * Exclusões a usar na exportação do Bom Aluno: só quando a política está «ativo»; em simulação devolve null e a
 * exportação fica exatamente como sem esta funcionalidade.
 */
export function activeExclusions(dir = qualityDir()): Map<string, { d: Decision; rev: string }> | null {
  const p = readPolicy(dir);
  if (p.modo !== "ativo") return null;
  const f = readJson<{ decisions?: Record<string, { d: Decision; rev: string }> }>(path.join(dir, "decisoes.json"), {});
  const out = new Map<string, { d: Decision; rev: string }>();
  // as duas decisões que mudam a exportação; o catálogo aplica-as (withQualityDecision)
  for (const [k, x] of Object.entries(f.decisions || {})) if (x && (x.d === "exclusao_temporaria" || x.d === "sem_correcao_automatica")) out.set(k, x);
  return out;
}
