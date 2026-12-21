import type { Option, Question } from "../siteExport/model";
import { isRoman, plain } from "./core";

/**
 * Recuperação determinística (Fase K2). Para uma pergunta que o treino mostra como resposta escrita mas cujas opções
 * têm rótulos (correspondências, escolha por espaço, listas numeradas, colunas misturadas), tenta reconstruir a forma
 * certa só com o que já está na extração: a resposta extraída, o texto do critério oficial e as opções.
 *
 * Nunca inventa opções, chaves nem texto: uma proposta usa apenas opções existentes e uma chave que aparece na
 * resposta ou no critério. Quando as duas fontes existem e discordam, ou falta uma peça, o resultado pede revisão
 * humana ou nova extração em vez de adivinhar.
 */

export type RecoveryVerdict =
  | "correta" // a forma atual está certa (ex.: já corrige sozinha)
  | "falso_positivo" // parecia escolha mas é mesmo resposta escrita (critério de resposta escrita)
  | "recuperavel" // há uma proposta determinística com evidência suficiente
  | "revisao_humana" // há indícios, mas conflito ou ambiguidade: alguém tem de decidir
  | "nova_extracao" // falta conteúdo que só o PDF tem (opções ou colunas perdidas)
  | "informacao_insuficiente"; // não há chave nem critério que permitam decidir

export const VERDICT_LABEL: Record<RecoveryVerdict, string> = {
  correta: "Correta no estado atual",
  falso_positivo: "Falso positivo",
  recuperavel: "Recuperável deterministicamente",
  revisao_humana: "Necessita de revisão humana",
  nova_extracao: "Necessita de nova extração",
  informacao_insuficiente: "Informação insuficiente",
};

/** Correção estruturada: o que muda na pergunta quando a proposta é aprovada. Refere opções pelo índice. */
export type CorrectionPayload =
  /** escolha por espaço: uma escolha por espaço (I, II…), com as opções que já tinham o rótulo composto */
  | { op: "parts"; parts: { n: string; idx: number[]; answer: string }[] }
  /** correspondência: cada espaço (slot) recebe um valor (letra de uma opção existente) */
  | { op: "pairs"; slots: string[]; key: Record<string, string> }
  /**
   * ordenação: as opções pela ordem certa; `fixed` são as primeiras da ordem que o enunciado já dá colocadas
   * (ex.: «A primeira frase já se encontra numerada») e que o aluno não escolhe.
   */
  | { op: "order"; order: string[]; fixed?: string[] }
  /** escolha múltipla: ficam as opções `keep`; `move` passa para o enunciado (colunas); chave `answer` */
  | { op: "choice"; keep: number[]; move: number[]; answer: string }
  /**
   * reparação confirmada nas fontes oficiais (fase K.1), sem criar conteúdo: `answer` é a chave do critério oficial
   * (tem de ser uma das opções); `dropOptionImages` retira imagens partidas de opções que têm o texto completo;
   * `linkOptionImages` liga a uma opção uma imagem que já existe na pasta da prova. `source` diz onde se confirmou.
   */
  | { op: "fix"; source: string; answer?: string; dropOptionImages?: string[]; linkOptionImages?: Record<string, string> }
  /** K.2: corrige a cotação da pergunta e/ou a do critério (números ≥ 0), confirmada nos critérios oficiais (`source`). */
  | { op: "points"; source: string; points?: number; criterionPoints?: number }
  /** K.2: associa o critério oficial (`clear: true`, sem `text`: retira um critério errado e a chave que veio dele, e a pergunta volta a «sem critério») (texto tal como está no PDF), a cotação do critério e, se houver, a chave (letras de opções existentes numa pergunta de escolha). */
  | { op: "criterion"; source: string; text?: string; points?: number; answer?: string; clear?: boolean }
  /**
   * K.2: repõe conteúdo em falta transcrito do PDF oficial. `statement` substitui o enunciado, `appendStatement` acrescenta-lhe
   * texto, `options` altera (ou acrescenta, se a letra não existe) opções, `figures` acrescenta figuras. Imagens: caminhos
   * «assets/…» dentro de data/output/<job>/ (ficheiros que existem).
   */
  | { op: "content"; source: string; statement?: string; appendStatement?: string; options?: { letter: string; text?: string; image?: string }[]; figures?: { src: string; caption?: string }[] }
  /** K.2: liga a cada opção (letra) uma imagem da pasta da prova (`link`) ou retira a imagem de uma opção com texto (`drop`). */
  | { op: "images"; source: string; link?: Record<string, string>; drop?: string[] }
  /** K.2: várias operações pela ordem dada; cada uma aplica-se ao resultado da anterior. Não há `multi` dentro de `multi`. */
  | { op: "multi"; steps: CorrectionPayload[] };

export interface RecoveryResult {
  verdict: RecoveryVerdict;
  /** forma detetada: correspondencia, escolha_por_espaco, colunas_misturadas, ordenacao, completar, escolha_romana… */
  form: string;
  reason: string;
  evidence: string[];
  correction?: CorrectionPayload;
  /** de onde veio a chave usada: resposta extraída, critério ou ambos (concordantes) */
  keySource?: "resposta" | "criterio" | "ambos";
}

// ---------------------------------------------------------------- leitura de pares «A – II; B – IV»

type Atom = { t: "L"; v: string } | { t: "S" } | { t: "P" } | { t: "B" } | { t: "W" };
type RawAtom = Atom | { t: "." };

const ATOM_RE = /\(\s*([IVX]{1,4}|[A-Za-z]|\d{1,2})\s*\)|(?<![A-Za-zÀ-ú0-9])([IVX]{1,4}|[A-Za-z]|\d{1,2})(?![A-Za-zÀ-ú0-9])|(→|->|=>|[–—‑-]|:|=)|(\))|([;,/])|([A-Za-zÀ-ú]{2,}|\d{3,})|(\.)/g;

