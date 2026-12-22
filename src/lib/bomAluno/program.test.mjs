import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { approvedPrograms, listPrograms, readProgram, saveMapping, seedPrograms, transitionProgram, writeJsonAtomic } from "./program.ts";
import { extractCandidatesFromHtml, extractCandidatesFromSitemap, identifyDocument, pdfTextBestEffort, runDiscovery } from "./programDiscovery.ts";

const FX = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const fx = (n) => readFileSync(path.join(FX, n));
const P = "https://eduqa.pt/wp-content/uploads";
const U623 = `${P}/2026/11/IP-EX-HistA623-2027.pdf`;
const U715 = `${P}/2026/11/IP-EX-FQA715-2027.pdf`;
const URET = `${P}/2026/12/retificacao-IP-EX-HistA623-2027.pdf`;

async function tmp() {
  // Sempre uma pasta temporária (BA_DATA_DIR), nunca data/.
  const dir = await mkdtemp(path.join(os.tmpdir(), "ba-prog-"));
  process.env.BA_DATA_DIR = dir;
  return dir;
}

/** Transporte falso: serve só fixtures locais, sem rede. */
function fakeFetcher(state) {
  const calls = [];
  const f = async (url, validators) => {
    calls.push({ url, validators });
    if (state.notModified?.has(url)) return { status: 304, notModified: true };
    const body = state.files[url];
    if (!body) throw new Error(`404 ${url}`);
    return { status: 200, notModified: false, body, etag: state.etag?.[url], lastModified: state.lm?.[url] };
  };
  f.calls = calls;
  return f;
}
const baseFiles = () => ({
  "https://eduqa.pt/": fx("eduqa-pagina.html"),
  [U623]: fx("IP-EX-HistA623-2027.txt"),
  [U715]: fx("IP-EX-FQA715-2027.txt"),
  [URET]: fx("retificacao-IP-EX-HistA623-2027.txt"),
  [`${P}/2026/12/horario-exames.pdf`]: Buffer.from("x"),
});

