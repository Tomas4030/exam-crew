// Lista as perguntas do treino com opções de rótulos romanos e letras (correspondências, escolha por espaço, listas
// numeradas, completar com palavras) que ficaram como resposta escrita com autoavaliação. São candidatas a correção no
// motor de extração. Só lê o catálogo gerado; não reprocessa exames nem chama serviços externos.
//
// Uso: node scripts/bom-aluno/escolha-como-escrita.mjs <site>/exercicios/_app/bomaluno <saída sem extensão>
// Escreve <saída>.md (tabela legível) e <saída>.csv (para o motor de extração).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const [app, outBase] = process.argv.slice(2);
if (!app || !outBase) {
  console.error("uso: escolha-como-escrita.mjs <pasta _app/bomaluno> <saída sem extensão>");
  process.exit(2);
}

const ROM = /^[IVX]+$/;
const LET = /^[A-Za-z]$/;
const COMP = /^(?:[IVX]+(?:\s*[-–.]\s*|\s+)[A-Za-z]|[A-Za-z](?:\s*[-–.]\s*|\s+)[IVX]+)$/;
// critério da contagem da terceira auditoria: um rótulo que começa por numeração romana e acaba numa letra
// (apanha «II-A», mas também «VI» e palavras como «VIE»; a classificação abaixo separa os casos)
const LOOSE = /^[IVX]+\s*[-.)]?\s*[A-Za-z]$/;

const DASH = "[–—\\-‑→]";
const KEY = {
  // «A – II», «A — III», «a – VI», «A → V», «1–IV», «I - c-1», «I. C», «(I) – (b)»
  correspondencia: new RegExp(`\\b[A-Ha-h1-9]\\s*${DASH}\\s*[IVX]+\\b|\\(?\\b[IVX]+\\)?\\s*(?:${DASH}|\\.)\\s*\\(?[A-Ha-h1-9]\\b`, "g"),
  // «I → c)», «II – a)», «I: b»
  composto: /\b[IVX]+\s*(?:→|->|–|—|-|:|=)\s*\(?[a-hA-H]\)?/g,
  // «a) amie; b) union»
  palavras: /\b[a-h]\)\s*[^\s;,.]+/g,
};
// «Chave : B; D; E.», «Chave : 4; 5; 1; 2; 3.»
const KEY_LIST = /chave\s*:\s*[A-H1-9]\b(?:\s*[;,]\s*[A-H1-9]\b)+/i;
// uma só letra entre parênteses perto do início: «— 18. (C)», «Item 6. – (C)»
const KEY_ONE = /^.{0,90}?\(\s*[A-H]\s*\)/;
// critérios próprios de uma resposta escrita: nestas a classificação como escrita pode estar certa
const WRITTEN = /composição|tópicos de resposta|plano prévio|pretende verificar|deve apresentar|são contemplados|apresenta corretamente todas|justifica/i;

const TIPO = {
  correspondencia: "Correspondência",
  misturadas: "Opções de várias alíneas juntas",
  romanos: "Só a numeração romana",
  composto: "Escolha por espaço (rótulos compostos)",
  palavras: "Completar com lista de palavras",
};
const MOTIVO = {
  correspondencia: "Correspondência entre letras e números romanos que ficou como resposta escrita com autoavaliação; devia ser uma escolha por letra.",
  misturadas: "Rótulos repetidos: as opções de várias alíneas ficaram numa só lista e a pergunta ficou como resposta escrita com autoavaliação.",
  romanos: "Só ficou a lista numerada (I, II, III…), sem as letras ou alternativas a associar; ficou como resposta escrita com autoavaliação.",
  composto: "Escolha por espaço (I-A, II-B…) que ficou como resposta escrita com autoavaliação; devia ser uma escolha por espaço.",
  palavras: "Completar o texto com uma lista de palavras que ficou como resposta escrita com autoavaliação; devia ser uma escolha por espaço.",
};
const INDICIO = {
  chave: "chave no critério",
  letra: "chave de uma letra",
  escrita: "critério de resposta escrita",
  nada: "sem chave no critério",
};

