/**
 * Bom Aluno · programa anual por prova (contrato C5).
 *
 * `<dataDir>/programa/<ano>/<codigo>.json`. A descoberta (programDiscovery.ts) só cria e atualiza o documento
 * fonte; o mapeamento para temas e a aprovação são sempre decisão humana, registada em `history`.
 * `dataDir` = BA_DATA_DIR ou `<cwd>/data/bom-aluno`. Todas as funções aceitam o `dataDir` como argumento
 * para os testes usarem uma pasta temporária.
 */
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { renameWithRetry } from "../storage";
import crypto from "node:crypto";
import { stableStringify, validateSimulation, type SimStructure } from "./simulation";

export const PROGRAM_STATUSES = ["documento_encontrado", "mapeamento_em_revisao", "treino_validado", "simulacao_validada"] as const;
export type ProgramStatus = (typeof PROGRAM_STATUSES)[number];

export interface ProgramSource {
  url: string;
  entity: string;
  fetchedAt: string | null;
  /** URL da página (ou sitemap) onde a ligação ao documento foi encontrada. */
  page: string | null;
  excerpt: string;
  sha256: string | null;
  etag: string | null;
  lastModified: string | null;
}

export interface ProgramRetification {
  url: string;
  sha256: string | null;
  fetchedAt: string | null;
  page: string | null;
  excerpt: string;
  etag: string | null;
  lastModified: string | null;
}

export interface ProgramDiff {
  summary: string;
  fields: Record<string, { from: unknown; to: unknown }>;
  added: string[];
  removed: string[];
}

export interface ProgramHistoryEntry {
  at: string;
  action: string;
  by: string;
  from: ProgramStatus | null;
  to: ProgramStatus;
  diff: ProgramDiff | null;
  note?: string;
}

export interface ProgramRecord {
  code: string;
  year: number;
  subjectId: string | null;
  status: ProgramStatus;
  source: ProgramSource;
  /** Aditivo ao C5: retificações publicadas para o mesmo código e ano. */
  retifications?: ProgramRetification[];
  eligibleTopics: string[];
  excludedTopics: { id: string; reason: string }[];
  structure: { alternatives?: unknown[]; bestOf?: Record<string, unknown>; notes: string };
  /** Estrutura oficial da simulação (C10); `structure` fica só como notas. */
  simulation?: SimStructure | null;
  duration: string | number | null;
  tolerance: string | number | null;
  materials: string[];
  approvedBy: string | null;
  approvedAt: string | null;
  history: ProgramHistoryEntry[];
}

export type Clock = () => Date;
const systemClock: Clock = () => new Date();

export function dataDirFromEnv(): string {
  return process.env.BA_DATA_DIR || path.join(process.cwd(), "data", "bom-aluno");
}

/* ------------------------------------------------------------------ filesystem */

