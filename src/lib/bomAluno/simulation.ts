/**
 * Bom Aluno · estrutura oficial da simulação (contrato C10).
 *
 * `ProgramRecord.simulation` guarda a estrutura da prova de um programa anual: grupos, cotações, escolha de k
 * alternativas, melhores N de M, duração e tolerância. A validação é feita aqui (ExamCrew) e repetida no PHP;
 * só uma estrutura válida permite `simulacao_validada`. Nada aqui usa IA nem rede.
 */

export interface SimSlot {
  id: string;
  points: number;
  fmt?: "escolha" | "escrita";
  /** modos de correção aceites para o item (choice, tf, pairs, order, self, numeric) */
  eval?: string[];
  /** o item tem de ter pelo menos um destes temas (⊂ eligibleTopics) */
  topics?: string[];
  grade?: string;
}

export interface SimGroup {
  id: string;
  label: string;
  slots: SimSlot[];
  /** escolha de k alternativas dentro do grupo: só contam as k primeiras respondidas */
  choose?: { answer: number; ifMore: "first" };
}

export interface SimStructure {
  version: 1;
  /** só para ensaios com dados sintéticos; nunca como regra oficial */
  synthetic?: boolean;
  durationMin: number;
  toleranceMin: number;
  totalPoints: number;
  scale: { max: number; decimals: number };
  materials: string[];
  groups: SimGroup[];
  bestOf?: { count: number; from: string[]; note?: string };
}

export interface SimValidation {
  ok: boolean;
  errors: string[];
  /** soma das cotações que contam (quando calculável) */
  counted: number | null;
  /** número total de posições (slots) a preencher */
  slots: number;
}

const FMTS = ["escolha", "escrita"];
const EVALS = ["choice", "tf", "pairs", "order", "self", "numeric"];
const isInt = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n);
const isNum = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** Posições de um grupo que contam para a soma (as k de maior cotação num grupo com escolha). */
export function countedSlots(group: SimGroup): SimSlot[] {
  if (!group.choose) return group.slots;
  const k = group.choose.answer;
  return [...group.slots].sort((a, b) => b.points - a.points).slice(0, k);
}

/** Soma das cotações que contam: grupos com escolha contam as k maiores; o melhor de N conta `count` dos listados. */
export function countedPoints(sim: SimStructure): number {
  const counted = new Map<string, SimSlot>();
  for (const g of sim.groups) for (const s of countedSlots(g)) counted.set(s.id, s);
  let sum = 0;
  const inBest = new Set(sim.bestOf?.from ?? []);
  for (const s of counted.values()) if (!inBest.has(s.id)) sum += s.points;
  if (sim.bestOf) {
    const listed = sim.bestOf.from.map((id) => counted.get(id)).filter((s): s is SimSlot => !!s);
    sum += listed.map((s) => s.points).sort((a, b) => b - a).slice(0, sim.bestOf.count).reduce((a, b) => a + b, 0);
  }
  return round6(sum);
}