function text(html) { return String(html || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim(); }
function kindOf(labels) {
  if (labels.some((l) => COMP.test(l))) return "composto";
  const isLet = (l) => LET.test(l) && !ROM.test(l); // «I», «V» e «X» sozinhos contam como numeração romana
  const hasRom = labels.some((l) => ROM.test(l)), hasLet = labels.some(isLet);
  if (hasRom && !hasLet && labels.every((l) => ROM.test(l) || /^\d+$/.test(l))) return "romanos";
  if (hasRom && hasLet) {
    const lets = labels.filter(isLet);
    return new Set(lets).size < lets.length ? "misturadas" : "correspondencia";
  }
  return "palavras";
}
function indicioOf(kind, crit) {
  const rx = KEY[kind === "misturadas" || kind === "romanos" ? "correspondencia" : kind];
  if ((crit.match(rx) || []).length >= 2 || KEY_LIST.test(crit)) return INDICIO.chave;
  if (KEY_ONE.test(crit)) return INDICIO.letra;
  if (WRITTEN.test(crit)) return INDICIO.escrita;
  return INDICIO.nada;
}

const cat = JSON.parse(fs.readFileSync(path.join(app, "catalogo.json"), "utf8"));
const subjects = (cat.subjects || []).slice().sort((a, b) => b.id.length - a.id.length);
const subjectOf = (file) => subjects.find((s) => file === s.id || file.startsWith(s.id + "-")) || null;

const rows = [];
const dir = path.join(app, "provas");
for (const f of fs.readdirSync(dir).sort()) {
  const j = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f))).toString("utf8"));
  for (const it of Object.values(j.items || {})) {
    if (it.eval !== "self") continue;
    const opts = it.ui && Array.isArray(it.ui.options) ? it.ui.options : [];
    const labels = opts.map((o) => String(o.l || "").trim());
    if (!labels.some((l) => LOOSE.test(l))) continue;
    const kind = kindOf(labels);
    const s = subjectOf(it.file || f.replace(/\.json\.gz$/, ""));
    const plabel = (j.paper && j.paper.label) || "";
    const m = /^.*?\b(\d{4}),\s*(.+)$/.exec(plabel);
    rows.push({
      disciplina: s ? s.name : it.file,
      ano_escolar: it.grade || (s && s.grade) || "",
      codigo: it.code || (s && s.code) || "",
      ano: it.year || "",
      fase: m ? m[2] : it.phase || "",
      prova: (j.paper && j.paper.kind) || it.kind || "",
      pergunta: it.label || it.number || "",
      id: it.id,
      tipo: TIPO[kind],
      indicio: indicioOf(kind, text(it.criterionHtml)),
      rotulos: labels.join(" "),
      motivo: MOTIVO[kind],
      endereco: it.anchor || "",
    });
  }
}
const num = (x) => { const n = parseInt(String(x).replace(/\D+/g, ""), 10); return Number.isFinite(n) ? n : 0; };
rows.sort((a, b) => a.disciplina.localeCompare(b.disciplina, "pt") || num(a.ano_escolar) - num(b.ano_escolar) || a.ano.localeCompare(b.ano) || a.fase.localeCompare(b.fase, "pt") || a.pergunta.localeCompare(b.pergunta, "pt", { numeric: true }));

