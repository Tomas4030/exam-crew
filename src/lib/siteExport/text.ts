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