test("1. descoberta encontra IP 623 e 715 de 2027 e uma retificação (fixtures)", async () => {
  const dir = await tmp();
  try {
    const f = fakeFetcher({ files: baseFiles(), etag: { [U623]: '"a"' } });
    const rep = await runDiscovery(dir, { sources: ["https://eduqa.pt/"], fetcher: f });
    assert.equal(rep.errors.length, 0);
    assert.equal(rep.candidates, 4, "o calendário não é IP; o domínio externo é recusado");
    assert.equal(rep.entries.find((e) => e.url.includes("example.org")).outcome, "ignorado");
    const r623 = await readProgram(dir, 2027, "623");
    const r715 = await readProgram(dir, 2027, "715");
    assert.ok(r623 && r715);
    assert.equal(r715.status, "documento_encontrado");
    assert.equal(r623.source.url, U623);
    assert.equal(r623.source.entity, "EduQA");
    assert.equal(r623.source.page, "https://eduqa.pt/");
    assert.match(r623.source.sha256, /^[0-9a-f]{64}$/);
    assert.match(r623.source.excerpt, /Informação-Prova/);
    assert.equal(r623.source.etag, '"a"');
    assert.equal(r623.retifications.length, 1);
    assert.equal(r623.retifications[0].url, URET);
    assert.equal(r623.history.at(-1).action, "retificacao_detetada");
    assert.equal(r623.status, "mapeamento_em_revisao", "a retificação pede nova revisão");
    assert.deepEqual((await listPrograms(dir)).map((p) => p.code), ["623", "715"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("1b. mesmo URL, conteúdo diferente: volta a mapeamento_em_revisao, guarda diff e preserva a versão aprovada", async () => {
  const dir = await tmp();
  try {
    const files = baseFiles();
    await runDiscovery(dir, { sources: ["https://eduqa.pt/"], fetcher: fakeFetcher({ files }) });
    const before = await readProgram(dir, 2027, "623");
    await saveMapping(dir, 2027, "623", { by: "responsavel", eligibleTopics: ["t1", "t2"] });
    const ok = await transitionProgram(dir, 2027, "623", { to: "treino_validado", by: "responsavel" });
    assert.equal(ok.status, "treino_validado");
    assert.equal(ok.approvedBy, "responsavel");
    assert.deepEqual(Object.keys(await approvedPrograms(dir)), ["623"]);

    // Sem alteração: nada muda.
    const same = await runDiscovery(dir, { sources: ["https://eduqa.pt/"], fetcher: fakeFetcher({ files }) });
    assert.ok(same.entries.every((e) => ["unchanged", "retification_known", "ignorado"].includes(e.outcome)), JSON.stringify(same.entries));
    assert.equal((await readProgram(dir, 2027, "623")).status, "treino_validado");

    // 304 não é alteração.
    const nm = await runDiscovery(dir, { sources: ["https://eduqa.pt/"], fetcher: fakeFetcher({ files, notModified: new Set([U623]) }) });
    assert.equal(nm.entries.find((e) => e.url === U623).outcome, "sem_alteracao");

    // O mesmo URL passa a servir outro conteúdo.
    files[U623] = fx("IP-EX-HistA623-2027.v2.txt");
    const rep = await runDiscovery(dir, { sources: ["https://eduqa.pt/"], fetcher: fakeFetcher({ files, etag: { [U623]: '"b"' } }) });
    assert.equal(rep.entries.find((e) => e.url === U623).outcome, "changed");
    const after = await readProgram(dir, 2027, "623");
    assert.equal(after.status, "mapeamento_em_revisao");
    assert.equal(after.source.url, before.source.url);
    assert.notEqual(after.source.sha256, before.source.sha256);
    assert.equal(after.approvedBy, "responsavel", "a aprovação anterior fica registada no registo");
    const last = after.history.at(-1);
    assert.equal(last.action, "alteracao_detetada");
    assert.equal(last.from, "treino_validado");
    assert.ok(last.diff.added.some((l) => l.includes("150 minutos")));
    assert.ok(last.diff.removed.some((l) => l.includes("120 minutos")));
    assert.ok(last.diff.fields["source.sha256"]);

    // A versão aprovada anterior continua guardada, identificada pelo ano, com o sha antigo.
    const files27 = await readdir(path.join(dir, "programa", "2027"));
    assert.ok(files27.includes("623.aprovado-1.json"), files27.join(","));
    assert.ok(files27.includes("623.json"));
    const snap = JSON.parse(await readFile(path.join(dir, "programa", "2027", "623.aprovado-1.json"), "utf8"));
    assert.equal(snap.status, "treino_validado");
    assert.equal(snap.source.sha256, before.source.sha256);
    // E continua a ser a que vai para a exportação até nova aprovação.
    const ap = await approvedPrograms(dir);
    assert.equal(ap["623"]["2027"].status, "treino_validado");
    assert.equal(ap["623"]["2027"].fromSnapshot, true);
    assert.equal(ap["623"]["2027"].source.sha256, before.source.sha256);
    // Texto antigo e novo conservados (conteúdo endereçado por sha).
    assert.ok(files27.filter((f) => f.startsWith("623.texto-")).length >= 2);

    // Só ETag/Last-Modified diferentes (mesmo sha): nota, sem reverter.
    await transitionProgram(dir, 2027, "623", { to: "treino_validado", by: "responsavel" });
    const lm = await runDiscovery(dir, { sources: ["https://eduqa.pt/"], fetcher: fakeFetcher({ files, etag: { [U623]: '"c"' } }) });
    assert.equal(lm.entries.find((e) => e.url === U623).outcome, "validators_only");
    assert.equal((await readProgram(dir, 2027, "623")).status, "treino_validado");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("2. approvedPrograms só devolve registos validados", async () => {
  const dir = await tmp();
  try {
    const mk = (code, status, year = 2027) => ({ code, year, subjectId: null, status, source: { url: "u", entity: "EduQA", fetchedAt: null, page: null, excerpt: "", sha256: "a".repeat(64), etag: null, lastModified: null }, eligibleTopics: ["t"], excludedTopics: [], structure: { notes: "" }, duration: null, tolerance: null, materials: [], approvedBy: null, approvedAt: null, history: [] });
    for (const [c, s] of [["100", "documento_encontrado"], ["200", "mapeamento_em_revisao"], ["300", "treino_validado"], ["400", "simulacao_validada"]]) {
      await writeJsonAtomic(path.join(dir, "programa", "2027", `${c}.json`), mk(c, s));
    }
    await writeJsonAtomic(path.join(dir, "programa", "2026", "300.json"), mk("300", "treino_validado", 2026));
    const ap = await approvedPrograms(dir);
    assert.deepEqual(Object.keys(ap).sort(), ["300", "400"]);
    assert.deepEqual(Object.keys(ap["300"]).sort(), ["2026", "2027"], "todos os anos aprovados");
    assert.equal(ap["300"]["2027"].fromSnapshot, false);
    assert.equal((await approvedPrograms(path.join(dir, "inexistente"))).constructor, Object);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("semente: 623 e 715 de 2027 em revisão, sem temas; idempotente; primeira obtenção não muda o estado", async () => {
  const dir = await tmp();
  try {
    const s = await seedPrograms(dir, "responsavel", undefined, { year: 2027 });
    assert.deepEqual(s.created.sort(), ["2027/623", "2027/715"]);
    assert.deepEqual((await seedPrograms(dir, "responsavel", undefined, { year: 2027 })).created, []);
    const r = await readProgram(dir, 2027, "715");
    assert.equal(r.status, "mapeamento_em_revisao");
    assert.deepEqual(r.eligibleTopics, []);
    assert.deepEqual(r.materials, ["constantes", "formulário", "tabela periódica"]);
    assert.equal(r.source.url, U715);
    assert.equal(r.source.sha256, null);
    assert.ok(!/%/.test(JSON.stringify(r.structure)), "sem percentagens inventadas");
    await assert.rejects(() => transitionProgram(dir, 2027, "715", { to: "treino_validado", by: "x" }), /temas elegíveis/);
    await assert.rejects(() => transitionProgram(dir, 2027, "715", { to: "simulacao_validada", by: "x" }), /não permitida/);
    assert.deepEqual(await approvedPrograms(dir), {});
    await runDiscovery(dir, { sources: ["https://eduqa.pt/"], fetcher: fakeFetcher({ files: baseFiles() }) });
    const r2 = await readProgram(dir, 2027, "715");
    assert.equal(r2.status, "mapeamento_em_revisao");
    assert.match(r2.source.sha256, /^[0-9a-f]{64}$/);
    assert.equal(r2.history.at(-1).action, "documento_obtido");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("identificação pelo texto (não pelo nome do ficheiro) e extração simples de PDF", () => {
  const t = identifyDocument(fx("ip-ficheiro-sem-codigo-no-nome.txt").toString("utf8"), null, null);
  assert.deepEqual([t.code, t.year, t.by], ["635", 2027, "texto"]);
  const c = identifyDocument(fx("IP-EX-HistA623-2027.txt").toString("utf8"), "999", 2025);
  assert.deepEqual([c.code, c.year, c.conflict], ["623", 2027, true]);
  assert.equal(identifyDocument("nada", "715", 2027).by, "url");
  const pdf = Buffer.concat([Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nstream\n"), deflateSync(Buffer.from("BT /F1 12 Tf (Informação-Prova) Tj [(Prova ) 3 (635)] TJ ET")), Buffer.from("\nendstream\nendobj\n%%EOF")]);
  assert.match(pdfTextBestEffort(pdf), /Prova 635/);
  const html = fx("eduqa-pagina.html").toString("utf8");
  const cands = extractCandidatesFromHtml(html, "https://eduqa.pt/");
  assert.equal(cands.length, 4, "623, 715, retificação e a ligação externa com padrão IP");
  assert.ok(cands.find((x) => x.url === URET).isRetification);
  assert.equal(extractCandidatesFromSitemap(fx("sitemap.xml").toString("utf8"), "https://eduqa.pt/sitemap.xml").length, 1);
});

test("sem pedidos de rede: o transporte por omissão recusa hosts não permitidos", async () => {
  // A pasta real pode já ter programas aprovados pelo responsável: conta só que não muda.
  const realPrograms = async () => {
    const dir = path.join(process.cwd(), "data", "bom-aluno", "programa");
    const names = await readdir(dir, { recursive: true }).catch(() => []);
    return Promise.all(names.sort().map(async (n) => [n, (await stat(path.join(dir, n))).mtimeMs]));
  };
  const before = await realPrograms();
  const { defaultFetcher } = await import("./programDiscovery.ts");
  await assert.rejects(() => defaultFetcher("https://example.org/x.pdf"), /Origem não autorizada/);
  await assert.rejects(() => defaultFetcher("http://eduqa.pt/x.pdf"), /Só HTTPS/);
  assert.deepEqual(await realPrograms(), before, "os programas reais não podem ser alterados pelos testes");
});

test("programa genérico por ano: catalogPrograms tem 2026 e 2027 (instantâneo) e não 2028; semente 2029; rulesVersion muda com os temas", async () => {
  const { catalogPrograms } = await import("./export.ts");
  const { rulesVersionOf } = await import("./program.ts");
  const dir = await tmp();
  try {
    const mk = (year, status, topics = ["t1"]) => ({ code: "623", year, subjectId: null, status, source: { url: "u", entity: "EduQA", fetchedAt: null, page: null, excerpt: "", sha256: "a".repeat(64), etag: null, lastModified: null }, eligibleTopics: topics, excludedTopics: [{ id: "x", reason: "r" }], structure: { notes: "" }, duration: null, tolerance: null, materials: [], approvedBy: "r", approvedAt: "2026-12-01T00:00:00.000Z", history: [] });
    await writeJsonAtomic(path.join(dir, "programa", "2026", "623.json"), mk(2026, "simulacao_validada"));
    // 2027: voltou a revisão, com instantâneo aprovado anterior
    await writeJsonAtomic(path.join(dir, "programa", "2027", "623.json"), { ...mk(2027, "mapeamento_em_revisao", ["t1", "t2"]), approvedBy: null, approvedAt: null });
    await writeJsonAtomic(path.join(dir, "programa", "2027", "623.aprovado-1.json"), mk(2027, "treino_validado"));
    // 2028: só documento
    await writeJsonAtomic(path.join(dir, "programa", "2028", "623.json"), mk(2028, "documento_encontrado"));
    const cp = await catalogPrograms(dir);
    assert.deepEqual(Object.keys(cp["623"].years).sort(), ["2026", "2027"]);
    assert.equal(cp["623"].years["2026"].fromSnapshot, false);
    assert.equal(cp["623"].years["2027"].fromSnapshot, true);
    assert.equal(cp["623"].years["2027"].status, "treino_validado");
    assert.deepEqual(cp["623"].years["2027"].excludedTopics, ["x"]);
    assert.match(cp["623"].years["2027"].rulesVersion, /^[0-9a-f]{12}$/);
    const base = mk(2027, "treino_validado");
    assert.notEqual(rulesVersionOf(base), rulesVersionOf({ ...base, eligibleTopics: ["t1", "t2"] }));
    assert.equal(rulesVersionOf(base), rulesVersionOf({ ...base, eligibleTopics: [...base.eligibleTopics] }));
    // semente genérica (nada fixo em 2027)
    const s = await seedPrograms(dir, "responsavel", undefined, { year: 2029, codes: ["623", "715", "702"] });
    assert.deepEqual(s.created.sort(), ["2029/623", "2029/702", "2029/715"]);
    const r = await readProgram(dir, 2029, "715");
    assert.match(r.source.url, /2028\/11\/IP-EX-FQA715-2029\.pdf$/);
    assert.equal(r.status, "mapeamento_em_revisao");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("descoberta segue as anotações de hiperligação de um PDF (IP-Geral) e não só páginas HTML e sitemaps", async () => {
  const { extractCandidatesFromPdf } = await import("./programDiscovery.ts");
  const GERAL = `${P}/2026/12/IP-Geral-2027.pdf`;
  const LING = `${P}/2026/11/IP-EX-Linguas-estrangeiras-2027.pdf`;
  const link = (u) => `<< /Type /Annot /Subtype /Link /A << /S /URI /URI (${u}) >> >>`;
  // Uma ligação em claro, outra num fluxo comprimido (objeto de fluxo), uma de outro domínio e uma que não é Informação-Prova.
  const geral = Buffer.concat([
    Buffer.from(`%PDF-1.7\n1 0 obj\n${link(U623)}\nendobj\n2 0 obj\n${link("https://example.org/IP-EX-Evil999-2027.pdf")}\nendobj\n3 0 obj\n${link(`${P}/2026/11/EDUQA_AvExterna_CartaSolicitacao2027.pdf`)}\nendobj\n4 0 obj\n<< /Type /ObjStm >>\nstream\n`),
    deflateSync(Buffer.from(`${link(U715)}\n${link(LING)}`)),
    Buffer.from("\nendstream\nendobj\n%%EOF"),
  ]);
  const c = extractCandidatesFromPdf(geral, GERAL);
  assert.deepEqual(c.map((x) => x.url).sort(), [LING, U623, U715, "https://example.org/IP-EX-Evil999-2027.pdf"].sort());
  assert.ok(c.every((x) => x.page === GERAL));

  const dir = await tmp();
  try {
    const files = { ...baseFiles(), [GERAL]: geral, [LING]: Buffer.from("INFORMAÇÃO-PROVA Línguas estrangeiras 2027 Códigos das provas 501; 547; 847; 517; 550; 848; 849") };
    delete files["https://eduqa.pt/"];
    const rep = await runDiscovery(dir, { sources: [GERAL], fetcher: fakeFetcher({ files }) });
    assert.equal(rep.errors.length, 0, JSON.stringify(rep.errors));
    assert.equal(rep.candidates, 4);
    assert.ok(await readProgram(dir, 2027, "623"));
    assert.ok(await readProgram(dir, 2027, "715"));
    assert.equal((await readProgram(dir, 2027, "623")).source.page, GERAL, "a página de origem é o PDF onde a ligação foi encontrada");
    assert.equal(rep.entries.filter((e) => e.url === LING).length, 7, "documento de várias provas: um registo por código listado");
    assert.equal(rep.entries.find((e) => e.url.includes("example.org")).outcome, "ignorado");
    // Um PDF indicado diretamente como fonte também é um candidato.
    const dir2 = await tmp();
    try {
      const rep2 = await runDiscovery(dir2, { sources: [U715], fetcher: fakeFetcher({ files: { [U715]: Buffer.from("%PDF-1.4\n%%EOF") } }) });
      assert.equal(rep2.candidates, 1);
      assert.ok(await readProgram(dir2, 2027, "715"));
    } finally {
      await rm(dir2, { recursive: true, force: true });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("o ano do exame não sai de datas de publicação nem de outros anos citados no texto (documentos reais de 2027)", async () => {
  // Texto de PDFs reais (extração simples, sem o título): «homologado em 2011» e «Novembro de 2026» não são o ano da prova.
  const surdos = "Prova 138 | O presente documento divulga informação relativa à prova | Programa de Português Língua Segunda para Alunos Surdos para os 10.º, 11.º e 12.º anos, homologado em 2011, e permite avaliar";
  assert.deepEqual(identifyDocument(surdos, "138", 2027), { code: "138", year: 2027, by: "texto", conflict: false });
  const nov = "Prova 706 | 1 / 1 | O presente documento divulga informação | a prova prática de duração limitada | Prova 706 Novembro de 2026";
  const r = identifyDocument(nov, "706", 2027);
  assert.equal(r.year, 2027);
  assert.equal(r.conflict, false);
  // Quando o texto diz o ano da prova, é ele que vale.
  assert.equal(identifyDocument("Informação-Prova 2027 | Prova 623", null, null).year, 2027);
  assert.equal(identifyDocument("disciplina de História A, a realizar em 2027, nomeadamente", "623", 2026).year, 2027);
  assert.equal(identifyDocument("Provas de Avaliação Externa | 2026/2027", null, null).year, 2027);
});

test("extração simples de PDF decodifica os escapes octais (acentos) das cadeias", () => {
  const pdf = Buffer.concat([Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nstream\n"), deflateSync(Buffer.from("BT [(O presente documento divulga informa\\347\\343o relativa \\340 prova de avalia\\347\\343o \\(final\\))] TJ ET")), Buffer.from("\nendstream\nendobj\n%%EOF")]);
  assert.match(pdfTextBestEffort(pdf), /informação relativa à prova de avaliação \(final\)/);
});

test("documento de várias provas (línguas estrangeiras): não se atribui à primeira prova mencionada; regista-se para cada código listado", async () => {
  const LING = `${P}/2026/11/IP-EX-Linguas-estrangeiras-2027.pdf`;
  const GERAL = `${P}/2026/12/IP-Geral-2027.pdf`;
  const texto = "INFORMAÇÃO-PROVA Línguas estrangeiras 2027 Ano de escolaridade Códigos das provas 11.º 501; 547; 847; 517; 550; 848; 849 | a realizar em 2027 | Na prova de Francês (517), opta-se pela ortografia | Na prova de Inglês (550), opta-se pela variante";
  const id = identifyDocument(texto, null, null);
  assert.equal(id.code, null);
  assert.deepEqual(id.codes, ["501", "547", "847", "517", "550", "848", "849"]);
  assert.equal(id.year, 2027);
  assert.equal(identifyDocument("Prova 623 | Códigos das provas 623", null, null).code, "623", "um só código não é multi-prova");

  const dir = await tmp();
  try {
    const link = (u) => `<< /Subtype /Link /A << /S /URI /URI (${u}) >> >>`;
    const geral = Buffer.from(`%PDF-1.7\n${link(LING)}\n%%EOF`);
    const rep = await runDiscovery(dir, { sources: [GERAL], fetcher: fakeFetcher({ files: { [GERAL]: geral, [LING]: Buffer.from(texto) } }) });
    assert.equal(rep.errors.length, 0);
    assert.deepEqual(rep.entries.map((e) => e.code).sort(), ["501", "517", "547", "550", "847", "848", "849"]);
    assert.ok(rep.entries.every((e) => e.outcome === "created"));
    const a = await readProgram(dir, 2027, "501");
    const b = await readProgram(dir, 2027, "849");
    assert.equal(a.source.sha256, b.source.sha256);
    assert.equal(a.source.url, LING);
    // Segunda corrida: nada de novo.
    const again = await runDiscovery(dir, { sources: [GERAL], fetcher: fakeFetcher({ files: { [GERAL]: geral, [LING]: Buffer.from(texto) } }) });
    assert.ok(again.entries.every((e) => e.outcome === "unchanged"), JSON.stringify(again.entries));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