// CSV (separador ;, para abrir no Excel em português)
const cols = ["disciplina", "ano_escolar", "codigo", "ano", "fase", "prova", "pergunta", "id", "tipo", "indicio", "rotulos", "motivo", "endereco"];
const csvCell = (v) => { const s = String(v ?? ""); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
fs.writeFileSync(outBase + ".csv", "﻿" + [cols.join(";")].concat(rows.map((r) => cols.map((c) => csvCell(r[c])).join(";"))).join("\r\n") + "\r\n");

// Markdown
const count = (key) => rows.reduce((o, r) => { o[r[key]] = (o[r[key]] || 0) + 1; return o; }, {});
const byType = count("tipo"), bySubj = count("disciplina"), byInd = count("indicio");
const sorted = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]);
const md = [];
md.push("# Perguntas de escolha que ficaram como resposta escrita");
md.push("");
md.push(`Lista gerada por \`scripts/bom-aluno/escolha-como-escrita.mjs\` a partir do catálogo do treino da construção local (versão do catálogo ${cat.catalogVersion || "?"}). Serve para corrigir o motor de extração. Não houve reprocessamento.`);
md.push("");
md.push(`São ${rows.length} perguntas cujas opções extraídas misturam numeração romana com letras ou palavras e que o treino mostra como resposta escrita com autoavaliação. O aluno não tem correção automática nelas. São candidatas: a coluna «Indício» diz o que o critério mostra.`);
md.push("");
md.push(`Correção ao relatório da terceira auditoria: estas ${rows.length} perguntas foram descritas como de «rótulos compostos (I-A, II-B…)». Só ${byType[TIPO.composto] || 0} são desse tipo. As restantes são correspondências, listas numeradas, opções de várias alíneas juntas e listas de palavras, que a primeira contagem apanhou com o mesmo critério.`);
md.push("");
md.push("| Tipo | Perguntas |");
md.push("|---|---|");
for (const [k, v] of sorted(byType)) md.push(`| ${k} | ${v} |`);
md.push("");
md.push("| Indício no critério | Perguntas | O que significa |");
md.push("|---|---|---|");
const IND_TXT = {
  [INDICIO.chave]: "a chave (pares ou lista) está no texto do critério; pode dar para corrigir sem nova extração",
  [INDICIO.letra]: "o critério dá uma só letra: é uma escolha múltipla simples cujas alternativas ficaram misturadas com as afirmações",
  [INDICIO.escrita]: "o critério é de resposta escrita; a classificação como escrita pode estar certa, confirmar no PDF",
  [INDICIO.nada]: "não se encontrou a chave no critério; voltar ao PDF",
};
for (const [k, v] of sorted(byInd)) md.push(`| ${k} | ${v} | ${IND_TXT[k] || ""} |`);
md.push("");
md.push("Por disciplina: " + sorted(bySubj).map(([k, v]) => `${k} ${v}`).join(", ") + ".");
md.push("");
md.push("A coluna «Rótulos» mostra as opções como ficaram na extração. A versão para importar está em `" + path.basename(outBase) + ".csv`, com o motivo completo de cada pergunta.");
md.push("");
md.push("| # | Disciplina | Ano esc. | Código | Ano | Fase | Pergunta | ID | Tipo | Indício | Rótulos | Página |");
md.push("|---|---|---|---|---|---|---|---|---|---|---|---|");
const mdCell = (v) => String(v ?? "").replace(/\|/g, "\\|");
rows.forEach((r, i) => md.push(`| ${i + 1} | ${mdCell(r.disciplina)} | ${r.ano_escolar}.º | ${r.codigo} | ${r.ano} | ${mdCell(r.fase)} | ${mdCell(r.pergunta)} | \`${r.id}\` | ${r.tipo} | ${r.indicio} | ${mdCell(r.rotulos)} | ${r.endereco ? "`" + r.endereco + "`" : ""} |`));
md.push("");
md.push("Motivo por tipo:");
md.push("");
for (const k of Object.keys(TIPO)) if (byType[TIPO[k]]) md.push(`- ${TIPO[k]}: ${MOTIVO[k]}`);
md.push("");
fs.writeFileSync(outBase + ".md", md.join("\n"));
console.log(`${rows.length} perguntas; tipos ${JSON.stringify(byType)}; indícios ${JSON.stringify(byInd)}`);
