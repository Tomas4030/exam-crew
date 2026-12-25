import { NextResponse } from "next/server";
import { activeExclusions } from "@/lib/questionQuality/policy";
import { Readable } from "stream";
import archiver from "archiver";
import { loadSiteData } from "@/lib/siteExport/model";
import { convertImages, imagePrepStatus, mediaName, prepareImages, pruneCache, uncachedImages, type ImagePrep } from "@/lib/siteExport/images";
import crypto from "crypto";
import { buildSite, webpName, type SiteFile } from "@/lib/siteExport/pages";
import { loadIdentity, saveIdentity } from "@/lib/bomAluno/identity";
import { bomAlunoFiles, catalogNumericRules, catalogPrograms } from "@/lib/bomAluno/export";
import { dataDir } from "@/lib/bomAluno/identity";
import { PACK_FORMAT, packSite, verifyPacked } from "@/lib/siteExport/packed";
import { auditSite, bomAlunoPublished, deleteScript, diffFiles, fileHashes, readBaseline, savePending, clearPending, type ExportManifest } from "@/lib/siteExport/manifest";

const escHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The download button is a plain link: a blocked export answers with a readable page, not JSON. */
function report(m: ExportManifest, requestUrl: string) {
  const list = (xs: string[]) => `<ul>${xs.slice(0, 200).map((x) => `<li>${escHtml(x)}</li>`).join("")}</ul>${xs.length > 200 ? `<p>… e mais ${xs.length - 200}</p>` : ""}`;
  // Same export (base, origin, mode, formato) with force=1.
  const u = new URL(requestUrl);
  u.searchParams.set("force", "1");
  const force = u.pathname + u.search;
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

/** Above this many images to encode, they are prepared in the background first (about 1 s each). */
const PREPARE_ABOVE = 30;

function progress(p: ImagePrep, url: string) {
  const pct = p.total ? Math.floor((p.done / p.total) * 100) : 100;
  const mins = (Date.now() - p.startedAt) / 60000;
  const left = p.done > 20 ? Math.ceil((mins / p.done) * (p.total - p.done)) : null;
  const html = `<!DOCTYPE html><html lang="pt"><meta charset="utf-8"><meta http-equiv="refresh" content="20;url=${escHtml(url)}">
<title>A preparar as imagens do site (${pct} %)</title>
<body style="font:16px/1.5 system-ui;max-width:640px;margin:3rem auto;padding:0 1rem;color:#0e2a33">
<h1 style="font-size:22px">A preparar as imagens do site…</h1>
<p>As imagens são comprimidas uma vez e guardadas; depois a exportação usa-as logo.</p>
<div style="background:#e5ecef;border-radius:99px;height:14px;overflow:hidden"><div style="background:#0b66f6;height:100%;width:${pct}%"></div></div>
<p><b>${p.done} de ${p.total}</b> imagens (${pct} %)${left !== null ? ` · faltam cerca de ${left} min` : ""}${p.failed ? ` · ${p.failed} falharam (vão como o original)` : ""}.</p>
<p style="color:#4b6470">Esta página atualiza-se sozinha a cada 20 segundos e o download começa quando acabar. Podes deixá-la aberta ou voltar mais tarde: a preparação continua no servidor.</p>
</body></html>`;
  return new NextResponse(html, { status: 202, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

/**
 * The public exercise site as a ZIP, ready to copy to the server:
 * GET /api/exams/export-site?base=/exercicios/&origin=https://www.examesnacionais.com.pt
 * &mode=alteracoes ships only what changed since the last export confirmed as sent (POST …/confirm), plus a list of
 * files to delete and a one-off PHP that deletes them. Every export becomes the baseline only once confirmed.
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

  // Images still being prepared (first export after new image settings): show the progress, do not hang.
  const prep = imagePrepStatus();
  if (prep && !prep.finishedAt) return progress(prep, request.url);

  let data;
  try {
    data = await loadSiteData();
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
  const { papers, taxonomy, concepts, guides } = data;
  if (!papers.length) return NextResponse.json({ error: "Não há exames concluídos" }, { status: 404 });
  // Many images without a cached WebP would keep the download waiting for many minutes before its first byte:
  // encode them in the background and answer with a page that refreshes until they are ready.
  // One source per shipped image (the site names images by content, so a repeated image ships once): counting the
  // repeats would re-prepare them on every export, since the cache prune drops what the export does not ship.
  const sources: string[] = [];
  const shippedImages = new Set<string>();
  for (const f of papers.flatMap((p) => p.versions.flatMap((e) => [...e.assets.values()]))) {
    if (!/\.(png|jpe?g)$/i.test(f)) continue;
    const name = mediaName(f);
    if (!shippedImages.has(name)) { shippedImages.add(name); sources.push(f); }
  }
  if (uncachedImages(sources).length > PREPARE_ABOVE) return progress(prepareImages(sources), request.url);
  let files;
  let identity;
  // Bom Aluno (docs/bom-aluno/): ?bomaluno=1 / BOM_ALUNO=1 turn it on, ?bomaluno=0 leaves it out. Without either, the
  // export keeps what the last confirmed one had: the app's button must not try to take a published treino/ down.
  const asked = params.get("bomaluno");
  const bomAluno = asked === "1" || (asked !== "0" && (process.env.BOM_ALUNO === "1" || bomAlunoPublished(readBaseline())));
  try {
    // Item ids and frozen anchors (data/bom-aluno/): a published #pergunta-N keeps opening the same question.
    identity = loadIdentity();
    files = buildSite(papers, taxonomy, {
      base, origin, concepts, guides, identity, bomAluno,
      // The site's AdSense account (already in _inc/rodape.php); a slot id turns the reserved ad spaces into ad units.
      adClient: "ca-pub-9617133401675015", adSlot: process.env.EXPORT_ADSENSE_SLOT || undefined,
    });
  } catch (e) {
    // e.g. a guide whose example question left its topic page
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
  if (bomAluno) {
    try {
      const ba = bomAlunoFiles(papers, taxonomy, identity, { base, programs: await catalogPrograms(dataDir()), numericRules: await catalogNumericRules(dataDir()), qualityExclusions: activeExclusions() });
      files.push(...ba.files);
      for (const w of ba.report.warnings) console.warn("[site-export] bom aluno:", w);
      console.log("[site-export] bom aluno:", JSON.stringify(ba.report));
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    }
  }
  const ids = identity.finish();
  console.log(`[site-export] itens: ${ids.added} novos, ${ids.retired} retirados, ${ids.ambiguous} ambíguos`);
  // Audit before zipping: broken links, canonicals, sitemap, lost URLs. ?force=1 exports anyway.
  const manifest = auditSite(files, papers, base, origin);
  // A question that took another's content under its id: its frozen anchor would open the wrong item.
  manifest.errors.push(...identity.swaps.map((x) => `troca de conteúdo: ${x}`));
  if (identity.lostAnchors.length) manifest.warnings.push(`${identity.lostAnchors.length} fragmento(s) publicado(s) deixam de abrir uma pergunta (item retirado da página; ex.: ${identity.lostAnchors.slice(0, 3).join("; ")})`);
  if (identity.unmigratedPages.length) manifest.warnings.push(`${identity.unmigratedPages.length} página(s) do livro de âncoras ainda por caminho, sem correspondência nesta construção (página retirada ou renomeada antes da migração: confirmar; ex.: ${identity.unmigratedPages.slice(0, 3).join("; ")})`);
  if (identity.changed.length) manifest.warnings.push(`${identity.changed.length} item(ns) mudaram de conteúdo desde a última exportação (ex.: ${identity.changed.slice(0, 3).join("; ")})`);
  console.log(`[site-export] auditoria: ${manifest.errors.length} erros, ${manifest.warnings.length} avisos`, manifest.counts);
  if (manifest.errors.length && params.get("force") !== "1") {
    return report(manifest, request.url);
  }
  // Packed format (packed.ts): pages stored compressed and printed by _app/page.php, byte-identical to the static
  // ones. ?formato=estatico ships the old static index.php pages (fallback and rollback).
  const packedFormat = params.get("formato") !== "estatico";
  if (packedFormat) {
    const packed = packSite(files, base);
    const problems = verifyPacked(files, packed.files, base);
    if (problems.length) {
      console.error("[site-export] páginas comprimidas com problemas:", problems.slice(0, 20));
      return NextResponse.json({ error: `As páginas comprimidas não batem certo com as originais (${problems.length}): ${problems.slice(0, 5).join("; ")}` }, { status: 500 });
    }
    files = packed.files as SiteFile[];
    manifest.format = { name: "comprimido", version: PACK_FORMAT, packed: packed.packed, static: packed.kept };
    console.log(`[site-export] formato comprimido: ${packed.packed} páginas verificadas${packed.kept.length ? `, ${packed.kept.length} ficaram estáticas` : ""}`);
  } else {
    manifest.format = { name: "estatico", version: 0, packed: 0, static: [] };
  }
  files.push({ name: "_inc/export-manifest.json", content: JSON.stringify(manifest, null, 1) });
  const onlyChanges = params.get("mode") === "alteracoes";
  const images = await convertImages(files.filter((f) => f.webp && f.file).map((f) => f.file!));
  // The export covers every completed exam, so cached images it did not use are orphans.
  const pruned = pruneCache(images.values());
  if (pruned.removed) console.log(`[site-export] cache: ${pruned.removed} imagens órfãs apagadas (${(pruned.bytes / 1e6).toFixed(1)} MB)`);
  const hashes = fileHashes(files);
  // An image whose conversion failed ships as the original: never record it as sent, so a later export retries it.
  for (const f of files) if (f.webp && f.file && images.get(f.file) === f.file) hashes[f.name] = `falhou:${manifest.generatedAt}`;
  // Old image layout (media/<exam>/<file>.webp): an older baseline has no fingerprints, so its names are derived.
  const legacy = papers.flatMap((p) => p.versions.flatMap((e) => [...e.assets.keys()].map((rel) => `media/${e.key}/${webpName(rel)}`)));
  const diff = diffFiles(hashes, readBaseline(), base, legacy);
  const changedSet = new Set(diff.changed);
  const ship = onlyChanges ? files.filter((f) => changedSet.has(f.name) || f.name === "_inc/export-manifest.json") : files;
  const token = crypto.randomBytes(16).toString("hex");
  // Always shipped, even empty: they replace any list or script left on the server by an earlier export.
  ship.push({ name: "_apagar.txt", content: diff.removed.map((n) => n + "\n").join("") }, { name: "_aplicar.php", content: deleteScript(token) });
  // This export replaces any earlier one still waiting for confirmation (that one may not be what goes to the server).
  clearPending();

  // Images are already compressed: storing them avoids re-deflating ~100 MB for nothing.
  const archive = archiver("zip", { zlib: { level: 6 } });
  archive.on("warning", (err) => console.warn("[site-export] zip:", err));
  archive.on("error", (err) => console.error("[site-export] zip falhou:", err));
  const root = base.replace(/^\/|\/$/g, "") || "site";
  // Instructions next to the site folder (not inside it, so they are not uploaded: they carry the delete key).
  archive.append(instructions(root, origin, base, onlyChanges, ship.length, diff, token, packedFormat), { name: "INSTRUCOES-envio.txt" });
  for (const f of ship) {
    const name = `${root}/${f.name}`;
    if (f.webp && f.file) archive.file(images.get(f.file) || f.file, { name, store: true } as archiver.ZipEntryData);
    else if (f.file) archive.file(f.file, { name });
    // Packed pages are gzip already: stored, not deflated again.
    else archive.append(f.content ?? "", { name, store: Buffer.isBuffer(f.content) } as archiver.EntryData);
  }
  // Kept as pending once the ZIP was fully written; it becomes the next export's baseline when the user confirms
  // it reached the server (POST /api/exams/export-site/confirm).
  // Also for an export forced past errors: it is what the server will have.
  // The anchors the ZIP carries are kept with it, so the next export numbers from them.
  archive.on("end", () => { savePending(manifest, hashes, diff.removed); saveIdentity(identity); });
  void archive.finalize();

  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return new NextResponse(Readable.toWeb(archive) as unknown as ReadableStream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="ExerciciosExames_${stamp}${onlyChanges ? "_alteracoes" : ""}.zip"`,
      "Cache-Control": "no-store",
    },
  });
}

function instructions(root: string, origin: string, base: string, onlyChanges: boolean, count: number, diff: { changed: string[]; removed: string[]; full: boolean }, token: string, packedFormat: boolean): string {
  const site = origin.replace(/\/$/, "") + base;
  const lines = [
    onlyChanges ? (diff.full ? "Exportação de alterações: ainda não havia uma exportação confirmada com impressões digitais, por isso vai o site inteiro." : `Exportação só com alterações: ${diff.changed.length} ficheiro(s) novo(s) ou alterado(s).`) : "Exportação completa do site.",
    packedFormat
      ? "Formato comprimido: cada página tem um index.php de uma linha e o HTML comprimido em _app/p/ (lido por _app/page.php)."
      : "Formato estático (antigo): cada index.php tem a página inteira. Serve de alternativa e para voltar atrás.",
    "",
    `1. Envia o conteúdo da pasta "${root}/" deste ZIP para ${site} no servidor, substituindo os ficheiros que já lá estão.`,
    "   O mais seguro é enviar o ZIP pelo Gestor de Ficheiros do cPanel e usar \"Extrair\" lá: enquanto os ficheiros",
    "   chegam, uma página sem a sua parte comprimida responde \"temporariamente indisponível\" (503), nunca meia página.",
  ];
  if (diff.removed.length) {
    lines.push(
      `2. Há ${diff.removed.length} ficheiro(s) que deixaram de existir (lista em ${root}/_apagar.txt).`,
      `   Depois do envio, abre este endereço uma vez: apaga-os${packedFormat ? ", verifica todas as páginas comprimidas e confirma que _app/ está fechado à web" : ""}`,
      `   (o script apaga-se a si próprio no fim):`,
      `   ${site}_aplicar.php?t=${token}`,
      "   Não partilhes este endereço.",
    );
  } else {
    lines.push(
      `2. Nada a apagar no servidor.${packedFormat ? " Abre mesmo assim este endereço uma vez: verifica todas as páginas comprimidas e o bloqueio de _app/" : " Podes abrir este endereço só para o script se apagar"}`,
      `   (o script apaga-se a si próprio no fim): ${site}_aplicar.php?t=${token}`,
    );
  }
  if (packedFormat) lines.push(`   Deve responder "Páginas verificadas: N. Com problemas: 0." e "Acesso direto a …: bloqueado" para cada pasta fechada.`);
  lines.push(
    "",
    "Para voltar atrás: faz uma exportação COMPLETA (abre http://localhost:3000/api/exams/export-site na aplicação, ou",
    "/api/exams/export-site?formato=estatico para as páginas estáticas), envia-a, abre o _aplicar.php dela e confirma o",
    "envio. Não uses um ZIP de \"Exportar site (alterações)\" para voltar atrás: só tem parte do site, e reenviar um ZIP antigo não",
    "muda a referência da aplicação.",
    "",
    `3. Na aplicação, carrega em "Confirmar envio do site": esta exportação passa a ser a referência da próxima exportação de alterações.`,
    "   Se não abriste o _aplicar.php, diz que não quando a aplicação perguntar: os ficheiros a apagar voltam na próxima exportação.",
    "   Se o envio falhar, não confirmes: a próxima exportação de alterações volta a incluir estes ficheiros.",
    "",
    `Ficheiros no ZIP: ${count}.`,
  );
  return lines.join("\n") + "\n";
}
