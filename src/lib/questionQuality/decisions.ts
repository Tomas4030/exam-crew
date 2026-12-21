import crypto from "crypto";
import fs from "fs";
import path from "path";
import { AUDITOR_VERSION } from "./core";
import { qualityDir, readJson, withLock, writeJsonAtomic } from "./store";

/**
 * Decisões humanas: o que não se consegue reconstruir a partir das provas. Cópias de segurança datadas, exportação
 * para um ficheiro, importação com fusão e deteção de conflitos, e restauro. Nada aqui apaga uma cópia.
 *
 *   backups/<AAAAMMDD-HHMMSS>-<rótulo>/   cópia dos ficheiros + manifesto.json (sha256 de cada um)
 */
export const DECISION_FILES = ["corrections.json", "reviews.json", "reprocessamento.json", "politica.json"] as const;
export type DecisionFile = (typeof DECISION_FILES)[number];
export const BUNDLE_FORMAT = "examcrew-qualidade-decisoes";
export const BUNDLE_VERSION = 1;

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, "").replace(/\..+$/, "").replace("T", "-");

export interface DecisionsBundle {
  formato: typeof BUNDLE_FORMAT;
  versao: number;
  auditorVersion: string;
  exportadoEm: string;
  ficheiros: Partial<Record<DecisionFile, unknown>>;
  sha256: Partial<Record<DecisionFile, string>>;
}

function readRaw(dir: string, f: DecisionFile): string | null {
  const p = path.join(dir, f);
  return fs.existsSync(p) ? fs.readFileSync(p, "utf-8") : null;
}

/** Cópia de segurança datada dos ficheiros de decisões que existem. Devolve o id da cópia. */
export function backupDecisions(dir = qualityDir(), label = "manual", now = new Date()): { id: string; files: Record<string, string> } {
  const id = `${stamp(now)}-${String(label).replace(/[^a-z0-9-]+/gi, "-").slice(0, 40) || "manual"}`;
  const out = path.join(dir, "backups", id);
  if (fs.existsSync(out)) throw new Error(`A cópia ${id} já existe.`);
  fs.mkdirSync(out, { recursive: true });
  const files: Record<string, string> = {};
  for (const f of DECISION_FILES) {
    const raw = readRaw(dir, f);
    if (raw === null) continue;
    fs.writeFileSync(path.join(out, f), raw);
    files[f] = sha256(raw);
  }
  writeJsonAtomic(path.join(out, "manifesto.json"), { id, criadoEm: now.toISOString(), auditorVersion: AUDITOR_VERSION, files });
  return { id, files };
}

export function listBackups(dir = qualityDir()) {
  const b = path.join(dir, "backups");
  if (!fs.existsSync(b)) return [];
  return fs.readdirSync(b).filter((d) => fs.existsSync(path.join(b, d, "manifesto.json"))).sort().map((d) => readJson<{ id: string; criadoEm: string; files: Record<string, string> }>(path.join(b, d, "manifesto.json"), { id: d, criadoEm: "", files: {} }));
}

/** Confere uma cópia: cada ficheiro tem o sha256 do manifesto. */
export function verifyBackup(id: string, dir = qualityDir()): string[] {
  const b = path.join(dir, "backups", id);
  const m = readJson<{ files?: Record<string, string> }>(path.join(b, "manifesto.json"), {});
  if (!m.files) return ["sem manifesto"];
  const errs: string[] = [];
  for (const [f, h] of Object.entries(m.files)) {
    const p = path.join(b, f);
    if (!fs.existsSync(p)) errs.push(`${f}: falta`);
    else if (sha256(fs.readFileSync(p, "utf-8")) !== h) errs.push(`${f}: conteúdo diferente do manifesto`);
  }
  return errs;
}

export function exportDecisions(dir = qualityDir(), now = new Date()): DecisionsBundle {
  const b: DecisionsBundle = { formato: BUNDLE_FORMAT, versao: BUNDLE_VERSION, auditorVersion: AUDITOR_VERSION, exportadoEm: now.toISOString(), ficheiros: {}, sha256: {} };
  for (const f of DECISION_FILES) {
    const raw = readRaw(dir, f);
    if (raw === null) continue;
    b.ficheiros[f] = JSON.parse(raw);
    b.sha256[f] = sha256(JSON.stringify(b.ficheiros[f]));
  }
  return b;
}

