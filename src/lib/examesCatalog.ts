import { existsSync } from "fs";
import { readFile } from "fs/promises";
import path from "path";
import { subjectByCode } from "@/lib/subject";
import type { ExamPhase } from "@/lib/types";

/**
 * exames.com lists the official IAVE papers (2022+) with links to iave.pt. Its API is undocumented:
 *   GET /api/exames        → every paper (id "702-2024-f1", codigo, disciplina, ano, fase, temCriterios…)
 *   GET /api/exames/<id>   → one paper with its documentos [{ tipo, rotulo, url }]
 * The PDFs live on iave.pt, which is often down, so they are fetched from the Internet Archive copy.
 */
const API = "https://www.exames.com/api";
const LOCAL_DIR = path.join(process.cwd(), "data", "iave_arquivo");

export interface CatalogEntry {
  id: string;
  codigo: string;
  disciplina: string;
  nivel: string;
  ano: number;
  fase: "f1" | "f2" | "ee";
  faseNome: string;
  temEnunciado?: boolean;
  temCriterios?: boolean;
}

export interface CatalogDoc {
  tipo: string;
  rotulo: string;
  url: string;
}

export type DocSlot = "v1" | "v2" | "prova" | "caderno1" | "caderno2" | "prova-eletronica" | "criterios" | "criterios-eletronica";

let listCache: { at: number; data: CatalogEntry[] } | null = null;

export async function listCatalog(): Promise<CatalogEntry[]> {
  if (listCache && Date.now() - listCache.at < 10 * 60_000) return listCache.data;
  const res = await fetch(`${API}/exames`, { signal: AbortSignal.timeout(20_000), cache: "no-store" });
  if (!res.ok) throw new Error(`exames.com respondeu HTTP ${res.status}`);
  const data = (await res.json()) as CatalogEntry[];
  listCache = { at: Date.now(), data };
  return data;
}

export function isValidCatalogId(id: string): boolean {
  return /^\d{2,3}-20\d{2}-(f1|f2|ee)$/.test(id);
}

export async function getCatalogExam(id: string): Promise<CatalogEntry & { documentos: CatalogDoc[] }> {
  if (!isValidCatalogId(id)) throw new Error(`Id de prova inválido: ${id}`);
  const res = await fetch(`${API}/exames/${id}`, { signal: AbortSignal.timeout(20_000), cache: "no-store" });
  if (!res.ok) throw new Error(`exames.com respondeu HTTP ${res.status} para ${id}`);
  return res.json();
}

/** Adapted papers (Braille, 1,5 spacing) and audio are skipped; criteria "Comum às Versões … e Adaptadas" are kept. */
export function isUsefulDoc(doc: CatalogDoc): boolean {
  if (/Braille|Áudio|Entrelinha/i.test(doc.rotulo)) return false;
  return !/Adaptad/i.test(doc.rotulo) || /Comum/i.test(doc.rotulo);
}

export function docSlot(doc: CatalogDoc): DocSlot {
  const r = doc.rotulo;
  if (doc.tipo === "criterios") return /eletr/i.test(r) ? "criterios-eletronica" : "criterios";
  if (/Vers[ãa]o 1/.test(r)) return "v1";
  if (/Vers[ãa]o 2/.test(r)) return "v2";
  if (/caderno 1/i.test(r)) return "caderno1";
  if (/caderno 2/i.test(r)) return "caderno2";
  if (/eletr/i.test(r)) return "prova-eletronica";
  return "prova";
}

export function catalogPhase(fase: string): ExamPhase {
  return fase === "f1" ? "1" : fase === "f2" ? "2" : "ee";
}

/** 11.º ano for Biologia e Geologia / Física e Química A, 9.º for the provas finais, 12.º otherwise. */
export function catalogSchoolYear(codigo: string, nivel: string): string {
  if (["702", "715", "719", "723"].includes(codigo)) return "11";
  if (nivel !== "secundario" || ["91", "92"].includes(codigo)) return "9";
  return "12";
}

