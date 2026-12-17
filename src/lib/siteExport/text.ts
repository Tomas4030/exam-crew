/**
 * Exam text for the public site: HTML escaping and the formatting of statements, options and criteria (math left for
 * MathJax, with small repairs). No imports, so the tests load it directly.
 */
export function esc(v: unknown): string {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Exam text: escaped, math left for MathJax, **bold**, paragraphs and line breaks. */
export function fmt(text: string): string {
  const parts = String(text || "")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
    .split(MATH_SPLIT);
  const html = parts.map((p, i) => {
    // "$950 … $" in an English text is two prices, not a formula: printed as text, hidden from MathJax.
    if (i % 2 && isProse(p)) return `<span class="tex2jax_ignore">${esc(p)}</span>`;
    if (i % 2) return esc(fixMath(p));
    // A "\n" written out by the extraction ("$r = 0,224$\n$y = …$"), outside formulas only: a line break.
    const t = textMath(esc(p.replace(/\\n(?=[A-ZÀ-Ý$\s(•]|$)/g, "\n")))
      .replace(/\*\*([\s\S]+?)\*\*/g, "<strong>$1</strong>");
    // A lone "$" left in the text would pair with another one further on and turn the text between into a formula:
    // hidden from MathJax, one paragraph at a time so the span never crosses a paragraph.
    const ignore = (s: string) => (s.includes("$") ? `<span class="tex2jax_ignore">${s}</span>` : s);
    return t.split(/\n{2,}/).map((para) => ignore(para.replace(/\n/g, "<br>"))).join("</p><p>");
  }).join("");
  return `<p>${html}</p>`;
}

export const MATH_SPLIT = /(\$\$[\s\S]*?\$\$|\$[^$]*\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\])/;

/** A "$…$" that is prose (prices in a text): many plain words and nothing of TeX. */
export function isProse(seg: string): boolean {
  if (!/^\$[^$]/.test(seg) || /\\|[\^_={}]/.test(seg.replace(/_{2,}/g, ""))) return false;
  return (seg.match(/\p{L}{2,}/gu) || []).length >= 8;
}

/**
 * Small repairs MathJax would otherwise show as an error: "€" (unsupported in math mode: \text{€}), a brace too many
 * or too few at the end, and an empty superscript or subscript ("n^}").
 */
export function fixMath(seg: string): string {
  const open = ["$$", "\\(", "\\[", "$"].find((d) => seg.startsWith(d));
  const close = open && { "$$": "$$", "\\(": "\\)", "\\[": "\\]", "$": "$" }[open];
  if (!open || !close || seg.length < open.length + close.length || !seg.endsWith(close)) return seg;
  const m = [seg, open, seg.slice(open.length, seg.length - close.length), close];
  // Text groups keep their "€" (MathJax prints it there); one in \mathrm{…} becomes \text{…}; elsewhere \text{€}.
  const groups: string[] = [];
  let tex = m[2]
    .replace(/\\(text|mathrm|textrm|rm|mbox)\{([^{}]*)\}/g, (all, cmd, body) => {
      groups.push(cmd !== "text" && body.includes("€") ? `\\text{${body}}` : all);
      return `\u0001${groups.length - 1}\u0002`;
    })
    .replace(/€/g, "\\text{€}")
    .replace(/\u0001(\d+)\u0002/g, (_, k) => groups[+k])
    .replace(/(?<!\\)[\^_]\{\}/g, "")
    .replace(/(?<!\\)[\^_]\}/g, "}");
  const opens = (tex.match(/(?<!\\)\{/g) || []).length;
  const closes = (tex.match(/(?<!\\)\}/g) || []).length;
  if (closes > opens) for (let k = closes - opens; k > 0 && /\}\s*$/.test(tex); k--) tex = tex.replace(/\}(\s*)$/, "$1");
  else if (opens > closes) tex += "}".repeat(opens - closes);
  return m[1] + tex + m[3];
}

/**
 * TeX-style powers and indices written outside a formula ("lim_{x→0}", "e^{−1}", "u_n" in some criteria): shown as
 * superscript and subscript instead of the raw characters. Only after a letter, digit or bracket, so blanks to fill
 * ("____") stay as they are.
 */
