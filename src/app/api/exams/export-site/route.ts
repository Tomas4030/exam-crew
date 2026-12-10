import { NextResponse } from "next/server";
import { Readable } from "stream";
import archiver from "archiver";
import { loadSiteData } from "@/lib/siteExport/model";
import { buildSite } from "@/lib/siteExport/pages";
import { convertImages, pruneCache } from "@/lib/siteExport/images";
import { auditSite, saveManifest, type ExportManifest } from "@/lib/siteExport/manifest";

const escHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The download button is a plain link: a blocked export answers with a readable page, not JSON. */
function report(m: ExportManifest, base: string, origin: string) {
  const list = (xs: string[]) => `<ul>${xs.slice(0, 200).map((x) => `<li>${escHtml(x)}</li>`).join("")}</ul>${xs.length > 200 ? `<p>… e mais ${xs.length - 200}</p>` : ""}`;
  const force = `/api/exams/export-site?base=${encodeURIComponent(base)}&origin=${encodeURIComponent(origin)}&force=1`;
  const html = `<!DOCTYPE html><html lang="pt"><meta charset="utf-8"><title>Exportação bloqueada</title>
<body style="font:15px/1.5 system-ui;max-width:900px;margin:2rem auto;padding:0 1rem">
<h1>Exportação bloqueada: ${m.errors.length} erro(s)</h1>
<p>O site gerado tem problemas que iriam para o servidor. Corrige-os e exporta de novo.
Se tens a certeza de que estão certos, podes <a href="${escHtml(force)}">exportar mesmo assim</a>.</p>
<p>${m.counts.papers} provas · ${m.counts.questions} perguntas (${m.counts.untagged} sem tema) · ${m.counts.pages} páginas</p>
<h2>Erros</h2>${list(m.errors)}
${m.warnings.length ? `<h2>Avisos</h2>${list(m.warnings)}` : ""}
${m.changes.removed.length ? `<h2>URLs que desapareceram</h2>${list(m.changes.removed)}` : ""}
</body></html>`;
  return new NextResponse(html, { status: 409, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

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

  let data;
  try {
    data = await loadSiteData();
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
  const { papers, taxonomy, concepts, guides } = data;
  if (!papers.length) return NextResponse.json({ error: "Não há exames concluídos" }, { status: 404 });
  let files;
  try {
    files = buildSite(papers, taxonomy, {
      base, origin, concepts, guides,
      // The site's AdSense account (already in _inc/rodape.php); a slot id turns the reserved ad spaces into ad units.
      adClient: "ca-pub-9617133401675015", adSlot: process.env.EXPORT_ADSENSE_SLOT || undefined,
    });
  } catch (e) {
    // e.g. a guide whose example question left its topic page
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
  // Audit before zipping: broken links, canonicals, sitemap, lost URLs. ?force=1 exports anyway.
  const manifest = auditSite(files, papers, base, origin);
  console.log(`[site-export] auditoria: ${manifest.errors.length} erros, ${manifest.warnings.length} avisos`, manifest.counts);
  if (manifest.errors.length && params.get("force") !== "1") {
    return report(manifest, base, origin);
  }
  files.push({ name: "_inc/export-manifest.json", content: JSON.stringify(manifest, null, 1) });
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
  // The URL list becomes the next export's baseline only once the ZIP was fully written.
  archive.on("end", () => {
    if (!manifest.errors.length) saveManifest(manifest);
  });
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
