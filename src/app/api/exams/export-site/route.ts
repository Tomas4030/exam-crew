import { NextResponse } from "next/server";
import { Readable } from "stream";
import archiver from "archiver";
import { loadSiteData } from "@/lib/siteExport/model";
import { buildSite } from "@/lib/siteExport/pages";
import { convertImages, pruneCache } from "@/lib/siteExport/images";

export const runtime = "nodejs";

/**
 * The public exercise site as a ZIP, ready to copy to the server:
 * GET /api/exams/export-site?base=/exercicios/&origin=https://www.examesnacionais.com.pt
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const base = params.get("base") || "/exercicios/";
  const origin = params.get("origin") || "https://www.examesnacionais.com.pt";
  if (!/^\/([a-z0-9_-]+\/)*$/i.test(base)) {
    return NextResponse.json({ error: "base inválido: usa algo como /exercicios/" }, { status: 400 });
  }
  if (!/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin)) {
    return NextResponse.json({ error: "origin inválido: usa algo como https://www.examesnacionais.com.pt" }, { status: 400 });
  }

  const { papers, taxonomy } = await loadSiteData();
  if (!papers.length) return NextResponse.json({ error: "Não há exames concluídos" }, { status: 404 });
  const files = buildSite(papers, taxonomy, { base, origin });
  const images = await convertImages(files.filter((f) => f.webp && f.file).map((f) => f.file!));
  // The export covers every completed exam, so cached images it did not use are orphans.
  const pruned = pruneCache(images.values());
  if (pruned.removed) console.log(`[site-export] cache: ${pruned.removed} imagens órfãs apagadas (${(pruned.bytes / 1e6).toFixed(1)} MB)`);

  // Images are already compressed: storing them avoids re-deflating ~100 MB for nothing.
  const archive = archiver("zip", { zlib: { level: 6 } });
  archive.on("warning", (err) => console.warn("[site-export] zip:", err));
  archive.on("error", (err) => console.error("[site-export] zip falhou:", err));
  const root = base.replace(/^\/|\/$/g, "") || "site";
  for (const f of files) {
    const name = `${root}/${f.name}`;
    if (f.webp && f.file) archive.file(images.get(f.file) || f.file, { name, store: true } as archiver.ZipEntryData);
    else if (f.file) archive.file(f.file, { name });
    else archive.append(f.content ?? "", { name });
  }
  void archive.finalize();

  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return new NextResponse(Readable.toWeb(archive) as unknown as ReadableStream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="ExerciciosExames_${stamp}.zip"`,
      "Cache-Control": "no-store",
    },
  });
}
