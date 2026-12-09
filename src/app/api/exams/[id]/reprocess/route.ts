import { lookup } from "node:dns/promises";
import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { copyFile, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { createJob, getJob } from "@/lib/storage";
import { enqueuePipeline, getQueueState } from "@/lib/pipelineQueue";
import type { ExamJob } from "@/lib/types";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

const DATA_DIR = path.join(process.cwd(), "data");
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
const MAX_PDF_BYTES = 100 * 1024 * 1024;

export async function POST(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  const sourceId = String(id || "").trim();
  if (!/^[a-zA-Z0-9_-]+$/.test(sourceId)) {
    return NextResponse.json({ error: "Identificador de exame inválido." }, { status: 400 });
  }

  const original = await getJob(sourceId);
  if (!original) {
    return NextResponse.json({ error: "O exame original não foi encontrado." }, { status: 404 });
  }
  if (original.status === "queued" || original.status === "pending" || original.status === "processing") {
    return NextResponse.json({ error: "O exame ainda está na fila ou em processamento." }, { status: 409 });
  }

  const oldPdfPath = path.join(UPLOADS_DIR, `${sourceId}.pdf`);
  const newId = `exam_${Date.now()}_${randomUUID().replace(/-/g, "").slice(0, 8)}`;
  const newPdfPath = path.join(UPLOADS_DIR, `${newId}.pdf`);
  let jobCreated = false;
  await mkdir(UPLOADS_DIR, { recursive: true });

  try {
    try {
      await copyFile(oldPdfPath, newPdfPath);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") throw error;
      if (!original.sourceUrl) {
        return NextResponse.json({
          error: "O PDF guardado não existe e o exame não tem URL de origem para o recuperar.",
        }, { status: 409 });
      }
      const bytes = await downloadSourcePdf(original.sourceUrl);
      await writeFile(newPdfPath, bytes, { flag: "wx" });
    }

    const storedPdf = await readFile(newPdfPath);
    if (storedPdf.length < 5 || storedPdf.subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw new Error("O ficheiro de origem não é um PDF válido.");
    }

    const now = new Date().toISOString();
    const job: ExamJob = {
      id: newId,
      filename: original.filename || `${sourceId}.pdf`,
      status: "queued",
      createdAt: now,
      updatedAt: now,
      sourceUrl: original.sourceUrl,
      reprocessedFrom: sourceId,
      // A set upload keeps its declared phase/version and uploaded criteria PDF (read by the queue).
      setId: original.setId,
      examYear: original.examYear,
      schoolYear: original.schoolYear,
      examPhase: original.examPhase,
      examVersion: original.examVersion,
      criteriaPdfPath: original.criteriaPdfPath,
      catalogId: original.catalogId,
      subjectName: original.subjectName,
    };
    await createJob(job);
    jobCreated = true;
    enqueuePipeline({ examId: newId, pdfPath: newPdfPath, sourceUrl: original.sourceUrl });

    return NextResponse.json({
      exam_id: newId,
      status: "queued",
      reprocessed_from: sourceId,
      queue: getQueueState(),
    }, { status: 202 });
  } catch (error) {
    if (!jobCreated) {
      await unlink(newPdfPath).catch(() => {});
    }
    const message = error instanceof Error ? error.message : "Falha ao preparar o reprocessamento.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

async function downloadSourcePdf(sourceUrl: string): Promise<Buffer> {
  let current = sourceUrl;
  for (let redirect = 0; redirect <= 3; redirect += 1) {
    const url = await validatePublicUrl(current);
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
      headers: { accept: "application/pdf,application/octet-stream;q=0.9,*/*;q=0.1" },
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || redirect === 3) throw new Error("A URL de origem redireciona demasiadas vezes.");
      current = new URL(location, url).toString();
      continue;
    }
    if (!response.ok) throw new Error(`Não foi possível recuperar o PDF (HTTP ${response.status}).`);
    const declaredLength = Number(response.headers.get("content-length") || 0);
    if (declaredLength > MAX_PDF_BYTES) throw new Error("O PDF de origem excede o limite de 100 MB.");
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > MAX_PDF_BYTES) throw new Error("O PDF de origem excede o limite de 100 MB.");
    if (bytes.length < 5 || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw new Error("A URL de origem não devolveu um PDF válido.");
    }
    return bytes;
  }
  throw new Error("Não foi possível recuperar o PDF de origem.");
}

async function validatePublicUrl(rawUrl: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("A URL de origem guardada não é válida.");
  }
  if (!(["https:", "http:"].includes(url.protocol)) || url.username || url.password) {
    throw new Error("A URL de origem tem de ser HTTP(S) pública e não pode incluir credenciais.");
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    throw new Error("A URL de origem não pode apontar para uma máquina local.");
  }
  const addresses = isIP(hostname)
    ? [{ address: hostname }]
    : await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => isPrivateAddress(address))) {
    throw new Error("A URL de origem tem de apontar para um servidor público.");
  }
  return url;
}

function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const octets = address.split(".").map(Number);
    const [a, b] = octets;
    return a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 198 && (b === 18 || b === 19));
  }
  if (family === 6) {
    const value = address.toLowerCase();
    if (value.startsWith("::ffff:")) return isPrivateAddress(value.slice(7));
    return value === "::" || value === "::1" || value.startsWith("fc")
      || value.startsWith("fd") || value.startsWith("fe8")
      || value.startsWith("fe9") || value.startsWith("fea") || value.startsWith("feb");
  }
  return true;
}