function atomsOf(text: string): Atom[] {
  const raw: RawAtom[] = [];
  for (const m of text.matchAll(ATOM_RE)) {
    if (m[1] || m[2]) raw.push({ t: "L", v: (m[1] || m[2]).toUpperCase() });
    else if (m[3]) raw.push({ t: "S" });
    else if (m[4]) raw.push({ t: "P" });
    else if (m[5]) raw.push({ t: "B" });
    else if (m[6]) raw.push({ t: "W" });
    else if (m[7]) raw.push({ t: "." });
  }
  // «I. C; II. B»: um ponto entre dois rótulos separa o par; no resto é fim de frase.
  const out: Atom[] = [];
  for (let i = 0; i < raw.length; i++) {
    const a = raw[i];
    if (a.t === ".") {
      const prev = raw[i - 1], next = raw[i + 1];
      out.push(prev?.t === "L" && next?.t === "L" ? { t: "S" } : { t: "W" });
      continue;
    }
    // «b); d)»: o parêntese seguido de separador é só um separador.
    if (a.t === "P" && raw[i + 1]?.t === "B") continue;
    // «III → b)» no fim do texto, ou «I → a)  II → c)»: o parêntese fecha o valor de um par e não abre outro.
    const isS = (x?: RawAtom) => x?.t === "S" || x?.t === "P";
    if (a.t === "P" && raw[i - 1]?.t === "L" && isS(raw[i - 2]) && raw[i - 3]?.t === "L" && (i + 1 >= raw.length || raw[i + 1]?.t === "." || (raw[i + 1]?.t === "L" && raw[i + 2]?.t === "S"))) continue;
    out.push(a);
  }
  return out;
}

const isSep = (a?: Atom) => a?.t === "S" || a?.t === "P";

/** Um rótulo que começa um par: rótulo, separador, rótulo que não é ele próprio o início de outro par. */
function pairStart(at: Atom[], i: number): boolean {
  return at[i]?.t === "L" && isSep(at[i + 1]) && at[i + 2]?.t === "L" && !isSep(at[i + 3]);
}

export type PairMap = Map<string, string[]>;

/**
 * Sequências de pares encontradas no texto («A – V; B – II», «I → a) II → c)», «I – b); d); g) II – a)»).
 * Devolve cada sequência contínua (uma palavra pelo meio termina a sequência).
 */
export function pairRuns(text: string): PairMap[] {
  const at = atomsOf(text);
  const runs: PairMap[] = [];
  let cur: PairMap | null = null;
  let i = 0;
  while (i < at.length) {
    if (!pairStart(at, i)) {
      if (cur) { runs.push(cur); cur = null; }
      i++;
      continue;
    }
    const slot = (at[i] as { v: string }).v;
    const values: string[] = [];
    let k = i + 2;
    for (;;) {
      values.push((at[k] as { v: string }).v);
      const n1 = at[k + 1], n2 = at[k + 2];
      // «I, II e III»: o «e» entre numerais romanos liga valores.
      if (n1?.t === "L" && /^E$/.test(n1.v) && n2?.t === "L" && isRoman(n2.v) && isRoman(values[values.length - 1])) { k += 2; continue; }
      if ((n1?.t === "B" || n1?.t === "P") && n2?.t === "L" && !pairStart(at, k + 2)) { k += 2; continue; }
      break;
    }
    if (!cur) cur = new Map();
    if (cur.has(slot)) { runs.push(cur); cur = new Map(); }
    cur.set(slot, values);
    i = k + 1;
    // entre pares só pode haver um separador
    if (at[i]?.t === "B" || at[i]?.t === "P") i++;
    if (!pairStart(at, i)) { runs.push(cur); cur = null; }
  }
  if (cur) runs.push(cur);
  return runs.filter((r) => r.size >= 2);
}

/** A parte do critério onde costuma estar a chave (antes dos níveis de desempenho, notas e cotações). */
export function keyRegion(criterion: string): string {
  const t = plain(criterion);
  const chave = t.search(/chave\s*:/i);
  const from = chave >= 0 ? t.slice(chave) : t;
  const stop = from.search(/\b(n[ií]ve(?:l|is)\b|nota\b|este item|a classifica[cç][aã]o|cota[cç][aã]o|pontua[cç][aã]o|apresenta corretamente|associa|faz,? corre|descontad)/i);
  return stop > 0 ? from.slice(0, stop) : from;
}

/** Os primeiros pares completos de um texto (a primeira sequência com pelo menos dois pares). */
export function firstPairs(text: string): PairMap | null {
  return pairRuns(text)[0] || null;
}

function mapsEqual(a: Record<string, string>, b: Record<string, string>): boolean {
  const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k]);
}

/** Pares de valor único; «I – B, D, G; II – A» passa a «B → I, D → I, G → I, A → II» quando cada letra aparece uma vez. */
export function singleValued(p: PairMap): { key: Record<string, string>; inverted: boolean } | null {
  if ([...p.values()].every((v) => v.length === 1)) return { key: Object.fromEntries([...p].map(([s, v]) => [s, v[0]])), inverted: false };
  const inv: Record<string, string> = {};
  for (const [s, vals] of p) for (const v of vals) {
    if (inv[v]) return null;
    inv[v] = s;
  }
  return { key: inv, inverted: true };
}

// ---------------------------------------------------------------- formas

const WRITTEN = /composi[cç][aã]o|t[oó]picos de resposta|plano pr[eé]vio|pretende verificar|deve apresentar|s[aã]o contemplados|justifica|explicita|refere\b/i;
const COMPOSITE = /^([IVX]{1,4}|\d{1,2})(?:\s*[-–.]\s*|\s+)([A-Za-z])$/;
const COMBO = /^\(?[IVX]{1,4}\)?\s*[-–—:]\s*\(?[a-h1-9]\)?\s*[;,]/i;
const SINGLE_KEY = /^\s*\(?([A-H])\)?\s*\.?\s*$/;