/** Escrita atómica (tmp + rename), como em src/lib/storage.ts. */
export async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2), "utf8");
  try {
    await renameWithRetry(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

export async function writeTextAtomic(file: string, text: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await writeFile(tmp, text, "utf8");
  try {
    await renameWithRetry(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

/** Lê JSON; ficheiro inexistente → `fallback`. Ficheiro corrompido → erro (nunca se lê como «vazio»). */
export async function readJson<T>(file: string, fallback: T): Promise<T> {
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw err;
  }
  return JSON.parse(raw) as T;
}

/** Serializa as escritas por chave dentro do processo (uma fila por ficheiro/pasta). */
const queues = new Map<string, Promise<unknown>>();
export function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  queues.set(key, next.then(() => undefined, () => undefined));
  return next;
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,40}$/;
export function assertSafeId(value: string, what: string): string {
  if (!SAFE_ID.test(value)) throw new Error(`${what} inválido.`);
  return value;
}

export const programDir = (dataDir: string) => path.join(dataDir, "programa");
export function programFile(dataDir: string, year: number | string, code: string): string {
  assertSafeId(String(year), "Ano");
  assertSafeId(code, "Código");
  return path.join(programDir(dataDir), String(year), `${code}.json`);
}
const textFile = (dataDir: string, year: number | string, code: string, sha: string) =>
  path.join(programDir(dataDir), String(year), `${assertSafeId(code, "Código")}.texto-${sha.slice(0, 12)}.txt`);

export async function readProgram(dataDir: string, year: number | string, code: string): Promise<ProgramRecord | null> {
  return readJson<ProgramRecord | null>(programFile(dataDir, year, code), null);
}

/** Todos os registos correntes (não inclui as cópias `*.aprovado-N.json`). */
export async function listPrograms(dataDir: string): Promise<ProgramRecord[]> {
  const out: ProgramRecord[] = [];
  let years: string[] = [];
  try {
    years = await readdir(programDir(dataDir));
  } catch {
    return out;
  }
  for (const y of years) {
    if (!/^\d{4}$/.test(y)) continue;
    for (const f of await readdir(path.join(programDir(dataDir), y))) {
      if (!/^[A-Za-z0-9_-]+\.json$/.test(f)) continue;
      out.push(await readJson<ProgramRecord>(path.join(programDir(dataDir), y, f), null as never));
    }
  }
  return out.sort((a, b) => b.year - a.year || a.code.localeCompare(b.code));
}

async function listApprovedSnapshots(dataDir: string, year: number | string, code: string): Promise<{ n: number; file: string }[]> {
  const dir = path.join(programDir(dataDir), String(year));
  let files: string[] = [];
  try {
    files = await readdir(dir);
  } catch {
    return [];
  }
  const re = new RegExp(`^${code.replace(/[^A-Za-z0-9_-]/g, "")}\\.aprovado-(\\d+)\\.json$`);
  return files
    .map((f) => ({ f, m: re.exec(f) }))
    .filter((x) => x.m)
    .map((x) => ({ n: Number(x.m![1]), file: path.join(dir, x.f) }))
    .sort((a, b) => a.n - b.n);
}

/** Guarda uma cópia imutável da versão aprovada, identificada pelo ano (nunca apaga nem renomeia nada). */
export async function snapshotApproved(dataDir: string, record: ProgramRecord): Promise<string> {
  const existing = await listApprovedSnapshots(dataDir, record.year, record.code);
  const n = (existing.at(-1)?.n ?? 0) + 1;
  const file = path.join(programDir(dataDir), String(record.year), `${record.code}.aprovado-${n}.json`);
  await writeJsonAtomic(file, record);
  return file;
}

export const isValidated = (s: ProgramStatus) => s === "treino_validado" || s === "simulacao_validada";

/** Programa aprovado de um ano: o registo corrente validado, ou o último instantâneo aprovado (`fromSnapshot`). */
export type ApprovedProgram = ProgramRecord & { fromSnapshot: boolean };

/**
 * Programas aprovados para a exportação (`programa.json`, C9): { [codigo]: { [ano]: registo } }. Entram TODOS os anos
 * com versão aprovada. Se o registo corrente voltou a revisão por uma alteração do documento, vale a última versão
 * aprovada guardada (a regra anterior continua em vigor até nova aprovação). Registos sem aprovação nunca entram.
 */
export async function approvedPrograms(dataDir: string): Promise<Record<string, Record<string, ApprovedProgram>>> {
  const out: Record<string, Record<string, ApprovedProgram>> = {};
  for (const rec of await listPrograms(dataDir)) {
    let chosen: ApprovedProgram | null = null;
    if (isValidated(rec.status)) chosen = { ...rec, fromSnapshot: false };
    else {
      const snaps = await listApprovedSnapshots(dataDir, rec.year, rec.code);
      const last = snaps.at(-1);
      if (last) {
        const snap = await readJson<ProgramRecord | null>(last.file, null);
        if (snap && isValidated(snap.status)) chosen = { ...snap, fromSnapshot: true };
      }
    }
    if (chosen) (out[chosen.code] ||= {})[String(chosen.year)] = chosen;
  }
  return out;
}

/** Versão das regras (sha1, 12 caracteres) de temas elegíveis, excluídos e estrutura da simulação. */
export function rulesVersionOf(r: Pick<ProgramRecord, "eligibleTopics" | "excludedTopics"> & { simulation?: SimStructure | null }): string {
  const body = stableStringify({
    e: [...r.eligibleTopics].sort(),
    x: r.excludedTopics.map((t) => t.id).sort(),
    s: r.simulation ?? null,
  });
  return crypto.createHash("sha1").update(body).digest("hex").slice(0, 12);
}

/* ------------------------------------------------------------------ diff */

const lines = (t: string) => t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

export function diffText(oldText: string, newText: string, cap = 200): { added: string[]; removed: string[] } {
  const a = lines(oldText);
  const b = lines(newText);
  const sa = new Set(a);
  const sb = new Set(b);
  return { added: b.filter((l) => !sa.has(l)).slice(0, cap), removed: a.filter((l) => !sb.has(l)).slice(0, cap) };
}

export function sourceFieldDiff(prev: ProgramSource, next: Partial<ProgramSource>): Record<string, { from: unknown; to: unknown }> {
  const fields: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of ["url", "sha256", "etag", "lastModified"] as const) {
    if (next[k] !== undefined && prev[k] !== next[k]) fields[`source.${k}`] = { from: prev[k], to: next[k] };
  }
  return fields;
}

/* ------------------------------------------------------------------ mutations */

const lockKey = (dataDir: string) => `programa:${path.resolve(dataDir)}`;

export interface SourceObservation {
  url: string;
  entity: string;
  page: string | null;
  excerpt: string;
  sha256: string;
  etag: string | null;
  lastModified: string | null;
  fetchedAt: string;
  /** Texto extraído do documento (para o diff); opcional. */
  text?: string;
  isRetification?: boolean;
}

export type ObserveOutcome = "created" | "unchanged" | "validators_only" | "changed" | "first_fetch" | "retification_added" | "retification_known";

/**
 * Regista o que a descoberta viu para (ano, código). Cria o registo, ou compara com o que está guardado:
 * - conteúdo (sha256) diferente → devolve o registo a `mapeamento_em_revisao`, guarda o diff e, se estava
 *   validado, uma cópia imutável da versão aprovada (identificada pelo ano). Nunca apaga a versão anterior.
 * - só ETag/Last-Modified diferentes com o mesmo conteúdo → regista a nota e atualiza os validadores, sem reverter.
 */
export function observeSource(
  dataDir: string,
  year: number,
  code: string,
  obs: SourceObservation,
  opts: { subjectId?: string | null; now?: Clock; by?: string } = {},
): Promise<{ outcome: ObserveOutcome; record: ProgramRecord }> {
  return withLock(lockKey(dataDir), async () => {
    const now = (opts.now ?? systemClock)().toISOString();
    const by = opts.by ?? "descoberta";
    const file = programFile(dataDir, year, code);
    const prev = await readJson<ProgramRecord | null>(file, null);
    if (obs.text !== undefined) await writeTextAtomic(textFile(dataDir, year, code, obs.sha256), obs.text);

    const asSource = (): ProgramSource => ({
      url: obs.url,
      entity: obs.entity,
      fetchedAt: obs.fetchedAt,
      page: obs.page,
      excerpt: obs.excerpt,
      sha256: obs.sha256,
      etag: obs.etag,
      lastModified: obs.lastModified,
    });

    if (!prev) {
      const rec: ProgramRecord = {
        code,
        year,
        subjectId: opts.subjectId ?? null,
        status: "documento_encontrado",
        source: asSource(),
        eligibleTopics: [],
        excludedTopics: [],
        structure: { notes: "" },
        duration: null,
        tolerance: null,
        materials: [],
        approvedBy: null,
        approvedAt: null,
        history: [{ at: now, action: "documento_encontrado", by, from: null, to: "documento_encontrado", diff: null, note: obs.url }],
      };
      if (obs.isRetification) {
        rec.retifications = [{ url: obs.url, sha256: obs.sha256, fetchedAt: obs.fetchedAt, page: obs.page, excerpt: obs.excerpt, etag: obs.etag, lastModified: obs.lastModified }];
        rec.source = { ...asSource(), url: "", sha256: null, etag: null, lastModified: null, fetchedAt: null };
      }
      await writeJsonAtomic(file, rec);
      return { outcome: "created", record: rec };
    }

    // Retificação: documento próprio, com URL próprio, do mesmo código e ano.
    if (obs.isRetification) {
      const list = prev.retifications ?? [];
      const known = list.find((r) => r.url === obs.url);
      if (known && known.sha256 === obs.sha256) return { outcome: "retification_known", record: prev };
      if (isValidated(prev.status)) await snapshotApproved(dataDir, prev);
      const nextList = known ? list.map((r) => (r.url === obs.url ? { ...r, sha256: obs.sha256, etag: obs.etag, lastModified: obs.lastModified, fetchedAt: obs.fetchedAt, excerpt: obs.excerpt } : r)) : [...list, { url: obs.url, sha256: obs.sha256, fetchedAt: obs.fetchedAt, page: obs.page, excerpt: obs.excerpt, etag: obs.etag, lastModified: obs.lastModified }];
      const diff: ProgramDiff = {
        summary: known ? "Retificação com conteúdo diferente no mesmo URL." : "Nova retificação publicada.",
        fields: { [`retifications[${obs.url}].sha256`]: { from: known?.sha256 ?? null, to: obs.sha256 } },
        added: obs.text ? lines(obs.text).slice(0, 40) : [],
        removed: [],
      };
      const rec: ProgramRecord = {
        ...prev,
        retifications: nextList,
        status: "mapeamento_em_revisao",
        approvedBy: isValidated(prev.status) ? prev.approvedBy : prev.approvedBy,
        history: [...prev.history, { at: now, action: "retificacao_detetada", by, from: prev.status, to: "mapeamento_em_revisao", diff, note: obs.url }],
      };
      await writeJsonAtomic(file, rec);
      return { outcome: "retification_added", record: rec };
    }

    // Registo semeado ou só com retificação: ainda sem documento principal medido.
    if (!prev.source.sha256) {
      const rec: ProgramRecord = {
        ...prev,
        source: asSource(),
        history: [...prev.history, { at: now, action: "documento_obtido", by, from: prev.status, to: prev.status, diff: null, note: obs.url }],
      };
      await writeJsonAtomic(file, rec);
      return { outcome: "first_fetch", record: rec };
    }

    const fields = sourceFieldDiff(prev.source, { url: obs.url, sha256: obs.sha256, etag: obs.etag, lastModified: obs.lastModified });
    if (Object.keys(fields).length === 0) return { outcome: "unchanged", record: prev };

    if (prev.source.sha256 === obs.sha256 && prev.source.url === obs.url) {
      // Mesmo conteúdo: apenas os validadores HTTP mudaram. Não é uma alteração ao documento.
      const rec: ProgramRecord = {
        ...prev,
        source: { ...prev.source, etag: obs.etag, lastModified: obs.lastModified, fetchedAt: obs.fetchedAt },
        history: [...prev.history, { at: now, action: "validadores_alterados", by, from: prev.status, to: prev.status, diff: { summary: "ETag/Last-Modified mudaram com o mesmo conteúdo (sha256 igual).", fields, added: [], removed: [] } }],
      };
      await writeJsonAtomic(file, rec);
      return { outcome: "validators_only", record: rec };
    }

    // Conteúdo alterado (mesmo URL ou não): rever.
    let added: string[] = [];
    let removed: string[] = [];
    if (obs.text !== undefined && prev.source.sha256) {
      let oldText = "";
      try {
        oldText = await readFile(textFile(dataDir, year, code, prev.source.sha256), "utf8");
      } catch {
        oldText = "";
      }
      ({ added, removed } = diffText(oldText, obs.text));
    }
    const sameUrl = prev.source.url === obs.url;
    const diff: ProgramDiff = {
      summary: `${sameUrl ? "O documento mudou no mesmo URL" : "O documento passou a outro URL"} (sha256 ${prev.source.sha256?.slice(0, 10)}… → ${obs.sha256.slice(0, 10)}…).`,
      fields,
      added,
      removed,
    };
    if (isValidated(prev.status)) await snapshotApproved(dataDir, prev);
    const rec: ProgramRecord = {
      ...prev,
      status: "mapeamento_em_revisao",
      source: asSource(),
      history: [...prev.history, { at: now, action: "alteracao_detetada", by, from: prev.status, to: "mapeamento_em_revisao", diff }],
    };
    await writeJsonAtomic(file, rec);
    return { outcome: "changed", record: rec };
  });
}

/* ------------------------------------------------------------------ human transitions */

const NEXT: Record<ProgramStatus, ProgramStatus | null> = {
  documento_encontrado: "mapeamento_em_revisao",
  mapeamento_em_revisao: "treino_validado",
  treino_validado: "simulacao_validada",
  simulacao_validada: null,
};

export interface TransitionInput {
  to: ProgramStatus;
  by: string;
  note?: string;
  /** Mapeamento decidido pelo responsável (aplicado antes de validar). */
  eligibleTopics?: string[];
  excludedTopics?: { id: string; reason: string }[];
  structure?: ProgramRecord["structure"];
  simulation?: SimStructure | null;
  duration?: string | number | null;
  tolerance?: string | number | null;
  materials?: string[];
  subjectId?: string | null;
}

/**
 * Transição decidida por uma pessoa. Só avança um passo de cada vez; `mapeamento_em_revisao` é também o destino
 * de «reabrir» a partir de um estado validado (guarda a cópia aprovada). Validar exige quem aprova e temas elegíveis.
 */
export function transitionProgram(dataDir: string, year: number, code: string, input: TransitionInput, now: Clock = systemClock): Promise<ProgramRecord> {
  return withLock(lockKey(dataDir), async () => {
    const file = programFile(dataDir, year, code);
    const prev = await readJson<ProgramRecord | null>(file, null);
    if (!prev) throw new Error("Programa não encontrado.");
    if (!PROGRAM_STATUSES.includes(input.to)) throw new Error("Estado inválido.");
    const by = String(input.by || "").trim();
    if (!by) throw new Error("Indica quem decide.");
    const reopen = input.to === "mapeamento_em_revisao" && isValidated(prev.status);
    if (!reopen && NEXT[prev.status] !== input.to) {
      throw new Error(`Transição não permitida: ${prev.status} → ${input.to}.`);
    }
    const at = now().toISOString();
    const next: ProgramRecord = { ...prev };
    if (input.subjectId !== undefined) next.subjectId = input.subjectId;
    if (input.eligibleTopics) next.eligibleTopics = [...new Set(input.eligibleTopics.map(String))];
    if (input.excludedTopics) next.excludedTopics = input.excludedTopics.map((t) => ({ id: String(t.id), reason: String(t.reason) }));
    if (input.structure) next.structure = input.structure;
    if (input.simulation !== undefined) next.simulation = input.simulation;
    if (input.duration !== undefined) next.duration = input.duration;
    if (input.tolerance !== undefined) next.tolerance = input.tolerance;
    if (input.materials) next.materials = input.materials.map(String);

    if (isValidated(input.to)) {
      if (!next.eligibleTopics.length) throw new Error("O mapeamento não tem temas elegíveis: valida só depois de o responsável os indicar.");
      if (!next.source.sha256) throw new Error("O documento fonte ainda não foi obtido (sem sha256).");
      next.approvedBy = by;
      next.approvedAt = at;
    }
    if (input.to === "simulacao_validada") {
      const v = validateSimulation(next.simulation, next.eligibleTopics);
      if (!v.ok) throw new Error(`Simulação: a estrutura oficial não é válida. ${v.errors.slice(0, 5).join(" ")}`);
      if (next.duration == null) next.duration = next.simulation!.durationMin;
      if (next.tolerance == null) next.tolerance = next.simulation!.toleranceMin;
    }
    if (reopen) await snapshotApproved(dataDir, prev);
    if (reopen) {
      next.approvedBy = null;
      next.approvedAt = null;
    }
    next.status = input.to;
    next.history = [...prev.history, { at, action: reopen ? "reaberto" : "transicao", by, from: prev.status, to: input.to, diff: null, note: input.note }];
    await writeJsonAtomic(file, next);
    return next;
  });
}

/** Guarda o mapeamento sem mudar de estado (rascunho do responsável). */
export function saveMapping(dataDir: string, year: number, code: string, input: Omit<TransitionInput, "to"> , now: Clock = systemClock): Promise<ProgramRecord> {
  return withLock(lockKey(dataDir), async () => {
    const file = programFile(dataDir, year, code);
    const prev = await readJson<ProgramRecord | null>(file, null);
    if (!prev) throw new Error("Programa não encontrado.");
    if (isValidated(prev.status)) throw new Error("Reabre o programa antes de alterar o mapeamento.");
    const by = String(input.by || "").trim();
    if (!by) throw new Error("Indica quem decide.");
    const next: ProgramRecord = { ...prev };
    if (input.subjectId !== undefined) next.subjectId = input.subjectId;
    if (input.eligibleTopics) next.eligibleTopics = [...new Set(input.eligibleTopics.map(String))];
    if (input.excludedTopics) next.excludedTopics = input.excludedTopics.map((t) => ({ id: String(t.id), reason: String(t.reason) }));
    if (input.structure) next.structure = input.structure;
    if (input.simulation !== undefined) next.simulation = input.simulation;
    if (input.duration !== undefined) next.duration = input.duration;
    if (input.tolerance !== undefined) next.tolerance = input.tolerance;
    if (input.materials) next.materials = input.materials.map(String);
    next.history = [...prev.history, { at: now().toISOString(), action: "mapeamento_guardado", by, from: prev.status, to: prev.status, diff: null, note: input.note }];
    await writeJsonAtomic(file, next);
    return next;
  });
}

/* ------------------------------------------------------------------ seed */

/**
 * Semente (ação explícita do responsável, nunca automática): cria os códigos pedidos (omissão 623 e 715) do ano indicado em `mapeamento_em_revisao`,
 * com as URLs e os factos da especificação V7 §4 e `eligibleTopics` vazio (o mapeamento é decisão humana).
 * Não inventa percentagens nem domínios. Não sobrescreve registos existentes.
 */
export function seedPrograms(dataDir: string, by: string, now: Clock = systemClock, opt: { year?: number; codes?: string[] } = {}): Promise<{ created: string[]; skipped: string[] }> {
  return withLock(lockKey(dataDir), async () => {
    const at = now().toISOString();
    const year = opt.year ?? now().getFullYear() + (now().getMonth() >= 7 ? 1 : 0);
    if (!Number.isInteger(year) || year < 2000 || year > 2999) throw new Error("Ano inválido.");
    const wanted = new Set((opt.codes?.length ? opt.codes : ["623", "715"]).map((c) => assertSafeId(String(c), "Código")));
    const seeds: (Pick<ProgramRecord, "code" | "year" | "subjectId" | "structure" | "materials"> & { url: string; excerpt: string })[] = [
      {
        code: "623",
        year,
        subjectId: null,
        url: `https://eduqa.pt/wp-content/uploads/${year - 1}/11/IP-EX-HistA623-${year}.pdf`,
        excerpt: year === 2027 ? `História A (623), 2027: um domínio do 10.º ano, dois do 11.º e três do 12.º (fonte: especificação V7, secção «Atualização anual»).` : `História A (623), ${year}: por mapear a partir da Informação-Prova.`,
        structure: {
          notes: year !== 2027 ? "Usar a tabela integral do documento para mapear os domínios." :
            "Um domínio do 10.º, dois do 11.º e três do 12.º. Abrangem Europa medieval, Europa dos séculos XVII e XVIII, liberalismo, primeira metade do século XX, período da Segunda Guerra até ao início dos anos 80 e mundo contemporâneo. Usar a tabela integral do documento para mapear.",
        },
        materials: [],
      },
      {
        code: "715",
        year,
        subjectId: null,
        url: `https://eduqa.pt/wp-content/uploads/${year - 1}/11/IP-EX-FQA715-${year}.pdf`,
        excerpt: year === 2027 ? `Física e Química A (715), 2027: equilíbrio entre Física e Química e entre 10.º e 11.º; dimensão experimental (fonte: especificação V7).` : `Física e Química A (715), ${year}: por mapear a partir da Informação-Prova.`,
        structure: {
          notes:
            "Equilíbrio entre Física e Química e entre 10.º e 11.º ano. Inclui dimensão experimental. Não impor percentagens oficiais inexistentes: só as que o documento indicar.",
        },
        materials: ["constantes", "formulário", "tabela periódica"],
      },
    ];
    const created: string[] = [];
    const skipped: string[] = [];
    // Códigos sem modelo conhecido: registo vazio, para o responsável preencher (nada fixo num ano).
    for (const c of wanted) {
      if (!seeds.some((x) => x.code === c)) {
        seeds.push({ code: c, year, subjectId: null, url: "", excerpt: `Prova ${c}, ${year}: por preencher (documento ainda não encontrado).`, structure: { notes: "" }, materials: [] });
      }
    }
    for (const s of seeds.filter((x) => wanted.has(x.code))) {
      const file = programFile(dataDir, s.year, s.code);
      if (await readJson<ProgramRecord | null>(file, null)) {
        skipped.push(`${s.year}/${s.code}`);
        continue;
      }
      const rec: ProgramRecord = {
        code: s.code,
        year: s.year,
        subjectId: s.subjectId,
        status: "mapeamento_em_revisao",
        source: { url: s.url, entity: "EduQA", fetchedAt: null, page: null, excerpt: s.excerpt, sha256: null, etag: null, lastModified: null },
        eligibleTopics: [],
        excludedTopics: [],
        structure: s.structure,
        duration: null,
        tolerance: null,
        materials: s.materials,
        approvedBy: null,
        approvedAt: null,
        history: [{ at, action: "semente", by, from: null, to: "mapeamento_em_revisao", diff: null, note: "Criado a partir da especificação; sem mapeamento." }],
      };
      await writeJsonAtomic(file, rec);
      created.push(`${s.year}/${s.code}`);
    }
    return { created, skipped };
  });
}

export async function readIdentity(dataDir: string): Promise<IdentityFile | null> {
  return readJson<IdentityFile | null>(path.join(dataDir, "identidade.json"), null);
}

/** Forma lida de `identidade.json` (C1). Pode não existir. */
export interface IdentityFile {
  v: 1;
  updatedAt?: string;
  items: Record<string, { key: string; paperKey: string; qid: string; url: string; anchor: string; revs: Record<string, string>; retired?: boolean }>;
  byKey?: Record<string, string>;
}
