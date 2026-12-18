// Bom Aluno · importa os conteúdos oficiais propostos (docs/bom-aluno/oficial/<ano>/*.json) para uma pasta de dados do
// ExamCrew, como «mapeamento_em_revisao» (contrato C5/C19). Nunca valida: nenhum estado «treino_validado» ou
// «simulacao_validada» é escrito por este script (a validação é uma decisão do responsável, no ExamCrew).
//
//   node --import ./scripts/bom-aluno/register.mjs scripts/bom-aluno/oficial-importar.mjs --data <pasta> [--ano 2027]
//        [--codigo 623,715] [--dry-run] [--substituir] [--by <quem>]
//
// - `--data` é obrigatório e não pode ficar dentro de `data/` do repositório (só pastas de ensaio ou de trabalho).
// - Por programa: cria o registo se faltar (semente em revisão), regista a fonte oficial (URL, entidade, sha256, página
//   de origem, excerto) e grava o mapeamento com `saveMapping` (temas elegíveis e excluídos com o motivo, duração,
//   tolerância, materiais, notas). A estrutura da simulação não é escrita (os documentos oficiais não a trazem).
// - Salta (e diz porquê) um programa já validado, ou cujo mapeamento já foi mexido por outra pessoa, salvo `--substituir`.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : def;
};
const flag = (name) => args.includes(`--${name}`);

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const dataArg = opt("data");
if (!dataArg) {
  console.error("uso: oficial-importar.mjs --data <pasta> [--ano 2027] [--codigo 623,715] [--dry-run] [--substituir] [--by <quem>]");
  process.exit(2);
}
const dataDir = path.resolve(dataArg);
const inside = (a, d) => {
  const r = path.relative(path.resolve(d).toLowerCase(), a.toLowerCase());
  return r === "" || (!r.startsWith("..") && !path.isAbsolute(r));
};
if (inside(dataDir, path.join(repo, "data"))) {
  console.error("Recusado: a pasta de dados não pode ficar dentro de data/ do repositório. Usa uma pasta de ensaio ou de trabalho.");
  process.exit(2);
}
if (inside(dataDir, path.join(repo, "src")) || inside(dataDir, path.join(repo, "docs"))) {
  console.error("Recusado: a pasta de dados não pode ficar dentro de src/ nem de docs/.");
  process.exit(2);
}
const by = opt("by", "oficial-importar");
const dry = flag("dry-run");
const replace = flag("substituir");
const onlyCodes = opt("codigo") ? new Set(opt("codigo").split(",").map((s) => s.trim())) : null;

const root = path.join(repo, "docs", "bom-aluno", "oficial");
const years = opt("ano") ? [opt("ano")] : fs.existsSync(root) ? fs.readdirSync(root).filter((d) => /^\d{4}$/.test(d)).sort() : [];
if (!years.length) {
  console.error("Não há ficheiros em docs/bom-aluno/oficial/<ano>/.");
  process.exit(2);
}

const prog = await import(pathToFileURL(path.join(repo, "src", "lib", "bomAluno", "program.ts")).href);
const { readProgram, seedPrograms, observeSource, saveMapping, isValidated } = prog;