/** Valida um ficheiro exportado: formato, versão e integridade de cada parte. */
export function validateBundle(b: unknown): string[] {
  const errs: string[] = [];
  const x = b as Partial<DecisionsBundle> | null;
  if (!x || typeof x !== "object") return ["não é um objeto"];
  if (x.formato !== BUNDLE_FORMAT) errs.push(`formato desconhecido: ${String(x.formato)}`);
  if (x.versao !== BUNDLE_VERSION) errs.push(`versão ${String(x.versao)} não suportada (esperada ${BUNDLE_VERSION})`);
  if (!x.ficheiros || typeof x.ficheiros !== "object") errs.push("sem ficheiros");
  else for (const [f, v] of Object.entries(x.ficheiros)) {
    if (!(DECISION_FILES as readonly string[]).includes(f)) errs.push(`ficheiro inesperado: ${f}`);
    else if (x.sha256?.[f as DecisionFile] !== sha256(JSON.stringify(v))) errs.push(`${f}: integridade falhou (sha256)`);
  }
  return errs;
}

type Hist = { at: string; by: string; action?: string; status?: string }[];
const hkey = (h: Hist[number]) => `${h.at}|${h.by}|${h.action ?? h.status ?? ""}`;
const isPrefix = (a: Hist, b: Hist) => a.length <= b.length && a.every((h, i) => hkey(h) === hkey(b[i]));
/** Só decisões do auditor (propostas, substituições): não são decisões humanas. */
const onlyAuditor = (h: Hist) => h.every((x) => x.by === "auditor");

export interface ImportReport {
  aplicado: boolean;
  backup: string | null;
  porFicheiro: Record<string, { novas: number; atualizadas: number; iguais: number; conflitos: string[] }>;
}

/**
 * Trincos dos ficheiros de decisões, sempre por esta ordem. São os mesmos que os outros escritores usam (auditoria e
 * painel: «corrections»; painel: «reviews»; pedidos de nova extração: «reprocessamento»; política: «politica»), e
 * cada um desses só segura um de cada vez, por isso tomá-los todos por esta ordem não pode bloquear ninguém em ciclo.
 */
const DECISION_LOCKS = DECISION_FILES.map((f) => f.replace(/\.json$/, ""));
function withDecisionLocks<T>(dir: string, fn: () => T): T {
  const go = (i: number): T => (i === DECISION_LOCKS.length ? fn() : withLock(dir, DECISION_LOCKS[i], () => go(i + 1)));
  return go(0);
}

/** Calcula a fusão a partir do que está gravado agora. Só lê. */
function planImport(bundle: DecisionsBundle, dir: string): { report: ImportReport; out: Partial<Record<DecisionFile, unknown>> } {
  const report: ImportReport = { aplicado: false, backup: null, porFicheiro: {} };
  const out: Partial<Record<DecisionFile, unknown>> = {};

  const mergeMap = (name: DecisionFile, key: "corrections" | "reviews") => {
    const inc = (bundle.ficheiros[name] as Record<string, Record<string, { history: Hist }>> | undefined)?.[key];
    if (!inc) return;
    const local = readJson<Record<string, unknown>>(path.join(dir, name), { v: 1, [key]: {} });
    const lmap = (local[key] || {}) as Record<string, { history: Hist }>;
    const r = { novas: 0, atualizadas: 0, iguais: 0, conflitos: [] as string[] };
    for (const [k, e] of Object.entries(inc)) {
      const cur = lmap[k];
      if (!cur) { lmap[k] = e; r.novas++; continue; }
      const a = cur.history || [], b = e.history || [];
      if (isPrefix(b, a)) { r.iguais++; continue; }
      if (isPrefix(a, b) || onlyAuditor(a)) { lmap[k] = e; r.atualizadas++; continue; }
      r.conflitos.push(k);
    }
    out[name] = { ...local, [key]: lmap };
    report.porFicheiro[name] = r;
  };
  mergeMap("corrections.json", "corrections");
  mergeMap("reviews.json", "reviews");

  const rp = bundle.ficheiros["reprocessamento.json"] as { requests?: { itemId: string; v: string; at: string }[] } | undefined;
  if (rp?.requests) {
    const local = readJson<{ v: 1; requests: { itemId: string; v: string; at: string }[] }>(path.join(dir, "reprocessamento.json"), { v: 1, requests: [] });
    const seen = new Set(local.requests.map((x) => `${x.itemId}@${x.v}|${x.at}`));
    let novas = 0;
    for (const x of rp.requests) if (!seen.has(`${x.itemId}@${x.v}|${x.at}`)) { local.requests.push(x); novas++; }
    out["reprocessamento.json"] = local;
    report.porFicheiro["reprocessamento.json"] = { novas, atualizadas: 0, iguais: rp.requests.length - novas, conflitos: [] };
  }

  const pol = bundle.ficheiros["politica.json"];
  if (pol) {
    const raw = readRaw(dir, "politica.json");
    const same = raw !== null && JSON.stringify(JSON.parse(raw)) === JSON.stringify(pol);
    const r = { novas: raw === null ? 1 : 0, atualizadas: 0, iguais: same ? 1 : 0, conflitos: [] as string[] };
    if (raw === null) out["politica.json"] = pol;
    else if (!same) r.conflitos.push("politica.json difere da local: fica a local (muda-a no painel)");
    report.porFicheiro["politica.json"] = r;
  }
  return { report, out };
}