/** Letra única de chave no critério: «12. (C) 10», «Item 6. – (C)», «— 18. (C)». */
export function criterionSingleLetter(criterion: string): string {
  const t = plain(criterion).slice(0, 200);
  const all = [...t.matchAll(/\(\s*([A-H])\s*\)/g)].map((m) => m[1]);
  return new Set(all).size === 1 ? all[0] : "";
}

const letters = (q: Question) => q.options.map((o) => o.letter);

/**
 * Analisa uma pergunta mostrada como resposta escrita. `evalNow` é a forma atual no treino (renderItem).
 */
export function analyzeRecovery(q: Question, evalNow: string): RecoveryResult {
  const ev: string[] = [];
  const opts = q.options;
  const labels = letters(q);
  if (evalNow !== "self") {
    return { verdict: "correta", form: evalNow, reason: "A pergunta já é corrigida automaticamente no treino.", evidence: [] };
  }
  const crit = plain(q.criterion);
  const answer = plain(q.answer);
  const region = keyRegion(q.criterion);

  // 1. escolha por espaço: rótulos compostos «I-A», «II-C»
  const comp = labels.map((l) => l.match(COMPOSITE));
  if (opts.length >= 4 && comp.filter(Boolean).length >= Math.ceil(opts.length * 0.75)) {
    if (comp.some((m) => !m)) {
      return { verdict: "revisao_humana", form: "escolha_por_espaco", reason: "Há opções com rótulo composto misturadas com opções de rótulo simples.", evidence: [`rótulos: ${labels.join(" ")}`] };
    }
    const groups = new Map<string, number[]>();
    comp.forEach((m, i) => { const n = m![1].toUpperCase(); (groups.get(n) || groups.set(n, []).get(n)!).push(i); });
    if ([...groups.values()].some((g) => g.length < 2)) {
      return { verdict: "nova_extracao", form: "escolha_por_espaco", reason: "Um dos espaços ficou com menos de duas alternativas: faltam opções na extração.", evidence: [`rótulos: ${labels.join(" ")}`] };
    }
    const letterOf = (i: number) => comp[i]![2].toUpperCase();
    const keyFrom = (text: string) => {
      const run = firstPairs(text);
      if (!run) return null;
      const sv = singleValued(run);
      return sv && !sv.inverted ? sv.key : null;
    };
    const fromAnswer = answer ? keyFrom(answer) : null;
    const fromCrit = keyFrom(region);
    if (fromAnswer) ev.push(`resposta extraída: ${answer}`);
    if (fromCrit) ev.push(`critério: ${region.slice(0, 120)}`);
    if (fromAnswer && fromCrit && !mapsEqual(fromAnswer, fromCrit)) {
      return { verdict: "revisao_humana", form: "escolha_por_espaco", reason: "A chave da resposta extraída e a do critério não coincidem.", evidence: ev };
    }
    const key = fromAnswer || fromCrit;
    if (!key) {
      return { verdict: crit ? "revisao_humana" : "informacao_insuficiente", form: "escolha_por_espaco", reason: "Não foi encontrada a chave (I → a), II → c)…) na resposta nem no critério.", evidence: [`rótulos: ${labels.join(" ")}`] };
    }
    const parts = [...groups].map(([n, idx]) => ({ n, idx, answer: key[n] || "" }));
    const bad = parts.filter((p) => !p.answer || !p.idx.some((i) => letterOf(i) === p.answer));
    if (bad.length || Object.keys(key).some((k) => !groups.has(k))) {
      return { verdict: "revisao_humana", form: "escolha_por_espaco", reason: "A chave não corresponde às alternativas de todos os espaços.", evidence: [...ev, `espaços: ${[...groups.keys()].join(", ")}`, `chave: ${JSON.stringify(key)}`] };
    }
    return {
      verdict: "recuperavel", form: "escolha_por_espaco", keySource: fromAnswer && fromCrit ? "ambos" : fromAnswer ? "resposta" : "criterio",
      reason: `Escolha por espaço com ${parts.length} espaços; a chave encaixa em todos.`, evidence: ev,
      correction: { op: "parts", parts: parts.map((p) => ({ n: p.n, idx: p.idx, answer: p.answer })) },
    };
  }

  // 2. escolha múltipla cujas alternativas («I – e; II – a; III – c») ficaram juntas com as colunas
  const comboIdx = opts.map((o, i) => (COMBO.test(o.text.trim()) ? i : -1)).filter((i) => i >= 0);
  if (comboIdx.length >= 3) {
    const keyA = answer.match(SINGLE_KEY)?.[1]?.toUpperCase() || "";
    const keyC = criterionSingleLetter(q.criterion);
    if (keyA) ev.push(`resposta extraída: ${answer}`);
    if (keyC) ev.push(`critério: (${keyC})`);
    if (keyA && keyC && keyA !== keyC) return { verdict: "revisao_humana", form: "colunas_misturadas", reason: "A letra da resposta extraída e a do critério não coincidem.", evidence: ev };
    const key = keyA || keyC;
    const comboLetters = comboIdx.map((i) => opts[i].letter);
    if (new Set(comboLetters).size !== comboLetters.length) return { verdict: "revisao_humana", form: "colunas_misturadas", reason: "As alternativas combinadas têm letras repetidas.", evidence: [`rótulos: ${labels.join(" ")}`] };
    if (!key || !comboLetters.includes(key)) return { verdict: key ? "revisao_humana" : "informacao_insuficiente", form: "colunas_misturadas", reason: key ? `A chave (${key}) não é uma das alternativas combinadas.` : "Não há chave de uma letra.", evidence: ev };
    // as colunas (I, II… e a, b…) têm de estar todas presentes para o enunciado ficar completo
    const move = opts.map((_, i) => i).filter((i) => !comboIdx.includes(i));
    const refs = new Set<string>(), romans = new Set<string>();
    for (const i of comboIdx) for (const m of opts[i].text.matchAll(/\(?([IVX]{1,4})\)?\s*[-–—:]\s*\(?([a-h1-9])\)?/gi)) { romans.add(m[1].toUpperCase()); refs.add(m[2].toUpperCase()); }
    const moved = new Set(move.map((i) => opts[i].letter.replace(/^COLUNA\s+[AB]\s*[-–]\s*/i, "")));
    const missing = [...romans, ...refs].filter((x) => !moved.has(x));
    if (missing.length) {
      return { verdict: "nova_extracao", form: "colunas_misturadas", reason: `Faltam elementos das colunas na extração (${missing.join(", ")}): só o PDF os tem.`, evidence: [...ev, `rótulos: ${labels.join(" ")}`] };
    }
    return {
      verdict: "recuperavel", form: "colunas_misturadas", keySource: keyA && keyC ? "ambos" : keyA ? "resposta" : "criterio",
      reason: `Escolha múltipla (${comboLetters.join(", ")}) cujas colunas ficaram misturadas com as alternativas: as colunas passam para o enunciado.`,
      evidence: ev, correction: { op: "choice", keep: comboIdx, move, answer: key },
    };
  }

  // 3. resposta escrita legítima: critério com tópicos, composição, níveis de justificação, sem pares
  const answerPairs = answer ? firstPairs(answer) : null;
  const critPairs = firstPairs(region);
  if (!answerPairs && !critPairs && WRITTEN.test(crit) && !/chave\s*:/i.test(crit)) {
    return { verdict: "falso_positivo", form: "resposta_escrita", reason: "O critério é de resposta escrita (tópicos, composição ou justificação): a forma atual está certa.", evidence: [crit.slice(0, 160)] };
  }

  // 4. numerar frases pela ordem: «Numera as frases de 1 a 5…», chave «4; 5; 1; 2; 3»
  const lettered = opts.filter((o) => o.letter);
  if (/\bnumer[ae]/i.test(q.statement) && lettered.length >= 3) {
    const seqText = (answer || region).replace(/chave\s*:/i, "");
    const seq = (seqText.match(/\d{1,2}/g) || []).map(Number);
    const n = lettered.length;
    if (seq.length === n && new Set(seq).size === n && seq.every((x) => x >= 1 && x <= n)) {
      const order = seq.map((pos, i) => ({ pos, l: lettered[i].letter })).sort((a, b) => a.pos - b.pos).map((x) => x.l);
      return {
        verdict: "recuperavel", form: "ordenacao", keySource: answer ? "resposta" : "criterio",
        reason: "Frases a numerar pela ordem: a chave dá o número de cada frase, o que equivale a uma ordenação.",
        evidence: [`chave: ${seq.join(", ")}`, `ordem: ${order.join(", ")}`], correction: { op: "order", order },
      };
    }
  }

  // 5. completar com palavras de um quadro: «Chave: a) recorda; b) muda»
  const wordKey = [...region.matchAll(/\b([a-h])\)\s*([^\s;,.]+)/g)];
  if (wordKey.length >= 2 && labels.every((l) => l.length > 1 || /^[A-Z]$/.test(l))) {
    const byWord = new Map(opts.map((o) => [o.letter.toUpperCase(), o.letter]));
    const key: Record<string, string> = {};
    const miss: string[] = [];
    for (const m of wordKey) {
      const w = m[2].normalize("NFC").toUpperCase();
      if (byWord.has(w)) key[m[1].toUpperCase()] = byWord.get(w)!;
      else miss.push(m[2]);
    }
    if (!miss.length && Object.keys(key).length === wordKey.length) {
      const fromAnswer = answer.split(/[\s,;]+/).filter(Boolean).map((x) => x.toUpperCase());
      const agrees = !fromAnswer.length || fromAnswer.join(",") === Object.values(key).join(",");
      if (!agrees) return { verdict: "revisao_humana", form: "completar", reason: "As palavras da resposta extraída e as do critério não coincidem.", evidence: [`resposta: ${answer}`, `critério: ${region.slice(0, 120)}`] };
      return {
        verdict: "recuperavel", form: "completar", keySource: fromAnswer.length ? "ambos" : "criterio",
        reason: `Completar ${Object.keys(key).length} espaços com palavras do quadro; todas as palavras da chave são opções.`,
        evidence: [`critério: ${region.slice(0, 120)}`], correction: { op: "pairs", slots: Object.keys(key), key },
      };
    }
  }

  // 6. correspondência: pares na resposta e/ou no critério
  if (answerPairs || critPairs) {
    if (answerPairs) ev.push(`resposta extraída: ${answer.slice(0, 120)}`);
    if (critPairs) ev.push(`critério: ${region.slice(0, 120)}`);
    const a = answerPairs ? singleValued(answerPairs) : null;
    const c = critPairs ? singleValued(critPairs) : null;
    if (answerPairs && critPairs && a && c && !mapsEqual(a.key, c.key)) {
      return { verdict: "revisao_humana", form: "correspondencia", reason: "Os pares da resposta extraída e os do critério não coincidem.", evidence: ev };
    }
    const sv = a || c;
    if (!sv) return { verdict: "revisao_humana", form: "correspondencia", reason: "Uma letra está associada a mais do que um elemento: não há leitura única da chave.", evidence: ev };
    const key = sv.key;
    const slots = Object.keys(key);
    const vals = [...new Set(Object.values(key))];
    const have = new Set(labels.map((l) => l.toUpperCase()));
    const kindOf = (x: string) => (isRoman(x) ? "romano" : /^\d+$/.test(x) ? "numero" : "letra");
    const valKinds = new Set(vals.map(kindOf)), slotKinds = new Set(slots.map(kindOf));
    // «I», «V» e «X» são letras e numerais: quando os espaços são letras, os valores romanos ficam como romanos
    const mixedVals = valKinds.size > 1 && !(valKinds.has("romano") && valKinds.has("letra") && vals.every((v) => isRoman(v)));
    if (mixedVals) return { verdict: "revisao_humana", form: "correspondencia", reason: "Os valores misturam tipos diferentes (números, letras e numerais romanos).", evidence: ev };
    const missingVals = vals.filter((v) => !have.has(v));
    if (missingVals.length) {
      return {
        verdict: opts.length < slots.length + vals.length ? "nova_extracao" : "revisao_humana", form: "correspondencia",
        reason: `Os valores ${missingVals.join(", ")} da chave não estão entre as opções extraídas.`, evidence: [...ev, `rótulos: ${labels.join(" ")}`],
      };
    }
    const missingSlots = slots.filter((s) => !have.has(s));
    if (missingSlots.length) {
      return {
        verdict: "revisao_humana", form: "correspondencia",
        reason: `Os elementos ${missingSlots.join(", ")} a associar não ficaram como opções (podem estar no enunciado ou numa figura).`,
        evidence: [...ev, `rótulos: ${labels.join(" ")}`],
      };
    }
    if (slots.some((s) => vals.includes(s)) || [...slotKinds].some((k) => valKinds.has(k))) {
      return { verdict: "revisao_humana", form: "correspondencia", reason: "Os espaços e os valores usam o mesmo tipo de rótulo (ex.: «A) A; B) B»): a chave extraída não distingue os dois lados.", evidence: ev };
    }
    // «A) 5, 7; B) 3, 10» com 1, 4, 8, 9 de fora: perguntar só pelos elementos usados revelaria quais são os distratores
    const unusedSlots = labels.map((l) => l.toUpperCase()).filter((l) => slotKinds.has(kindOf(l)) && !valKinds.has(kindOf(l)) && !slots.includes(l));
    if (unusedSlots.length) {
      return {
        verdict: "revisao_humana", form: "correspondencia",
        reason: `Os elementos ${unusedSlots.join(", ")} ficam de fora da chave: como correspondência só com os usados, a pergunta revelaria os distratores.`,
        evidence: [...ev, `rótulos: ${labels.join(" ")}`],
      };
    }
    // K.1.4: «1. a) b) c) 2. a) b) c)…» extraídos como uma só lista A…AD (k valores por elemento) e uma chave com as
    // letras locais (só A…k): as letras não apontam para as opções que o aluno vê. Confirmado em 2 propostas (Alemão).
    const valLabels = labels.map((l) => l.toUpperCase()).filter((l) => /^[A-Z]{1,2}$/.test(l) && !slots.includes(l));
    const perSlot = valLabels.length / slots.length;
    if (Number.isInteger(perSlot) && perSlot >= 2 && valLabels.length > vals.length && vals.every((v) => v.length === 1 && v.charCodeAt(0) - 64 <= perSlot)) {
      return {
        verdict: "revisao_humana", form: "correspondencia",
        reason: `As ${valLabels.length} opções parecem ser ${perSlot} alternativas por elemento e a chave só usa as primeiras ${perSlot} letras: a chave estará em letras locais de cada elemento.`,
        evidence: [...ev, `rótulos: ${labels.join(" ")}`],
      };
    }
    const emptySlots = slots.filter((s) => { const o = opts.find((x) => x.letter.toUpperCase() === s); return o && !o.text.trim() && !o.image; });
    if (emptySlots.length === slots.length && !q.figures.length) {
      return { verdict: "nova_extracao", form: "correspondencia", reason: "Os elementos a associar ficaram sem texto nem imagem.", evidence: [...ev, `vazios: ${emptySlots.join(", ")}`] };
    }
    return {
      verdict: "recuperavel", form: "correspondencia", keySource: answerPairs && critPairs ? "ambos" : answerPairs ? "resposta" : "criterio",
      reason: `Correspondência de ${slots.length} elementos com ${vals.length} valores distintos; a chave usa só opções existentes${sv.inverted ? " (lida a partir de grupos «I – b, d»)" : ""}.`,
      evidence: ev, correction: { op: "pairs", slots, key },
    };
  }

  // 7. escolha simples: alternativas com rótulo (A–Z ou I, II…) e chave de um só rótulo, mas tipo de resposta escrita
  const one = answer.match(/^\(?([IVX]{1,4}|[A-Z])\)?\.?$/)?.[1]?.toUpperCase();
  if (one && labels.includes(one) && opts.length >= 3 && new Set(labels).size === labels.length) {
    return {
      verdict: "recuperavel", form: "escolha_simples", keySource: "resposta",
      reason: `Escolha simples com opções numeradas e chave ${one}.`, evidence: [`resposta extraída: ${answer}`],
      correction: { op: "choice", keep: opts.map((_, i) => i), move: [], answer: one },
    };
  }

  if (!answer && !crit) return { verdict: "informacao_insuficiente", form: "desconhecida", reason: "Sem resposta extraída nem critério.", evidence: [] };
  if (WRITTEN.test(crit)) return { verdict: "falso_positivo", form: "resposta_escrita", reason: "O critério descreve uma resposta escrita.", evidence: [crit.slice(0, 160)] };
  return { verdict: "revisao_humana", form: "desconhecida", reason: "Não foi encontrada uma chave utilizável na resposta nem no critério.", evidence: [answer ? `resposta: ${answer.slice(0, 100)}` : "", crit ? `critério: ${crit.slice(0, 120)}` : ""].filter(Boolean) };
}

