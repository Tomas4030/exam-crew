/**
 * Repartição estável de provas por lotes de validação (Fase K.2, scripts/question-quality/k1-lotes.mjs).
 *
 * - Uma prova que já pertence a um lote existente fica nesse lote (mesmo que o lote ultrapasse `size`).
 * - As provas novas ordenam-se de forma determinística (prioridade desc., disciplina, ano, id) e vão para o último
 *   lote com espaço (só se contam as provas novas, nunca se mexe nas existentes) ou para lotes novos, numerados a seguir.
 * - Os lotes existentes nunca desaparecem nem mudam de número, mesmo que fiquem sem itens.
 */
export interface JobMeta { size: number; prioridade: number; disciplina: string; ano: string }
export interface BatchPlan { id: string; provas: string[] }

export function assignBatches(jobs: Map<string, JobMeta>, previous: Record<string, string[]>, size: number): BatchPlan[] {
  const ids = Object.keys(previous).sort((a, b) => Number(a.replace(/\D/g, "")) - Number(b.replace(/\D/g, "")) || a.localeCompare(b));
  const plan = new Map<string, BatchPlan>(ids.map((id) => [id, { id, provas: [] }]));
  const placed = new Set<string>();
  const load = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const id of ids) {
    for (const j of previous[id]) {
      if (!jobs.has(j) || placed.has(j)) continue;
      plan.get(id)!.provas.push(j); placed.add(j); load.set(id, load.get(id)! + jobs.get(j)!.size);
    }
  }
  const fresh = [...jobs.keys()].filter((j) => !placed.has(j)).sort((a, b) => {
    const x = jobs.get(a)!, y = jobs.get(b)!;
    return y.prioridade - x.prioridade || x.disciplina.localeCompare(y.disciplina) || x.ano.localeCompare(y.ano) || a.localeCompare(b);
  });
  let n = ids.reduce((m, id) => Math.max(m, Number(id.replace(/\D/g, "")) || 0), 0);
  let cur = ids.length ? ids[ids.length - 1] : "";
  for (const j of fresh) {
    const sz = jobs.get(j)!.size;
    if (!cur || (load.get(cur)! > 0 && load.get(cur)! + sz > size)) {
      cur = `lote-${String(++n).padStart(2, "0")}`; plan.set(cur, { id: cur, provas: [] }); load.set(cur, 0);
    }
    plan.get(cur)!.provas.push(j); load.set(cur, load.get(cur)! + sz);
  }
  return [...plan.values()];
}
