/**
 * Bom Aluno · caixa de revisão das comunicações públicas.
 *
 * Importa os relatos exportados pelo PHP público, agrupa por (itemId, v, categoria) e deixa o responsável decidir.
 * O texto público é sempre um comentário: guardado e mostrado como texto, nunca interpretado nem copiado para
 * uma instrução. Só `sendToPipeline`, ação explícita sobre um grupo `aprovado`, escreve em `correcoes/`.
 * Nenhuma função aqui altera catálogo, notas ou disponibilidade, nem lança o pipeline.
 *
 * Ficheiros: `<dataDir>/relatos/caixa.json` e `<dataDir>/correcoes/<id>.json`.
 */
import { createHash } from "node:crypto";
import { access } from "node:fs/promises";
import path from "node:path";
import { readIdentity, readJson, withLock, writeJsonAtomic, type Clock, type IdentityFile } from "./program";

export const CATEGORIES = ["enunciado_incompleto", "figura_em_falta", "formatacao", "tema", "chave", "criterios", "outro"] as const;
export type Category = (typeof CATEGORIES)[number];
export const GROUP_STATES = ["por_rever", "em_analise", "arquivado", "rejeitado", "duplicado", "aprovado", "enviado"] as const;
export type GroupState = (typeof GROUP_STATES)[number];

export interface PublicReport {
  id: string;
  itemId: string;
  v: number | string;
  rev: string;
  category: Category;
  comment: string;
  page: string;
  createdAt: string;
}
export interface StoredReport extends PublicReport {
  importedAt: string;
  source: string;
}
export interface GroupHistory {
  at: string;
  by: string;
  from: GroupState | null;
  to: GroupState;
  note?: string;
}
export interface Group {
  id: string;
  key: string;
  itemId: string;
  v: number | string;
  category: Category;
  state: GroupState;
  reportIds: string[];
  duplicateOf?: string;
  approval?: { by: string; at: string; instruction: string; reviewedRev: string | null };
  correctionId?: string;
  history: GroupHistory[];
}
export interface Box {
  v: 1;
  reports: Record<string, StoredReport>;
  groups: Record<string, Group>;
  imports: { at: string; source: string; exportedAt: string | null; added: number; repeated: number; conflicts: number; invalid: number }[];
}

export interface CorrectionRequest {
  id: string;
  itemId: string;
  v: number | string;
  rev: string;
  instruction: string;
  approvedBy: string;
  approvedAt: string;
  reports: string[];
}

const boxFile = (dataDir: string) => path.join(dataDir, "relatos", "caixa.json");
const correctionsDir = (dataDir: string) => path.join(dataDir, "correcoes");
const lockKey = (dataDir: string) => `relatos:${path.resolve(dataDir)}`;
const emptyBox = (): Box => ({ v: 1, reports: {}, groups: {}, imports: [] });
const readBox = (dataDir: string) => readJson<Box>(boxFile(dataDir), emptyBox());
const writeBox = (dataDir: string, box: Box) => writeJsonAtomic(boxFile(dataDir), box);

const sha1 = (s: string) => createHash("sha1").update(s).digest("hex");
export const groupKey = (itemId: string, v: number | string, category: string) => `${itemId}|${v}|${category}`;
const groupId = (key: string) => `g-${sha1(key).slice(0, 12)}`;
const correctionId = (key: string) => `cor-${sha1(key).slice(0, 12)}`;

const ID_RE = /^[A-Za-z0-9_.:-]{1,80}$/;
const MAX_COMMENT = 4000;
const CTRL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const clean = (s: unknown, max: number) => String(s ?? "").replace(CTRL, "").slice(0, max);

/** Normaliza um relato público; devolve null se não cumprir o contrato. O comentário fica como texto. */
export function normalizeReport(raw: unknown): PublicReport | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" || typeof r.id === "number" ? String(r.id) : "";
  const itemId = typeof r.itemId === "string" ? r.itemId : "";
  const category = String(r.category) as Category;
  const v = typeof r.v === "number" || typeof r.v === "string" ? r.v : null;
  if (!ID_RE.test(id) || !ID_RE.test(itemId) || v === null || !/^[0-9A-Za-z_-]{1,10}$/.test(String(v))) return null;
  if (!CATEGORIES.includes(category)) return null;
  return {
    id,
    itemId,
    v,
    rev: clean(r.rev, 40),
    category,
    comment: clean(r.comment, MAX_COMMENT),
    page: clean(r.page, 500),
    createdAt: clean(r.createdAt, 40),
  };
}

export interface ImportResult {
  added: number;
  repeated: number;
  conflicts: number;
  invalid: number;
  groups: number;
}

/**
 * Importação idempotente por `id`: reimportar o mesmo ficheiro não duplica nada. Um id já conhecido com conteúdo
 * diferente conta como conflito e não substitui o que foi importado. Novos relatos entram em `por_rever`, ou
 * juntam-se ao grupo existente sem mudar a decisão já tomada.
 */