/**
 * Funde decisões exportadas nas locais. Uma entrada só é atualizada quando o histórico local é um prefixo do
 * importado (a importada é a mesma decisão com passos a mais). Históricos que divergem são conflito: fica a local
 * e o conflito é relatado. Sem `aplicar` nada é gravado.
 *
 * Com `aplicar`, a leitura, a fusão, a cópia de segurança e a gravação acontecem todas com os trincos dos quatro
 * ficheiros: uma decisão que o painel grave durante a importação ou fica antes (e entra na fusão e na cópia) ou
 * espera que a importação acabe. Nunca se perde.
 */
export function importDecisions(bundle: DecisionsBundle, dir = qualityDir(), opts: { aplicar?: boolean; now?: Date } = {}): ImportReport {
  const errs = validateBundle(bundle);
  if (errs.length) throw new Error(`Ficheiro de decisões inválido: ${errs.join("; ")}`);
  if (!opts.aplicar) return planImport(bundle, dir).report;
  return withDecisionLocks(dir, () => {
    const { report, out } = planImport(bundle, dir);
    report.backup = backupDecisions(dir, "antes-de-importar", opts.now).id;
    for (const [f, v] of Object.entries(out)) writeJsonAtomic(path.join(dir, f), v);
    report.aplicado = true;
    return report;
  });
}

/** Repõe uma cópia de segurança, depois de guardar a situação atual noutra cópia. */
export function restoreBackup(id: string, dir = qualityDir(), now = new Date()): { antes: string; repostos: string[] } {
  if (!/^[0-9]{8}-[0-9]{6}-[a-z0-9-]+$/i.test(id)) throw new Error("Identificador de cópia inválido.");
  // os nomes do manifesto confirmam-se antes de ler qualquer ficheiro da cópia
  const m = readJson<{ files: Record<string, string> }>(path.join(dir, "backups", id, "manifesto.json"), { files: {} });
  for (const f of Object.keys(m.files || {})) {
    if (!(DECISION_FILES as readonly string[]).includes(f)) throw new Error(`Nome de ficheiro inválido no manifesto: ${f}`);
  }
  const errs = verifyBackup(id, dir);
  if (errs.length) throw new Error(`A cópia ${id} não está íntegra: ${errs.join("; ")}`);
  const raws = Object.keys(m.files).map((f) => [f, JSON.parse(fs.readFileSync(path.join(dir, "backups", id, f), "utf-8"))] as const);
  // a cópia da situação atual e a reposição com os trincos: nada do que o painel grave entretanto fica fora da cópia
  return withDecisionLocks(dir, () => {
    const antes = backupDecisions(dir, "antes-de-repor", now).id;
    const repostos: string[] = [];
    for (const [f, v] of raws) { writeJsonAtomic(path.join(dir, f), v); repostos.push(f); }
    return { antes, repostos };
  });
}