// ---------------------------------------------------------------- aplicar uma correção aprovada

/** Erro quando a correção já não encaixa na pergunta (mudou desde a proposta). */
export class CorrectionMismatch extends Error {}

/**
 * Aplica uma correção a uma cópia da pergunta. Valida tudo contra as opções atuais: se algo não encaixa, lança
 * CorrectionMismatch e a pergunta fica como estava.
 */
/** Valida a forma de uma correção (vinda do motor ou editada à mão no painel) antes de a aplicar. */
export function assertCorrectionShape(c: unknown): asserts c is CorrectionPayload {
  shapeOf(c, false);
}

/** Caminho de imagem relativo à pasta da prova: «assets/…», sem «\», «:», «..», segmentos vazios nem «/» inicial. */
export function isSafeAssetPath(v: unknown): v is string {
  return typeof v === "string" && v.length <= 300 && /^assets\/[^\\:]+$/.test(v) && !v.split("/").some((x) => x === "" || x === "." || x === "..");
}

/** Todos os caminhos de imagem que uma correção refere (recursivo em `multi`), para os verificar contra a pasta da prova. */
export function imagePathsOf(c: CorrectionPayload): string[] {
  switch (c.op) {
    case "fix": return Object.values(c.linkOptionImages || {});
    case "images": return Object.values(c.link || {});
    case "content": return [...(c.options || []).flatMap((o) => (o.image ? [o.image] : [])), ...(c.figures || []).map((f) => f.src)];
    case "multi": return c.steps.flatMap(imagePathsOf);
    default: return [];
  }
}