export function importReports(dataDir: string, payload: unknown, opts: { source?: string; now?: Clock } = {}): Promise<ImportResult> {
  return withLock(lockKey(dataDir), async () => {
    const p = payload as { v?: unknown; exportedAt?: unknown; source?: unknown; reports?: unknown };
    if (!p || typeof p !== "object" || p.v !== 1 || !Array.isArray(p.reports)) throw new Error("Formato inválido: esperado { v: 1, reports: [...] }.");
    const now = (opts.now ?? (() => new Date()))().toISOString();
    const source = clean(opts.source ?? p.source ?? "importação manual", 200);
    const box = await readBox(dataDir);
    const res: ImportResult = { added: 0, repeated: 0, conflicts: 0, invalid: 0, groups: 0 };
    for (const raw of p.reports) {
      const rep = normalizeReport(raw);
      if (!rep) {
        res.invalid++;
        continue;
      }
      const have = box.reports[rep.id];
      if (have) {
        const same = (["itemId", "v", "rev", "category", "comment", "page", "createdAt"] as const).every((k) => String(have[k]) === String(rep[k]));
        if (same) res.repeated++;
        else res.conflicts++;
        continue;
      }
      box.reports[rep.id] = { ...rep, importedAt: now, source };
      const key = groupKey(rep.itemId, rep.v, rep.category);
      const gid = groupId(key);
      let g = box.groups[gid];
      if (!g) {
        g = { id: gid, key, itemId: rep.itemId, v: rep.v, category: rep.category, state: "por_rever", reportIds: [], history: [{ at: now, by: "importação", from: null, to: "por_rever" }] };
        box.groups[gid] = g;
        res.groups++;
      }
      g.reportIds.push(rep.id);
      res.added++;
    }
    box.imports.push({ at: now, source, exportedAt: typeof p.exportedAt === "string" ? clean(p.exportedAt, 40) : null, added: res.added, repeated: res.repeated, conflicts: res.conflicts, invalid: res.invalid });
    await writeBox(dataDir, box);
    return res;
  });
}