function check(j, file) {
  const errs = [];
  if (j.esquema !== "bom-aluno/oficial/1") errs.push("esquema desconhecido");
  if (j.estado !== "proposta_nao_aprovada") errs.push("o ficheiro tem de estar em «proposta_nao_aprovada»");
  if (!/^\d{3}$/.test(String(j.codigo))) errs.push("código inválido");
  if (!Number.isInteger(j.ano)) errs.push("ano inválido");
  const f = (j.fontes || []).find((x) => x.papel === "informacao_prova");
  if (!f || !/^https:\/\//.test(f.url) || !/^[0-9a-f]{64}$/.test(f.sha256 || "")) errs.push("falta a fonte oficial com URL e sha256");
  if (!j.correspondencia || !Array.isArray(j.correspondencia.temasElegiveis) || !Array.isArray(j.correspondencia.temasExcluidos)) errs.push("falta a correspondência");
  if (j.simulation) errs.push("este script não importa estruturas de simulação (têm de ser validadas por uma pessoa)");
  if (errs.length) throw new Error(`${path.basename(file)}: ${errs.join("; ")}`);
}

const sourceLine = (f) => `Fonte: ${f.url} (sha256 ${f.sha256}), consultada em ${f.dataConsulta}.`;
const results = [];
let failures = 0;

for (const year of years) {
  const dir = path.join(root, year);
  if (!fs.existsSync(dir)) {
    console.error(`Falta ${path.relative(repo, dir)}.`);
    failures++;
    continue;
  }
  for (const file of fs.readdirSync(dir).filter((n) => /^\d{3}\.json$/.test(n)).sort()) {
    const code = file.slice(0, 3);
    if (onlyCodes && !onlyCodes.has(code)) continue;
    const row = { year, code, action: "", eligible: 0, excluded: 0, status: "" };
    try {
      const j = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
      check(j, file);
      if (String(j.ano) !== year || j.codigo !== code) throw new Error(`${file}: ano/código do ficheiro não coincidem com o conteúdo`);
      const src = j.fontes.find((x) => x.papel === "informacao_prova");
      const geral = j.fontes.find((x) => x.papel === "informacao_prova_geral");
      const el = j.correspondencia.temasElegiveis.map((t) => t.id);
      const ex = j.correspondencia.temasExcluidos.map((t) => ({ id: t.id, reason: t.motivo || t.porque }));
      row.eligible = el.length;
      row.excluded = ex.length;

      const prev = await readProgram(dataDir, Number(year), code);
      if (prev && isValidated(prev.status)) {
        row.action = "saltado: o programa já está validado (reabrir no ExamCrew antes de reimportar)";
        row.status = prev.status;
        results.push(row);
        continue;
      }
      const touched = prev && prev.history.some((h) => h.action === "mapeamento_guardado" && h.by !== by);
      if (prev && touched && !replace) {
        row.action = "saltado: o mapeamento já foi alterado por outra pessoa (usar --substituir para o repor)";
        row.status = prev.status;
        results.push(row);
        continue;
      }
      if (dry) {
        row.action = prev ? "importaria sobre o registo existente" : "criaria o registo e importaria";
        row.status = prev ? prev.status : "mapeamento_em_revisao";
        results.push(row);
        continue;
      }

      if (!prev) await seedPrograms(dataDir, by, undefined, { year: Number(year), codes: [code] });
      const excerpt = j.duracao?.excerto || `${j.prova?.nome} (${code}), ${year}`;
      await observeSource(
        dataDir,
        Number(year),
        code,
        {
          url: src.url,
          entity: src.entidade,
          page: geral ? geral.url : null,
          excerpt,
          sha256: src.sha256,
          etag: src.cabecalhosHttp?.etag ?? null,
          lastModified: src.cabecalhosHttp?.lastModified ?? null,
          fetchedAt: `${src.dataConsulta}T00:00:00.000Z`,
        },
        { by },
      );
      const alt = j.estrutura?.escolhaDeAlternativas;
      const structure = {
        notes: [j.importar?.notas, sourceLine(src), geral ? sourceLine(geral) : ""].filter(Boolean).join(" "),
        ...(alt && alt.estado === "descrita no documento"
          ? { alternatives: [{ tipo: alt.tipo, itens: alt.itens, oAlunoResponde: alt.oAlunoResponde, temas: alt.temas }] }
          : {}),
      };
      const rec = await saveMapping(dataDir, Number(year), code, {
        by,
        eligibleTopics: el,
        excludedTopics: ex,
        structure,
        duration: j.importar?.duration ?? null,
        tolerance: j.importar?.tolerance ?? null,
        materials: j.importar?.materials ?? [],
        note: `Importado de docs/bom-aluno/oficial/${year}/${file}: proposta com evidência, por validar pelo responsável.`,
      });
      if (isValidated(rec.status)) throw new Error("estado validado inesperado (o script nunca valida)");
      row.action = prev ? "atualizado" : "criado";
      row.status = rec.status;
      results.push(row);
    } catch (e) {
      failures++;
      row.action = `ERRO: ${e instanceof Error ? e.message : String(e)}`;
      results.push(row);
    }
  }
}

console.log(`${dry ? "[ensaio sem escrita] " : ""}Pasta de dados: ${dataDir}`);
for (const r of results) console.log(`${r.year}/${r.code}\t${r.status || "-"}\telegíveis ${r.eligible}\texcluídos ${r.excluded}\t${r.action}`);
console.log(`${results.length} programa(s); ${failures} erro(s). Nada foi validado.`);
process.exit(failures ? 1 : 0);
