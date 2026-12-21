import { normText, sha1 } from "./core";

/**
 * Deteção de duplicados (Fase K3). Sem comparações quadráticas: hashes de conteúdo normalizado para as cópias exatas e
 * para as opções reordenadas, e MinHash com LSH (bandas) para as quase iguais; só os pares que caem no mesmo balde são
 * comparados a sério (Jaccard dos shingles). Nada é apagado: o resultado são famílias de perguntas equivalentes.
 */

export interface DupInput {
  loc: string;
  statement: string;
  options: string[];
  /** prova (código|ano|fase) e versão, para dizer se é a outra versão da mesma prova, outra fase ou outro ano */
  paperKey: string;
  year: string;
  phase: string;
  v: string;
  subject: string;
}

export type DupRelation = "identica" | "opcoes_reordenadas" | "quase_igual";
export interface DupFamily {
  id: string;
  relation: DupRelation;
  /** «versoes_da_mesma_prova», «entre_fases», «entre_anos», «entre_disciplinas» (a mais distante dentro da família) */
  scope: string;
  members: string[];
  similarity: number;
}

const MIN_WORDS = 10;
const NUM_HASH = 64;
const BANDS = 16;
const ROWS = NUM_HASH / BANDS;
const THRESHOLD = 0.8;

function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

const SEEDS = Array.from({ length: NUM_HASH }, (_, i) => [Math.imul(i + 1, 0x9e3779b1) >>> 0 | 1, Math.imul(i + 7, 0x85ebca6b) >>> 0]);

function shingles(words: string[]): Set<number> {
  const out = new Set<number>();
  for (let i = 0; i + 3 <= words.length; i++) out.add(fnv(words.slice(i, i + 3).join(" ")));
  return out;
}

function minhash(sh: Set<number>): Uint32Array {
  const sig = new Uint32Array(NUM_HASH).fill(0xffffffff);
  for (const x of sh) {
    for (let k = 0; k < NUM_HASH; k++) {
      const v = (Math.imul(SEEDS[k][0], x) + SEEDS[k][1]) >>> 0;
      if (v < sig[k]) sig[k] = v;
    }
  }
  return sig;
}

function jaccard(a: Set<number>, b: Set<number>): number {
  let inter = 0;
  const [small, big] = a.size < b.size ? [a, b] : [b, a];
  for (const x of small) if (big.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

class UF {
  p = new Map<string, string>();
  find(x: string): string { let r = x; while (this.p.has(r) && this.p.get(r) !== r) r = this.p.get(r)!; this.p.set(x, r); return r; }
  union(a: string, b: string) { const ra = this.find(a), rb = this.find(b); if (ra !== rb) this.p.set(rb < ra ? ra : rb, rb < ra ? rb : ra); }
}

function scopeOf(items: DupInput[]): string {
  const subjects = new Set(items.map((i) => i.subject));
  if (subjects.size > 1) return "entre_disciplinas";
  const years = new Set(items.map((i) => i.year));
  if (years.size > 1) return "entre_anos";
  const papers = new Set(items.map((i) => `${i.paperKey}`));
  if (papers.size > 1) return "entre_fases";
  return "versoes_da_mesma_prova";
}

export function findDuplicates(items: DupInput[]): { families: DupFamily[]; compared: number; candidates: number } {
  const byLoc = new Map(items.map((i) => [i.loc, i]));
  const exact = new Map<string, string[]>();
  const reorder = new Map<string, string[]>();
  const sets = new Map<string, Set<number>>();
  const buckets = new Map<string, string[]>();
  for (const it of items) {
    const stmt = normText(it.statement);
    const opts = it.options.map(normText).filter(Boolean);
    const words = `${stmt} ${opts.join(" ")}`.split(" ").filter(Boolean);
    if (words.length < MIN_WORDS) continue;
    const ex = sha1(`${stmt}|${opts.join("|")}`, 16);
    (exact.get(ex) || exact.set(ex, []).get(ex)!).push(it.loc);
    if (opts.length >= 2) {
      const ro = sha1(`${stmt}|${[...opts].sort().join("|")}`, 16);
      (reorder.get(ro) || reorder.set(ro, []).get(ro)!).push(it.loc);
    }
    const sh = shingles(words);
    if (sh.size < 4) continue;
    sets.set(it.loc, sh);
    const sig = minhash(sh);
    for (let b = 0; b < BANDS; b++) {
      const key = `${b}:${Array.from(sig.subarray(b * ROWS, (b + 1) * ROWS)).join(",")}`;
      (buckets.get(key) || buckets.set(key, []).get(key)!).push(it.loc);
    }
  }
  const ufExact = new UF(), ufReorder = new UF(), ufNear = new UF();
  for (const g of exact.values()) for (let i = 1; i < g.length; i++) ufExact.union(g[0], g[i]);
  for (const g of reorder.values()) for (let i = 1; i < g.length; i++) ufReorder.union(g[0], g[i]);
  const sim = new Map<string, number>();
  let compared = 0, candidates = 0;
  const seenPair = new Set<string>();
  for (const g of buckets.values()) {
    if (g.length < 2 || g.length > 200) continue; // um balde enorme é texto genérico («Complete o texto…»): não serve
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
      const a = g[i], b = g[j];
      const k = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (seenPair.has(k)) continue;
      seenPair.add(k);
      candidates++;
      if (ufExact.find(a) === ufExact.find(b)) continue;
      compared++;
      const s = jaccard(sets.get(a)!, sets.get(b)!);
      if (s >= THRESHOLD) { ufNear.union(a, b); sim.set(k, s); }
    }
  }
  // famílias: a relação mais forte que liga cada grupo
  const groups = new Map<string, Set<string>>();
  const all = new UF();
  const add = (uf: UF) => { for (const loc of uf.p.keys()) all.union(loc, uf.find(loc)); };
  add(ufExact); add(ufReorder); add(ufNear);
  for (const loc of all.p.keys()) {
    const r = all.find(loc);
    (groups.get(r) || groups.set(r, new Set()).get(r)!).add(loc);
  }
  const families: DupFamily[] = [];
  for (const members of groups.values()) {
    if (members.size < 2) continue;
    const list = [...members].sort();
    const ex = new Set(list.map((l) => ufExact.find(l))).size === 1;
    const ro = !ex && new Set(list.map((l) => ufReorder.find(l))).size === 1;
    const sims = [...sim].filter(([k]) => { const [a, b] = k.split("|"); return members.has(a) && members.has(b); }).map(([, s]) => s);
    families.push({
      id: `fam_${sha1(list[0], 10)}`,
      relation: ex ? "identica" : ro ? "opcoes_reordenadas" : "quase_igual",
      scope: scopeOf(list.map((l) => byLoc.get(l)!)),
      members: list,
      similarity: ex || ro ? 1 : sims.length ? Math.round(Math.min(...sims) * 100) / 100 : THRESHOLD,
    });
  }
  return { families, compared, candidates };
}