export function catalogSubject(codigo: string, disciplina: string): string {
  return subjectByCode(codigo) || disciplina;
}

// Header and trailer: a file still being written by the download script has no %%EOF yet.
const isPdf = (b: Buffer) => b.subarray(0, 5).toString("ascii") === "%PDF-" && b.subarray(-2048).includes("%%EOF");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** GET with retries: the Internet Archive answers 429/503 or drops connections when it rate-limits. */
async function getWithRetry(url: string, attempts = 3): Promise<Response> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(90_000) });
      if (res.status !== 429 && res.status < 500) return res;
      last = new Error(`HTTP ${res.status}`);
    } catch (e) {
      last = e;
    }
    if (i < attempts - 1) await sleep(5_000 * (i + 1) ** 2);
  }
  throw last instanceof Error ? last : new Error(String(last));
}

/** File name without extension and IAVE's upload suffixes ("_net", "_NET", "-1"): the same paper under any of them. */
function fileStem(url: string): string {
  const base = (url.split("/").pop() || "").replace(/\.pdf$/i, "");
  return base.replace(/(_net)?(-\d+)?$/i, "").toLowerCase();
}

/**
 * Snapshots of the document in the Internet Archive's index (CDX). The archive often holds the file under a
 * slightly different name than the one exames.com links to (case, "_net", "-1"), so match on the stem.
 */
async function archivedCopies(url: string): Promise<string[]> {
  const u = new URL(url);
  const dir = `${u.host}${u.pathname.slice(0, u.pathname.lastIndexOf("/") + 1)}`;
  const stem = fileStem(url);
  const cdx = `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(dir + stem)}&matchType=prefix&filter=statuscode:200&output=json&limit=100`;
  const res = await getWithRetry(cdx);
  if (!res.ok) return [];
  const rows = (await res.json()) as string[][];
  return rows.slice(1)
    .filter((r) => /\.pdf$/i.test(r[2]) && fileStem(r[2]) === stem)
    .sort((a, b) => b[1].localeCompare(a[1]))
    .map((r) => `https://web.archive.org/web/${r[1]}id_/${r[2]}`);
}

/**
 * The PDF of one document: the local copy from data/iave_arquivo, else the Internet Archive (the exact URL,
 * then any archived copy of the same file), else iave.pt itself.
 */
export async function fetchCatalogPdf(examId: string, doc: CatalogDoc): Promise<Buffer> {
  const local = path.join(LOCAL_DIR, examId, `${docSlot(doc)}.pdf`);
  if (existsSync(local)) {
    const b = await readFile(local);
    if (isPdf(b)) return b;
  }
  const errors: string[] = [];
  const tryUrl = async (url: string, label: string, attempts = 3) => {
    try {
      const res = await getWithRetry(url, attempts);
      if (!res.ok) { errors.push(`${label}: HTTP ${res.status}`); return null; }
      const b = Buffer.from(await res.arrayBuffer());
      if (isPdf(b)) return b;
      errors.push(`${label}: não é um PDF completo`);
    } catch (e) {
      errors.push(`${label}: ${e instanceof Error ? e.message : e}`);
    }
    return null;
  };

  const direct = await tryUrl(`https://web.archive.org/web/2026id_/${doc.url}`, "Internet Archive");
  if (direct) return direct;
  try {
    for (const copy of (await archivedCopies(doc.url)).slice(0, 3)) {
      const b = await tryUrl(copy, "cópia no Internet Archive");
      if (b) return b;
    }
  } catch (e) {
    errors.push(`índice do Internet Archive: ${e instanceof Error ? e.message : e}`);
  }
  // iave.pt is usually just down: one attempt, no back-off.
  const origin = await tryUrl(doc.url, "iave.pt", 1);
  if (origin) return origin;
  throw new Error(`"${doc.rotulo}" não está no Internet Archive e o iave.pt não responde (${errors.join("; ")})`);
}