function shapeOf(c: unknown, inMulti: boolean): void {
  const bad = (m: string): never => { throw new CorrectionMismatch(`correção inválida: ${m}`); };
  const isText = (x: unknown, max: number) => typeof x === "string" && x.trim().length > 0 && x.length <= max;
  const isSrc = (x: unknown) => isText(x, 1000);
  const isPts = (x: unknown) => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 1000;
  const isLetter = (x: unknown) => typeof x === "string" && /^[A-Za-z0-9][A-Za-z0-9 .\-]{0,7}$/.test(x);
  const isStr = (x: unknown) => typeof x === "string" && x.length > 0 && x.length <= 300;
  const strList = (x: unknown) => Array.isArray(x) && x.length <= 200 && x.every(isStr);
  const intList = (x: unknown) => Array.isArray(x) && x.length <= 200 && x.every((i) => Number.isInteger(i) && i >= 0);
  if (!c || typeof c !== "object" || Array.isArray(c)) bad("não é um objeto");
  const o = c as Record<string, unknown>;
  switch (o.op) {
    case "parts":
      if (!Array.isArray(o.parts) || !o.parts.length) bad("parts em falta");
      for (const p of o.parts as Record<string, unknown>[]) if (!p || !isStr(p.n) || !intList(p.idx) || !(p.idx as number[]).length || !isStr(p.answer)) bad("espaço mal formado");
      break;
    case "pairs": {
      if (!strList(o.slots) || !o.key || typeof o.key !== "object" || Array.isArray(o.key)) bad("slots ou key em falta");
      const slots = o.slots as string[], key = o.key as Record<string, unknown>;
      if (new Set(slots).size !== slots.length) bad("espaços repetidos");
      if (Object.keys(key).length !== slots.length || slots.some((s) => !isStr(key[s]))) bad("key não corresponde aos espaços");
      break;
    }
    case "order":
      if (!strList(o.order) || !(o.order as string[]).length) bad("order em falta");
      if (o.fixed !== undefined) {
        const fx = o.fixed as string[], ord = o.order as string[];
        if (!strList(fx) || !fx.length || fx.length >= ord.length || fx.some((l, i) => ord[i] !== l)) bad("fixed tem de ser o início da ordem, sem a ocupar toda");
      }
      break;
    case "fix": {
      if (!isStr(o.source)) bad("falta a fonte oficial (source)");
      const any = o.answer !== undefined || o.dropOptionImages !== undefined || o.linkOptionImages !== undefined;
      if (!any) bad("reparação sem alterações");
      if (o.answer !== undefined && (!isStr(o.answer) || !/^[A-J]$/.test(String(o.answer)))) bad("answer tem de ser uma letra");
      if (o.dropOptionImages !== undefined && !strList(o.dropOptionImages)) bad("dropOptionImages inválido");
      if (o.linkOptionImages !== undefined) {
        const m = o.linkOptionImages as Record<string, unknown>;
        if (!m || typeof m !== "object" || Array.isArray(m) || !Object.values(m).every((v) => isSafeAssetPath(v))) bad("linkOptionImages inválido");
      }
      break;
    }
    case "points":
      if (!isSrc(o.source)) bad("falta a fonte oficial (source)");
      if (o.points === undefined && o.criterionPoints === undefined) bad("points sem points nem criterionPoints");
      if ((o.points !== undefined && !isPts(o.points)) || (o.criterionPoints !== undefined && !isPts(o.criterionPoints))) bad("cotação tem de ser um número entre 0 e 1000");
      break;
    case "criterion":
      if (!isSrc(o.source)) bad("falta a fonte oficial (source)");
      if (o.clear !== undefined) {
        if (o.clear !== true) bad("clear tem de ser true");
        if (o.text !== undefined || o.points !== undefined || o.answer !== undefined) bad("clear não pode coexistir com text, points nem answer");
        break;
      }
      if (!isText(o.text, 20000)) bad("critério sem texto");
      if (o.points !== undefined && !isPts(o.points)) bad("cotação tem de ser um número entre 0 e 1000");
      if (o.answer !== undefined && !isStr(o.answer)) bad("answer inválido");
      break;
    case "content": {
      if (!isSrc(o.source)) bad("falta a fonte oficial (source)");
      if (o.statement === undefined && o.appendStatement === undefined && o.options === undefined && o.figures === undefined) bad("content sem conteúdo");
      if (o.statement !== undefined && !isText(o.statement, 20000)) bad("statement inválido");
      if (o.appendStatement !== undefined && !isText(o.appendStatement, 20000)) bad("appendStatement inválido");
      if (o.options !== undefined) {
        const os = o.options as Record<string, unknown>[];
        if (!Array.isArray(os) || !os.length || os.length > 30) bad("options inválido");
        const seen = new Set<string>();
        for (const x of os) {
          if (!x || typeof x !== "object" || !isLetter(x.letter)) bad("opção sem letra válida");
          const L = String(x.letter).toUpperCase();
          if (seen.has(L)) bad(`opção ${L} repetida`);
          seen.add(L);
          if (x.text === undefined && x.image === undefined) bad(`a opção ${L} não traz texto nem imagem`);
          if (x.text !== undefined && !isText(x.text, 5000)) bad(`texto da opção ${L} inválido`);
          if (x.image !== undefined && !isSafeAssetPath(x.image)) bad(`caminho de imagem inválido na opção ${L}`);
        }
      }
      if (o.figures !== undefined) {
        const fs = o.figures as Record<string, unknown>[];
        if (!Array.isArray(fs) || !fs.length || fs.length > 30) bad("figures inválido");
        for (const x of fs) {
          if (!x || typeof x !== "object" || !isSafeAssetPath(x.src)) bad("caminho de imagem inválido numa figura");
          if (x.caption !== undefined && !isText(x.caption, 500)) bad("legenda inválida");
        }
      }
      break;
    }
    case "images": {
      if (!isSrc(o.source)) bad("falta a fonte oficial (source)");
      if (o.link === undefined && o.drop === undefined) bad("images sem link nem drop");
      if (o.link !== undefined) {
        const m = o.link as Record<string, unknown>;
        if (!m || typeof m !== "object" || Array.isArray(m) || !Object.keys(m).length || !Object.keys(m).every(isLetter) || !Object.values(m).every(isSafeAssetPath)) bad("caminho de imagem inválido em link");
      }
      if (o.drop !== undefined && (!Array.isArray(o.drop) || !o.drop.length || !(o.drop as unknown[]).every(isLetter))) bad("drop inválido");
      const lk = Object.keys((o.link as Record<string, string>) || {}).map((l) => l.toUpperCase());
      if ((o.drop as string[] | undefined)?.some((l) => lk.includes(String(l).toUpperCase()))) bad("a mesma opção em link e em drop");
      break;
    }
    case "multi": {
      if (inMulti) bad("multi dentro de multi");
      if (!Array.isArray(o.steps) || !o.steps.length || o.steps.length > 20) bad("steps em falta (1 a 20)");
      for (const st of o.steps as unknown[]) shapeOf(st, true);
      break;
    }
    case "choice":
      if (!intList(o.keep) || !intList(o.move) || !isStr(o.answer)) bad("keep, move ou answer em falta");
      if (new Set(o.keep as number[]).size !== (o.keep as number[]).length || new Set([...(o.keep as number[]), ...(o.move as number[])]).size !== (o.keep as number[]).length + (o.move as number[]).length) bad("índices repetidos entre keep e move");
      break;
    default:
      bad(`operação desconhecida «${String(o.op)}»`);
  }
}

