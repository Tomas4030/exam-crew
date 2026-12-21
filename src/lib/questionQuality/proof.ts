import { renderItem } from "../bomAluno/catalog";
import type { QRecord } from "./core";
import { applyCorrection, type RecoveryResult } from "./recovery";

/**
 * Uma recuperação só conta como tal se, aplicada numa cópia, o treino passar a corrigir a pergunta automaticamente
 * (mesmo que continue excluída por outro motivo, o que fica registado na evidência);
 * caso contrário desce para revisão humana, com o motivo.
 */
export function provenRecovery(r: Pick<QRecord, "q" | "exam">, rec: RecoveryResult): RecoveryResult {
  if (rec.verdict !== "recuperavel" || !rec.correction) return rec;
  try {
    const out = renderItem(applyCorrection(r.q, rec.correction), r.exam, "/exercicios/", null);
    if (out.eval === "self") return { ...rec, verdict: "revisao_humana", reason: `${rec.reason} Aplicada numa cópia, continua sem correção automática (${out.eval}).`, correction: undefined };
    // a correção está certa mesmo que a pergunta continue fora do treino por outro motivo (contexto, figura…)
    const ev = [...rec.evidence, `no treino, depois da correção: ${out.eval}`];
    if (out.excl.length) ev.push(`continua excluída do treino por: ${out.excl.join(", ")}`);
    return { ...rec, evidence: ev };
  } catch (err) {
    return { ...rec, verdict: "revisao_humana", reason: `${rec.reason} A correção não se aplica: ${err instanceof Error ? err.message : String(err)}`, correction: undefined };
  }
}