/** Validação da estrutura contra os temas elegíveis do programa. Devolve erros legíveis (nunca lança). */
export function validateSimulation(sim: unknown, eligibleTopics: string[]): SimValidation {
  const errors: string[] = [];
  const fail = (): SimValidation => ({ ok: false, errors, counted: null, slots: 0 });
  if (!sim || typeof sim !== "object" || Array.isArray(sim)) {
    errors.push("A estrutura não é um objeto.");
    return fail();
  }
  const s = sim as Partial<SimStructure>;
  if (s.version !== 1) errors.push("version tem de ser 1.");
  if (s.synthetic !== undefined && typeof s.synthetic !== "boolean") errors.push("synthetic tem de ser verdadeiro ou falso.");
  if (!isInt(s.durationMin) || s.durationMin <= 0) errors.push("A duração (durationMin) tem de ser um número inteiro de minutos maior que zero.");
  if (!isInt(s.toleranceMin) || s.toleranceMin < 0) errors.push("A tolerância (toleranceMin) tem de ser um número inteiro de minutos, zero ou mais.");
  if (!isNum(s.totalPoints) || s.totalPoints <= 0) errors.push("A cotação total (totalPoints) tem de ser maior que zero.");
  if (!s.scale || !isNum(s.scale.max) || s.scale.max <= 0) errors.push("A escala (scale.max) tem de ser maior que zero.");
  else if (!isInt(s.scale.decimals) || s.scale.decimals < 0 || s.scale.decimals > 2) errors.push("scale.decimals tem de ser um inteiro entre 0 e 2.");
  if (!Array.isArray(s.materials) || s.materials.some((m) => typeof m !== "string")) errors.push("materials tem de ser uma lista de textos.");
  if (!Array.isArray(s.groups) || s.groups.length === 0) {
    errors.push("A estrutura precisa de pelo menos um grupo.");
    return fail();
  }

  const eligible = new Set(eligibleTopics);
  const ids = new Set<string>();
  const allSlots = new Map<string, SimSlot>();
  const inChoose = new Set<string>();
  const claim = (id: unknown, what: string): boolean => {
    if (typeof id !== "string" || !id.trim()) {
      errors.push(`${what}: falta o id.`);
      return false;
    }
    if (ids.has(id)) {
      errors.push(`${what}: o id «${id}» está repetido.`);
      return false;
    }
    ids.add(id);
    return true;
  };

  for (const [gi, g] of (s.groups as SimGroup[]).entries()) {
    const gw = `Grupo ${gi + 1}${g && typeof g.id === "string" ? ` («${g.id}»)` : ""}`;
    if (!g || typeof g !== "object") {
      errors.push(`${gw}: inválido.`);
      continue;
    }
    claim(g.id, gw);
    if (typeof g.label !== "string" || !g.label.trim()) errors.push(`${gw}: falta a designação (label).`);
    if (!Array.isArray(g.slots) || g.slots.length === 0) {
      errors.push(`${gw}: precisa de pelo menos uma posição.`);
      continue;
    }
    if (g.choose) {
      if (!isInt(g.choose.answer) || g.choose.answer < 1) errors.push(`${gw}: choose.answer tem de ser um inteiro maior que zero.`);
      else if (g.choose.answer > g.slots.length) errors.push(`${gw}: escolhe ${g.choose.answer} de ${g.slots.length} posições.`);
      if (g.choose.ifMore !== "first") errors.push(`${gw}: choose.ifMore tem de ser «first».`);
    }
    for (const [si, sl] of g.slots.entries()) {
      const sw = `${gw}, posição ${si + 1}${sl && typeof sl.id === "string" ? ` («${sl.id}»)` : ""}`;
      if (!sl || typeof sl !== "object") {
        errors.push(`${sw}: inválida.`);
        continue;
      }
      claim(sl.id, sw);
      if (!isNum(sl.points) || sl.points <= 0) errors.push(`${sw}: a cotação tem de ser maior que zero.`);
      if (sl.fmt !== undefined && !FMTS.includes(sl.fmt)) errors.push(`${sw}: fmt tem de ser «escolha» ou «escrita».`);
      if (sl.eval !== undefined && (!Array.isArray(sl.eval) || sl.eval.some((e) => !EVALS.includes(e)))) errors.push(`${sw}: eval só aceita ${EVALS.join(", ")}.`);
      if (sl.topics !== undefined) {
        if (!Array.isArray(sl.topics) || sl.topics.length === 0) errors.push(`${sw}: topics, se existir, não pode ser vazio.`);
        else for (const t of sl.topics) if (!eligible.has(t)) errors.push(`${sw}: o tema «${t}» não pertence aos temas elegíveis do programa.`);
      }
      if (typeof sl.id === "string") {
        allSlots.set(sl.id, sl);
        if (g.choose) inChoose.add(sl.id);
      }
    }
  }

  if (s.bestOf !== undefined) {
    const b = s.bestOf;
    if (!b || typeof b !== "object" || !isInt(b.count) || b.count < 1) errors.push("bestOf.count tem de ser um inteiro maior que zero.");
    else if (!Array.isArray(b.from) || b.from.length < b.count) errors.push("bestOf.from tem de listar pelo menos tantas posições como bestOf.count.");
    else {
      const seen = new Set<string>();
      for (const id of b.from) {
        if (!allSlots.has(id)) errors.push(`bestOf: a posição «${id}» não existe.`);
        else if (inChoose.has(id)) errors.push(`bestOf: a posição «${id}» está num grupo com escolha (combinação ambígua).`);
        if (seen.has(id)) errors.push(`bestOf: a posição «${id}» está repetida.`);
        seen.add(id);
      }
    }
  }

  const slots = allSlots.size;
  if (errors.length) return { ok: false, errors, counted: null, slots };
  const counted = countedPoints(s as SimStructure);
  if (Math.abs(counted - (s.totalPoints as number)) > 1e-6) {
    errors.push(`A soma das cotações que contam é ${counted}, mas totalPoints é ${s.totalPoints}.`);
    return { ok: false, errors, counted, slots };
  }
  return { ok: true, errors, counted, slots };
}