export function applyCorrection(q: Question, c: CorrectionPayload): Question {
  assertCorrectionShape(c);
  const opts = q.options;
  const at = (i: number): Option => {
    if (!Number.isInteger(i) || i < 0 || i >= opts.length) throw new CorrectionMismatch(`opção ${i} não existe`);
    return opts[i];
  };
  switch (c.op) {
    case "parts": {
      const parts = c.parts.map((p) => {
        const options = p.idx.map((i) => {
          const m = at(i).letter.match(COMPOSITE);
          if (!m || m[1].toUpperCase() !== p.n) throw new CorrectionMismatch(`a opção ${i} não pertence ao espaço ${p.n}`);
          return { ...at(i), letter: m[2].toUpperCase() };
        });
        if (!options.some((o) => o.letter === p.answer)) throw new CorrectionMismatch(`a chave ${p.answer} não é alternativa do espaço ${p.n}`);
        return { n: p.n, stem: "", options, answer: p.answer };
      });
      if (parts.length < 2) throw new CorrectionMismatch("menos de dois espaços");
      return { ...q, parts, isChoice: true, multi: false, answer: parts.map((p) => `${p.n} – ${p.answer}`).join("; ") };
    }
    case "pairs": {
      const have = new Set(opts.map((o) => o.letter.toUpperCase()));
      const vals = Object.values(c.key);
      if (c.slots.length < 2 || c.slots.some((s) => !c.key[s])) throw new CorrectionMismatch("espaços sem valor");
      if (vals.some((v) => !have.has(v))) throw new CorrectionMismatch("valor que não é opção");
      return { ...q, isChoice: false, quality: { pairs: { slots: c.slots, key: c.key } }, answer: c.slots.map((s) => `${s} – ${c.key[s]}`).join("; ") };
    }
    case "order": {
      const ls = opts.filter((o) => o.letter).map((o) => o.letter);
      if (c.order.length !== ls.length || new Set(c.order).size !== ls.length || c.order.some((l) => !ls.includes(l))) throw new CorrectionMismatch("ordem não corresponde às opções");
      const fixed = c.fixed?.length ? { order: { fixed: [...c.fixed] } } : {};
      return { ...q, type: "ordering", isChoice: false, answer: c.order.join(", "), ...(c.fixed?.length ? { quality: { ...(q.quality || {}), ...fixed } } : {}) };
    }
    case "choice": {
      const keep = c.keep.map(at), move = c.move.map(at);
      if (!keep.some((o) => o.letter === c.answer)) throw new CorrectionMismatch("a chave não é uma das alternativas");
      if (new Set(keep.map((o) => o.letter)).size !== keep.length) throw new CorrectionMismatch("alternativas com letras repetidas");
      const columns = move.map((o) => `${o.letter}. ${o.text}`.trim()).join("\n");
      // nunca chega aqui com outra operação (assertCorrectionShape), mas fica explícito
      return {
        ...q, options: keep, isChoice: true, multi: false, type: q.type === "matching" ? "multiple_choice" : q.type, answer: c.answer,
        statement: columns ? `${q.statement.trim()}\n\n${columns}` : q.statement,
      };
    }
    case "fix": {
      const letters = new Set(opts.map((o) => o.letter.toUpperCase()));
      if (c.answer && !letters.has(c.answer)) throw new CorrectionMismatch(`a chave ${c.answer} não é uma das opções`);
      for (const l of [...(c.dropOptionImages || []), ...Object.keys(c.linkOptionImages || {})]) if (!letters.has(l.toUpperCase())) throw new CorrectionMismatch(`a opção ${l} não existe`);
      for (const l of c.dropOptionImages || []) {
        const o = opts.find((x) => x.letter.toUpperCase() === l.toUpperCase())!;
        if (!o.text.trim()) throw new CorrectionMismatch(`a opção ${l} ficaria sem texto nem imagem`);
      }
      const drop = new Set((c.dropOptionImages || []).map((l) => l.toUpperCase()));
      const link = Object.fromEntries(Object.entries(c.linkOptionImages || {}).map(([l, p]) => [l.toUpperCase(), p]));
      const options = opts.map((o) => {
        const L = o.letter.toUpperCase();
        if (link[L]) return { ...o, image: link[L] };
        if (drop.has(L)) return { ...o, image: undefined };
        return o;
      });
      return { ...q, options, ...(c.answer ? { answer: c.answer } : {}) };
    }
    case "points":
      return { ...q, ...(c.points !== undefined ? { points: String(c.points) } : {}), ...(c.criterionPoints !== undefined ? { criterionPoints: String(c.criterionPoints) } : {}) };
    case "criterion": {
      if (c.clear) {
        if (q.parts) throw new CorrectionMismatch("a pergunta tem espaços (parts): a chave deles não se retira por aqui");
        if (!q.criterion && !q.criterionPoints && !q.answer) throw new CorrectionMismatch("a pergunta já está sem critério");
        return { ...q, criterion: "", criterionPoints: "", answer: "" };
      }
      let answer = q.answer;
      if (c.answer !== undefined) {
        if (q.parts) throw new CorrectionMismatch("a pergunta tem espaços (parts): a chave não se define por aqui");
        if (q.isChoice) {
          const have = new Set(opts.map((o) => o.letter.toUpperCase()));
          const ks = c.answer.split(/[\s,;]+/).filter(Boolean).map((k) => k.toUpperCase());
          if (!ks.length || ks.some((k) => !have.has(k))) throw new CorrectionMismatch(`a chave ${c.answer} não é feita de letras de opções existentes`);
          if (ks.length > 1 && !q.multi) throw new CorrectionMismatch("várias letras numa pergunta de resposta única");
          answer = ks.join(", ");
        } else answer = c.answer;
      }
      return { ...q, criterion: c.text!.trim(), answer, ...(c.points !== undefined ? { criterionPoints: String(c.points) } : {}) };
    }
    case "content": {
      let options = opts;
      if (c.options) {
        options = opts.map((o) => ({ ...o }));
        for (const u of c.options) {
          const L = u.letter.trim().toUpperCase();
          const i = options.findIndex((o) => o.letter.toUpperCase() === L);
          if (i >= 0) options[i] = { ...options[i], ...(u.text !== undefined ? { text: u.text } : {}), ...(u.image !== undefined ? { image: u.image } : {}) };
          else options.push({ letter: L, text: u.text ?? "", ...(u.image !== undefined ? { image: u.image } : {}) });
        }
      }
      let statement = c.statement !== undefined ? c.statement : q.statement;
      if (c.appendStatement) statement = `${statement.trim()}\n\n${c.appendStatement.trim()}`.trim();
      const known = new Set(q.figures.map((f) => f.src).filter(Boolean));
      const figures = [...q.figures, ...(c.figures || []).filter((f) => !known.has(f.src)).map((f) => ({ src: f.src, caption: f.caption || "" }))];
      const isChoice = q.parts || !c.options ? q.isChoice : q.isChoice || (options.length >= 2 && /multiple_choice|multi_select|true_false/.test(q.type));
      return { ...q, statement, options, figures, isChoice, ...(c.figures?.length ? { needsContext: false } : {}) };
    }
    case "images": {
      const letters = new Set(opts.map((o) => o.letter.toUpperCase()));
      for (const l of [...(c.drop || []), ...Object.keys(c.link || {})]) if (!letters.has(l.toUpperCase())) throw new CorrectionMismatch(`a opção ${l} não existe`);
      for (const l of c.drop || []) {
        const o = opts.find((x) => x.letter.toUpperCase() === l.toUpperCase())!;
        if (!o.text.trim()) throw new CorrectionMismatch(`a opção ${l} ficaria sem texto nem imagem`);
      }
      const drop = new Set((c.drop || []).map((l) => l.toUpperCase()));
      const link = Object.fromEntries(Object.entries(c.link || {}).map(([l, p]) => [l.toUpperCase(), p]));
      return { ...q, options: opts.map((o) => { const L = o.letter.toUpperCase(); return link[L] ? { ...o, image: link[L] } : drop.has(L) ? { ...o, image: undefined } : o; }) };
    }
    case "multi": {
      let cur = q;
      c.steps.forEach((st, i) => {
        try { cur = applyCorrection(cur, st); } catch (err) { throw new CorrectionMismatch(`passo ${i + 1} (${st.op}): ${err instanceof Error ? err.message : String(err)}`); }
      });
      return cur;
    }
    default:
      throw new CorrectionMismatch("operação desconhecida");
  }
}