export function textMath(html: string): string {
  return html
    .replace(/([\p{L}\p{N})\]′'])\^\{([^{}<>]{1,40})\}/gu, "$1<sup>$2</sup>")
    .replace(/([\p{L}\p{N})\]])_\{([^{}<>]{1,40})\}/gu, "$1<sub>$2</sub>")
    // A decimal power ("e^-0,3t", "e^2,5") is kept whole.
    .replace(/([\p{L})])\^(-?\d+(?:,\d+)?\p{L}?|-?[\p{L}\p{N}]{1,3})(?![\p{L}\p{N}]|,\d)/gu, "$1<sup>$2</sup>")
    .replace(/(?<![\p{L}\p{N}.@])(\p{L})_([\p{L}\p{N}])(?![\p{L}\p{N}_@.])/gu, "$1<sub>$2</sub>");
}


// ── Support texts and criteria: structure the plain extracted text before formatting it ──────────────────────────

const SUP_OPEN = "\uE000";
const SUP_CLOSE = "\uE001";
const supHtml = (html: string) => html.replace(/\uE000(\d{1,2})\uE001/g, "<sup>$1</sup>");

/** A footnote line of a support text: "1 solfejo – leitura das notas musicais numa pauta." (also "1. solfejo:", "(1) solfejo -"). */
const NOTE_LINE = /^\s*\(?(\d{1,2})\)?[.)]?\s+([^\s–—:-][^–—:]{0,60}?)\s*(?:[–—:]|\s-)\s+\S/;
const NOTES_HEAD = /^\s*(?:notas?(?:\s+e\s+vocabul[aá]rio)?|vocabul[aá]rio(?:\s+e\s+notas)?|gloss[aá]r\w*|vocabulaire|notes?|anmerkungen|worterkl[äa]rungen?|词语)\s*:?\s*$/iu;
/** A reference line under a text: author, title, publisher, year, pages, "(texto adaptado)". */
const CITE_STRONG = /\((?:texto\s+)?adapta[dt]|\(adapt\.\)|\(abridged|\(bearbeitet|\badapt(?:é|ado)\)|\bpp?\.\s*\d|\bin\s*:|\bin\s+(?:www\.|«|")|\bed(?:ição|\.)\s|\d\.ª\s+ed|edições|editor(?:a|ial)?\b|disponível em|consultad[oa] em|https?:\/\/|www\./i;
/** Only a year (and a place) is weak evidence: a short list of names, places and dates, not a sentence. */
const CITE_LINE = { test: (l: string) => CITE_STRONG.test(l) || (/\b(?:1[5-9]|20)\d{2}\b/.test(l) && !/^[¹²³⁴⁵⁶⁷⁸⁹*\d(]/.test(l.trim()) && l.length < 130 && (l.match(/,/g) || []).length >= 1 && !/:\s*$/.test(l) && !/\b(?:que|se|é|são|foi|era|consta|segue|há|tem|pode)\b/i.test(l)) };

/**
 * A support text ("Texto B"): its body, then the reference line in small print and the notes as a list, with the
 * note numbers in the body as superscripts ("solfejo1" → "solfejo¹"). Text without notes or reference stays as fmt().
 */
export function fmtExcerpt(text: string): string {
  const lines = String(text || "").replace(/\r/g, "").split("\n");
  let end = lines.length;
  while (end && !lines[end - 1].trim()) end--;
  // Notes at the end: consecutive note lines, with or without a "NOTAS" heading above them.
  let k = end;
  while (k > 0 && (NOTE_LINE.test(lines[k - 1]) || (k < end && !lines[k - 1].trim()))) k--;
  const notes: { n: string; word: string; line: string }[] = [];
  if (k < end) {
    for (const l of lines.slice(k, end)) {
      const m = l.match(NOTE_LINE);
      if (m) notes.push({ n: m[1], word: m[2].trim(), line: l.trim() });
    }
  }
  // Numbered notes must run 1, 2, 3…; a list that does not (numbered paragraphs, a table) is not notes.
  const isNotes = notes.length > 0 && notes.every((x, i) => +x.n === i + 1);
  let bodyEnd = isNotes ? k : end;
  let head = "";
  if (isNotes && bodyEnd && NOTES_HEAD.test(lines[bodyEnd - 1])) { head = lines[bodyEnd - 1].trim(); bodyEnd--; }
  while (bodyEnd && !lines[bodyEnd - 1].trim()) bodyEnd--;
  let cite = "";
  const last = (lines[bodyEnd - 1] || "").trim();
  if (bodyEnd > 1 && last.length < 320 && CITE_LINE.test(last) && /,/.test(last) && !/[.!?»"]\s*$/.test(last.replace(/\((?:texto\s+)?adaptado\)\.?$|\.\s*$/i, "x"))) {
    cite = last; bodyEnd--;
  } else if (bodyEnd > 1 && last.length < 320 && /\((?:texto\s+)?adaptado\)\s*\.?$/i.test(last)) {
    cite = last; bodyEnd--;
  }
  if (!isNotes && !cite) return fmt(text);
  let body = lines.slice(0, bodyEnd).join("\n");
  if (isNotes) {
    for (const { n, word } of notes) {
      const w = (word.split(/\s+/).pop() || "").replace(/[.,;]$/, "");
      if (w.length < 2) continue;
      const re = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // "solfejo1", "outorgava-lhe2", "Eterna3"; "solfejo 1" is not touched (too ambiguous).
      body = body.replace(new RegExp(`(${re})${n}(?![\\d,.]\\d|\\d)`, "u"), `$1${SUP_OPEN}${n}${SUP_CLOSE}`);
    }
  }
  const notesHtml = isNotes
    ? `<div class="ex-notes">${head ? `<p class="ex-notes-h">${esc(head.replace(/:$/, ""))}</p>` : ""}<ol>${notes.map((x) => `<li value="${esc(x.n)}">${fmt(x.line.replace(/^\s*\(?\d{1,2}\)?[.)]?\s+/, "")).replace(/^<p>|<\/p>$/g, "")}</li>`).join("")}</ol></div>`
    : "";
  return `${body.trim() ? supHtml(fmt(body)) : ""}${cite ? `<p class="ex-cite">${fmt(cite).replace(/^<p>|<\/p>$/g, "")}</p>` : ""}${notesHtml}`;
}

/** Scoring rules in a criterion (levels, penalties, codes), as opposed to what the answer must say. */
const GRADING = /^(?:n[ií]ve(?:l|is)\b|n\d\s*[:—–-]|classifica(?:ção|r)\b|descritores|descritor\b|pontua(?:ção|r)\b|normas?\b|crit[eé]rios? (?:gerais|específicos)|se o (?:examinando|aluno)|penaliza|descontar|desvalorizar|a classificação|cotação|cota[çc][ãa]o|dá outra resposta|outra resposta|resposta em branco|aspetos de (?:estrutura|correção)|aspectos de (?:estrutura|correcção)|estrutura(?:ção)? (?:temática|discursiva)|correção linguística|correcção linguística|ortografia\b|morfossintaxe\b|léxico\b|conteúdo correct?o\b|emprego correct?o|respeito pelo|o examinando (?:deve|não)|deve(?:m)? ser (?:considerad|aceit)|não (?:deve|devem) ser|são (?:também )?(?:de )?aceit|é (?:também )?(?:de )?aceit|aceitam-se|considera-se|considerar|(?:preenche|seleciona|assinala|indica|escreve|identifica|associa|apresenta|ordena|transcreve|refere|completa)\s+(?:corretamente\s+|correctamente\s+)?(?:apenas|só|somente)\b)/i;
/** Points codes: "— 10", "— 00", "— 99", "(3 × 2)", "12 pontos". */
const POINTS_ONLY = /^\s*(?:[—–-]\s*\d{1,3}(?:\s*\(\d+\s*[×x]\s*\d+\))?\s*(?:pontos?)?|\d{1,3}(?:\s*\(\d+\s*[×x]\s*\d+\))?\s*pontos?|\(\d{1,3}\s*pontos?\))\s*[.;]?\s*$/i;
/** Points written in an answer line: "— 2 pontos", "(2 pontos)", "… 6 pontos", "— 10" at the end, "(00)"/"(99)" codes. */
const stripPoints = (l: string) => l
  .replace(/\s*\((?:00|99|\d{1,2})\)\s*(?=[;.]|$)/g, "")
  .replace(/\s*[—–(]\s*\d{1,3}(?:\s*\(\d+\s*[×x]\s*\d+\))?\s*pontos?\)?/gi, "")
  .replace(/\s+\d{1,3}\s*pontos?\b/gi, "")
  .replace(/\s*[—–]\s*\d{1,3}(?:\s*\(\d+\s*[×x]\s*\d+\))?\s*[;.]?$/, "")
  .replace(/\s*;\s*$/, ";").trim();

/**
 * A criterion as the site's answer: "what the answer must say" first, as paragraphs and bullet lists; the scoring
 * rules (levels, penalties, codes) apart, folded under "Como é cotada". The item header ("3. — 20 pontos") and the
 * blank/other-answer codes are dropped.
 */
export function fmtCriterion(text: string): string {
  let t = String(text || "").replace(/\r/g, "");
  // Item header: "2. — 22 pontos.", "4. ......... 20 pontos.", "III — 50 pontos — ", "1. 20 pontos".
  t = t.replace(/^\s*(?:texto\s+[A-Z]\s*[—–-]\s*)?(?:item\s+)?(?:[IVX]{1,4}|\d{1,2}(?:\.\d{1,2}){0,3}\.?)\s*(?:\.{2,}|[—–-])?\s*\d{1,3}(?:\s*\/\s*\d{1,3})?\s*pontos\s*[.—–-]*\s*/i, "");
  t = t.replace(/^\s*(?:item\s+)?\d{1,2}(?:\.\d{1,2}){0,3}\.\s+(?=\S)/i, "");
  // Page furniture copied from the PDF ("Prova 639/E. Especial | CC", "Página 6/ 13") and dotted leaders ("…. 6 pontos").
  t = t.replace(/^\s*(?:prova\s+\d{3}\b.*|p[áa]gina\s+\d+\s*\/\s*\d+.*|[–-]\s*\d+\s*\/\s*\d+\s*[–-])$/gim, "").replace(/\s*\.{3,}\s*/g, " — ");
  // Blank and wrong-answer codes, wherever they are.
  t = t.replace(/\s*(?:d[áa] outra resposta|outra resposta|resposta em branco|resposta incorrecta|resposta incorreta)\s*\.?\s*(?:[—–-]\s*\d{1,2}|\(\d{1,2}\))?\s*[.;]?/gi, "");
  // Partial credit ("Preenche corretamente apenas dois espaços — 8") on its own line, so it goes with the scoring.
  t = t.replace(/[.;]\s+(?=(?:preenche|seleciona|assinala|indica|escreve|identifica|associa|apresenta|ordena|transcreve|refere|completa)\s+(?:corretamente\s+|correctamente\s+)?(?:apenas|só|somente)\b)/gi, ".\n");
  t = t.replace(/(Par[aâ]metro\s+[A-ZÀ-Ý][\p{L}\s]{0,30}?)\s*[.:]\s*\1\s*/gu, "$1: ");
  // Hard-wrapped lines (a sentence cut at the end of a PDF line) rejoined; lists and headings keep their line.
  const raw = t.split("\n").map((l) => l.trim());
  const joined: string[] = [];
  for (const l of raw) {
    const prev = joined[joined.length - 1];
    if (prev !== undefined && l && prev && !/[.:;!?»)]$/.test(prev) && /^[a-zà-ÿ(«]/.test(l) && !/^[•▪◦·-]/.test(l)) joined[joined.length - 1] = `${prev} ${l}`;
    else joined.push(l);
  }
  t = joined.join("\n");
  // Descriptor tables extracted cell by cell ("Níveis / Descritores de desempenho / Pontuação / 4 / text / 12"): one line per level.
  t = t.replace(/(?:^|\n)\s*n[ií]veis\s*\n\s*descritores(?: de desempenho)?\s*\n\s*pontua[çc][ãa]o\s*(?=\n)/gi, "\n");
  t = t.replace(/(?:^|\n)(\d)\n([\s\S]+?)\n(\d{1,2})(?=\n|$)/g, (_all, lvl, desc, pts) => `\nNível ${lvl} — ${desc.replace(/\n/g, " ")} — ${pts}`);
  // One idea per line: bullets, levels, parameters, topics, documents, scenarios.
  t = t
    .replace(/\s*([•▪◦])\s*/g, "\n• ")
    .replace(/(?<![•▪◦])\s+(?=(?:N[ií]vel\s+\d|N\d\s*[:—–-]|Par[aâ]metro\s+[A-ZÀ-Ý]|N[ií]veis\b|(?<=[.;:]\s*)Notas?\s*:|(?<=[.;]\s*)Classifica[çc][ãa]o\b|\d\.º\s+T[óo]pico|Documento\s+\d|Cen[aá]rios?\s+de\s+resposta|Classifica[çc][ãa]o por n[ií]veis|Descritores|Normas gerais|Chave\s*:|Respostas?\s+corre[ct]+as?\s*:|Tópicos?\s+de\s+resposta|Se o (?:examinando|aluno)))/g, "\n")
    .replace(/^[-–]\s+(?=\S)/gm, "• ")
    .replace(/\n{2,}/g, "\n")
    .trim();
  const lines = t.split("\n").map((l) => l.trim()).filter((l) => l && l !== "•" && !POINTS_ONLY.test(l.replace(/^•\s*/, "")));
  const pageNo = lines.length && lines[lines.length - 1].match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/);
  if (pageNo && +pageNo[2] >= 6 && +pageNo[1] <= +pageNo[2]) lines.pop();
  // Content first, then scoring; a line goes with the scoring when it is a scoring rule, or a bullet right under one.
  const content: string[] = [];
  const grading: string[] = [];
  let inGrading = false;
  for (const l of lines) {
    if (GRADING.test(l.replace(/^•\s*/, ""))) inGrading = true;
    else if (!l.startsWith("•")) inGrading = false;
    // Points at the end of a line: dropped from the answer, written out in the scoring ("— 15;" → "— 15 pontos").
    if (inGrading) grading.push(l.replace(/\s*[—–]\s*(\d{1,2})\s*[;.]?$/, (_m, n) => ` — ${n} ${+n === 1 ? "ponto" : "pontos"}`));
    else { const c = stripPoints(l); if (c && !/^[;.:,•\s]*$/.test(c)) content.push(c); }
  }
  const block = (ls: string[]) => {
    let html = "";
    let list: string[] = [];
    const flush = () => { if (list.length) html += `<ul>${list.map((x) => `<li>${inline(x)}</li>`).join("")}</ul>`; list = []; };
    for (const l of ls) {
      if (l.startsWith("•")) { list.push(l.replace(/^•\s*/, "")); continue; }
      flush();
      const head = l.match(/^((?:Par[aâ]metro\s+[A-ZÀ-Ý][^:—–.]{0,40}?|N[ií]vel\s+\d|N\d|\d\.º\s+T[óo]pico(?: de orientação)?|Documento\s+\d+(?:\s*\([^)]*\))?|Cen[aá]rios?\s+de\s+resposta|T[óo]picos?\s+de\s+resposta|Chave|Respostas?\s+corre[ct]+as?)[^:—–.]{0,60}?)\s*([:—–.‒-])\s*/i);
      if (/^(?:exemplo de resposta|t[óo]picos? de resposta|cen[áa]rios? de resposta|resposta|estrutura(?:ção)? do discurso)\s*:?$/i.test(l)) { html += `<p><strong>${inline(l.replace(/:$/, ""))}</strong></p>`; continue; }
      html += head ? `<p><strong>${inline(head[1])}</strong>${head[2] === "." ? "." : ":"} ${inline(l.slice(head[0].length))}</p>` : fmt(l);
    }
    flush();
    return html;
  };
  const inline = (s: string) => fmt(s).replace(/^<p>|<\/p>$/g, "");
  // Nothing about the answer itself (only scoring rules): those are the answer, shown open.
  // Only headings left in view ("Aspetos de conteúdo (C).", "Parâmetro A: A1 Eficácia técnica:"): the level
  // descriptors are the answer, so everything is shown, without points.
  const said = content.filter((l) => !/:$/.test(l) && !/^(?:grupo\s+[IVX]+\.?\s*)?aspe(?:c)?tos de conteúdo/i.test(l))
    .join(" ").replace(/[^\p{L}]/gu, "").length;
  if (!content.length || (said < 10 && grading.length)) return block(lines.map((l) => stripPoints(l).replace(/\s*\(\d{1,2}\)\s*(?=[;.]|$)/g, "")).filter((l) => l && !/^[;.:,•\s]*$/.test(l)));
  return `${block(content)}${grading.length ? `<details class="ex-cota"><summary>Como é cotada</summary>${block(grading)}</details>` : ""}`;
}