/** Resumo para o editor: grupos, cotações, total, duração e tolerância. */
export function summarizeSimulation(sim: SimStructure): string[] {
  const lines = [
    `${sim.groups.length} grupo(s), ${sim.groups.reduce((n, g) => n + g.slots.length, 0)} posição(ões); cotação total ${sim.totalPoints}; escala 0–${sim.scale.max} (${sim.scale.decimals} casa(s)).`,
    `Duração ${sim.durationMin} min + tolerância ${sim.toleranceMin} min.`,
  ];
  for (const g of sim.groups) {
    const pts = g.slots.map((s) => s.points).join(" + ");
    lines.push(`${g.label}: ${g.slots.length} posição(ões) (${pts})${g.choose ? `, escolher ${g.choose.answer}` : ""}.`);
  }
  if (sim.bestOf) lines.push(`Melhores ${sim.bestOf.count} de ${sim.bestOf.from.length}${sim.bestOf.note ? ` (${sim.bestOf.note})` : ""}.`);
  if (sim.synthetic) lines.push("ENSAIO: estrutura sintética, não é uma regra oficial.");
  return lines;
}

/** JSON com chaves ordenadas, para hashes estáveis. */
export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

/** Item mínimo para preencher a estrutura (o que o catálogo sabe de cada item). */
export interface FillItem {
  id: string;
  fmt: string;
  eval: string;
  topics: string[];
  grade: string;
  /** curricular years (10, 11, 12…) of the item's topics, from the taxonomy: what a slot's `grade` matches */
  grades?: string[];
}

export const slotAccepts = (s: SimSlot, it: FillItem): boolean =>
  (!s.fmt || s.fmt === it.fmt) && (!s.eval || s.eval.includes(it.eval)) && (!s.grade || (it.grades || []).includes(String(s.grade))) && (!s.topics || it.topics.some((t) => s.topics!.includes(t)));

/**
 * Preenche a estrutura com itens de famílias distintas (um item por posição, nenhum repetido): emparelhamento
 * máximo (caminhos aumentantes). `possible` é o número de posições que se conseguem preencher.
 */
export function fillSimulation(sim: SimStructure, items: FillItem[]): { ok: boolean; possible: number; problems: string[] } {
  const slots = sim.groups.flatMap((g) => g.slots.map((s) => ({ g, s })));
  const cand = slots.map(({ s }) => {
    const out: number[] = [];
    items.forEach((it, i) => { if (slotAccepts(s, it)) out.push(i); });
    return out;
  });
  const owner = new Map<number, number>();
  const tryFill = (si: number, seen: Set<number>): boolean => {
    for (const ii of cand[si]) {
      if (seen.has(ii)) continue;
      seen.add(ii);
      const cur = owner.get(ii);
      if (cur === undefined || tryFill(cur, seen)) {
        owner.set(ii, si);
        return true;
      }
    }
    return false;
  };
  const filled = new Set<number>();
  // posições com menos candidatos primeiro: o emparelhamento é o mesmo, a diagnose é mais clara
  const order = slots.map((_, i) => i).sort((a, b) => cand[a].length - cand[b].length);
  for (const si of order) if (tryFill(si, new Set())) filled.add(si);
  const matched = new Set(owner.values());
  const problems = slots
    .map((x, i) => ({ x, i }))
    .filter(({ i }) => !matched.has(i))
    .map(({ x, i }) => `${x.g.label}, posição «${x.s.id}»: sem itens suficientes (${cand[i].length} candidato(s) compatível(eis), nenhum livre).`);
  return { ok: problems.length === 0, possible: matched.size, problems };
}
