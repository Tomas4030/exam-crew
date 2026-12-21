import type { Option, Question } from "./model";

/**
 * How the student answers a question on the site, worked out from its options and official key.
 * A kind with automatic correction is only used when the key parses cleanly against the options;
 * anything else is answered in writing and compared with the criteria by the student ("open").
 */
export type Interaction =
  /** pick one option, or several (multi), or one per sub-item (parts): key in data-answer */
  | { kind: "choice" }
  /** matching / fill-in: each slot (A, B, I…) takes one value (an option letter) */
  | { kind: "pairs"; slots: { id: string; text: string }[]; values: Option[]; key: Record<string, string> }
  /** put the options in order; `fixed`: the first ones, already placed by the statement (reviewed correction only) */
  | { kind: "order"; key: string[]; fixed?: string[] }
  /** true or false for each statement */
  | { kind: "tf"; key: Record<string, "V" | "F"> }
  /** write the answer, then self-assess against the criteria */
  | { kind: "open" };

const up = (s: string) => s.trim().toUpperCase();
const isDigit = (s: string) => /^\d{1,2}$/.test(s);

export function interactionOf(q: Question, choiceKey: string): Interaction {
  if (q.parts || (q.isChoice && choiceKey)) return { kind: "choice" };
  if (q.quality?.pairs) return reviewedPairs(q, q.quality.pairs);
  const opts = q.options.filter((o) => o.letter);
  if (opts.length >= 2 && q.answer) {
    const tf = tfKey(q.answer, opts);
    if (tf) return { kind: "tf", key: tf };
    const order = orderKey(q.answer, opts, q.type);
    if (order) {
      const fixed = q.quality?.order?.fixed;
      return fixed?.length && fixed.length < order.length && fixed.every((l, i) => up(l) === order[i]) ? { kind: "order", key: order, fixed: fixed.map(up) } : { kind: "order", key: order };
    }
    const pairs = pairsKey(q.answer, opts);
    if (pairs) return pairs;
  }
  // Choice questions without a usable key still show their options; the solution says which is right.
  if (q.isChoice) return { kind: "choice" };
  return { kind: "open" };
}

/** "A, C, D VERDADEIRAS; B, G FALSAS", "VERDADEIRAS: A, D; FALSAS: B", "V: afirmações 1, 4; F: 2, 3", "V, F, V". */
function tfKey(answer: string, opts: Option[]): Record<string, "V" | "F"> | null {
  const letters = new Set(opts.map((o) => up(o.letter)));
  const key: Record<string, "V" | "F"> = {};
  const a = answer.toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (/VERDADEIR|FALS|(^|[;\s])[VF]\s*:/.test(a)) {
    // Tags are words (VERDADEIRAS / FALSAS) or "V:" / "F:"; letters come either after the tag or before it.
    const tokens = a.replace(/AFIRMA\w*/g, " ").match(/VERDADEIR\w*|FALS\w*|(?:^|(?<=[;\s]))[VF]\s*:|[A-Z0-9]+/g) || [];
    const tagOf = (t: string) => (/^VERDADEIR|^V\s*:/.test(t) ? "V" : /^FALS|^F\s*:/.test(t) ? "F" : null);
    const tagFirst = !!tagOf(tokens[0] ?? "");
    let current: "V" | "F" | null = null;
    let pending: string[] = [];
    for (const t of tokens) {
      const tag = tagOf(t);
      if (tag) {
        if (!tagFirst) { pending.forEach((l) => { key[l] = tag; }); pending = []; }
        current = tag;
      } else if (letters.has(t)) {
        if (tagFirst && current) key[t] = current;
        else pending.push(t);
      }
    }
  } else {
    const seq = a.split(/[\s,;]+/).filter(Boolean);
    if (seq.length === opts.length && seq.every((t) => t === "V" || t === "F")) opts.forEach((o, i) => { key[up(o.letter)] = seq[i] as "V" | "F"; });
  }
  const n = Object.keys(key).length;
  return n === opts.length && n >= 2 && new Set(Object.values(key)).size >= 1 ? key : null;
}

/** "D, B, A, C, E" (every option once). */
function orderKey(answer: string, opts: Option[], type: string): string[] | null {
  if (type !== "ordering") return null;
  const letters = opts.map((o) => up(o.letter));
  const seq = answer.toUpperCase().replace(/[[\]()]/g, "").split(/[\s,;→\-–—>]+/).filter(Boolean);
  if (seq.length !== letters.length || new Set(seq).size !== seq.length || !seq.every((t) => letters.includes(t))) return null;
  return seq;
}

/** "A) 5; B) 2; C) 4", "I → B); II → A)", "(a) → (2) (b) → (1)": slot → value. */
function pairsKey(answer: string, opts: Option[]): Interaction | null {
  const re = /\(?([A-Za-z]|[IVX]{1,4}|\d{1,2})\)?\s*[.)]?\s*(?:[-–—→:=]|\)|\s)\s*\(?([A-Za-z]|\d{1,2})\)?(?![A-Za-z0-9])/g;
  const pieces = answer.split(/[;\n]+/).map((s) => s.trim()).filter(Boolean);
  const key: Record<string, string> = {};
  for (const piece of pieces.length > 1 ? pieces : [answer]) {
    const found = [...piece.matchAll(re)];
    const rest = piece.replace(re, "").replace(/[\s,.;]+/g, "");
    if (!found.length || rest) return null;
    for (const m of found) {
      const slot = up(m[1]);
      if (key[slot]) return null;
      key[slot] = up(m[2]);
    }
  }
  const slots = Object.keys(key);
  if (slots.length < 2) return null;
  const vals = Object.values(key);
  const valueIsDigit = vals.every(isDigit);
  if (!valueIsDigit && !vals.every((v) => /^[A-Z]$/.test(v))) return null;
  // Slots and values must be told apart: letters → numbers (matching), or roman numerals → letters (fill-in).
  const slotKindDiffers = valueIsDigit ? slots.every((s) => !isDigit(s)) : slots.every((s) => /^[IVX]+$/.test(s));
  if (!slotKindDiffers) return null;
  const byLetter = new Map(opts.map((o) => [up(o.letter), o]));
  const values = opts.filter((o) => (valueIsDigit ? isDigit(up(o.letter)) : /^[A-Z]$/.test(up(o.letter))));
  if (values.length < 2 || !vals.every((v) => values.some((o) => up(o.letter) === v))) return null;
  // Slot text: the column-A option with that letter, when the options carry it (matching); else just the label.
  return {
    kind: "pairs",
    slots: slots.map((id) => ({ id, text: byLetter.get(id)?.text || "" })),
    values,
    key,
  };
}

/**
 * A matching key approved in the question-quality review (values may be roman numerals or words from a word bank,
 * which pairsKey does not read on its own): every value must be an option; the other options are the values offered.
 */
function reviewedPairs(q: Question, p: { slots: string[]; key: Record<string, string> }): Interaction {
  const byLetter = new Map(q.options.map((o) => [up(o.letter), o]));
  const slotSet = new Set(p.slots.map(up));
  const values = q.options.filter((o) => o.letter && !slotSet.has(up(o.letter)));
  const key = Object.fromEntries(p.slots.map((s) => [up(s), up(p.key[s] || "")]));
  if (p.slots.length < 2 || Object.values(key).some((v) => !v || !values.some((o) => up(o.letter) === v))) return { kind: "open" };
  return { kind: "pairs", slots: p.slots.map((s) => ({ id: up(s), text: byLetter.get(up(s))?.text || "" })), values, key };
}