/** Ligação permitida para a página pública: só http(s) ou caminho absoluto do próprio site. */
export function publicLink(url: string | undefined | null, anchor?: string | null): string | null {
  if (!url) return null;
  const base = process.env.BA_PUBLIC_BASE || "https://www.examesnacionais.com.pt";
  let full: string;
  if (url.startsWith("/") && !url.startsWith("//")) full = base.replace(/\/$/, "") + url;
  else if (/^https?:\/\//i.test(url)) full = url;
  else return null;
  const hash = anchor && /^[A-Za-z0-9_-]{1,60}$/.test(anchor) ? `#${anchor}` : "";
  return full.replace(/#.*$/, "") + hash;
}

export interface GroupView extends Group {
  volume: number;
  reports: StoredReport[];
  item: { exists: boolean; retired: boolean; currentRev: string | null; publicUrl: string | null; criterionUrl: string | null; key: string | null } | null;
  revChanged: boolean;
}

function itemInfo(identity: IdentityFile | null, g: Group): GroupView["item"] {
  if (!identity) return null;
  const it = identity.items?.[g.itemId] as (IdentityFile["items"][string] & { criterionUrl?: string }) | undefined;
  if (!it) return { exists: false, retired: false, currentRev: null, publicUrl: null, criterionUrl: null, key: null };
  return {
    exists: true,
    retired: !!it.retired,
    currentRev: it.revs?.[String(g.v)] ?? null,
    publicUrl: publicLink(it.url, it.anchor),
    criterionUrl: publicLink(it.criterionUrl, null),
    key: it.key ?? null,
  };
}

/** A ordem da lista usa o volume; o volume não altera nenhum estado. */
export async function listGroups(dataDir: string): Promise<{ groups: GroupView[]; imports: Box["imports"]; identityAvailable: boolean }> {
  const box = await readBox(dataDir);
  const identity = await readIdentity(dataDir);
  const groups = Object.values(box.groups).map((g): GroupView => {
    const item = itemInfo(identity, g);
    const reviewed = g.approval?.reviewedRev ?? null;
    return {
      ...g,
      volume: g.reportIds.length,
      reports: g.reportIds.map((id) => box.reports[id]).filter(Boolean),
      item,
      revChanged: !!item && item.currentRev !== null && reviewed !== null && item.currentRev !== reviewed,
    };
  });
  groups.sort((a, b) => b.volume - a.volume || a.key.localeCompare(b.key));
  return { groups, imports: box.imports.slice(-10), identityAvailable: !!identity };
}

export interface DecisionInput {
  to: GroupState;
  by: string;
  note?: string;
  /** Instrução própria do responsável (obrigatória para `aprovado`). Nunca copiada dos relatos. */
  instruction?: string;
  duplicateOf?: string;
}

const ALLOWED: Record<GroupState, GroupState[]> = {
  por_rever: ["em_analise"],
  em_analise: ["arquivado", "rejeitado", "duplicado", "aprovado"],
  arquivado: ["em_analise"],
  rejeitado: ["em_analise"],
  duplicado: ["em_analise"],
  aprovado: ["em_analise"],
  enviado: [],
};

/** Decisão do responsável. Regista quem, quando e de→para. `enviado` só se alcança por `sendToPipeline`. */
export function decideGroup(dataDir: string, id: string, input: DecisionInput, now: Clock = () => new Date()): Promise<Group> {
  return withLock(lockKey(dataDir), async () => {
    const box = await readBox(dataDir);
    const g = box.groups[id];
    if (!g) throw new Error("Grupo não encontrado.");
    const by = clean(input.by, 80).trim();
    if (!by) throw new Error("Indica quem decide.");
    if (!GROUP_STATES.includes(input.to)) throw new Error("Estado inválido.");
    if (!ALLOWED[g.state].includes(input.to)) throw new Error(`Transição não permitida: ${g.state} → ${input.to}.`);
    const at = now().toISOString();
    const next: Group = { ...g };
    if (input.to === "duplicado") {
      const ref = clean(input.duplicateOf, 120).trim();
      if (!ref) throw new Error("Indica a referência do duplicado.");
      next.duplicateOf = ref;
    }
    if (input.to === "aprovado") {
      const instruction = clean(input.instruction, 4000).trim();
      if (!instruction) throw new Error("A aprovação exige uma instrução escrita pelo responsável.");
      const identity = await readIdentity(dataDir);
      const cur = identity?.items?.[g.itemId]?.revs?.[String(g.v)] ?? null;
      // Se não há identidade, a versão revista é a que os relatos viram (a mais recente).
      const fromReports = g.reportIds.map((r) => box.reports[r]).filter(Boolean).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1)?.rev || null;
      next.approval = { by, at, instruction, reviewedRev: cur ?? fromReports };
    }
    if (input.to === "em_analise") {
      delete next.approval;
      delete next.duplicateOf;
    }
    next.state = input.to;
    next.history = [...g.history, { at, by, from: g.state, to: input.to, note: input.note ? clean(input.note, 1000) : undefined }];
    box.groups[id] = next;
    await writeBox(dataDir, box);
    return next;
  });
}

export type SendResult =
  | { sent: true; already: boolean; request: CorrectionRequest }
  | { sent: false; reason: "rev_mudou" | "item_retirado" | "sem_identidade"; group: Group };

/**
 * «Enviar para o pipeline»: ação explícita, só a partir de `aprovado`. Confirma que o `rev` atual do item é o que
 * foi revisto; se mudou, devolve o grupo a `em_analise` e não escreve nada. Se igual, escreve UM pedido em
 * `correcoes/<id>.json` e marca `enviado`. Não executa o pipeline.
 */
export function sendToPipeline(dataDir: string, id: string, by: string, now: Clock = () => new Date()): Promise<SendResult> {
  return withLock(lockKey(dataDir), async () => {
    const box = await readBox(dataDir);
    const g = box.groups[id];
    if (!g) throw new Error("Grupo não encontrado.");
    const who = clean(by, 80).trim();
    if (!who) throw new Error("Indica quem envia.");
    if (g.state !== "aprovado" || !g.approval) throw new Error("Só um grupo aprovado pode ser enviado.");
    const at = now().toISOString();
    const identity = await readIdentity(dataDir);
    const back = async (reason: "rev_mudou" | "item_retirado" | "sem_identidade"): Promise<SendResult> => {
      if (reason === "sem_identidade") return { sent: false, reason, group: g };
      const next: Group = { ...g, state: "em_analise", history: [...g.history, { at, by: who, from: "aprovado", to: "em_analise", note: reason === "rev_mudou" ? "Versão do item mudou depois da revisão: nada enviado." : "Item retirado: nada enviado." }] };
      delete next.approval;
      box.groups[id] = next;
      await writeBox(dataDir, box);
      return { sent: false, reason, group: next };
    };
    if (!identity) return back("sem_identidade");
    const it = identity.items?.[g.itemId];
    if (!it || it.retired) return back("item_retirado");
    const current = it.revs?.[String(g.v)] ?? null;
    if (current === null || current !== g.approval.reviewedRev) return back("rev_mudou");

    const cid = correctionId(g.key);
    const file = path.join(correctionsDir(dataDir), `${cid}.json`);
    let exists = true;
    try {
      await access(file);
    } catch {
      exists = false;
    }
    const request: CorrectionRequest = exists
      ? await readJson<CorrectionRequest>(file, null as never)
      : { id: cid, itemId: g.itemId, v: g.v, rev: current, instruction: g.approval.instruction, approvedBy: g.approval.by, approvedAt: g.approval.at, reports: [...g.reportIds] };
    if (!exists) await writeJsonAtomic(file, request);
    box.groups[id] = { ...g, state: "enviado", correctionId: cid, history: [...g.history, { at, by: who, from: "aprovado", to: "enviado", note: cid }] };
    await writeBox(dataDir, box);
    return { sent: true, already: exists, request };
  });
}
