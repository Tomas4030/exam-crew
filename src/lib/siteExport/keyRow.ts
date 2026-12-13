/** Pure (no imports): loaded by the node tests too. */

// One key of a choice item: "(D)", "(A, C)", "(B e D)".
const KEY = String.raw`\(\s*[A-Z](?:\s*(?:,|e)\s*[A-Z])*\s*\)`;
// Only a pair on its own: three or more keys in a row are an ordering, a V/F list or one key per item, never versions.
const KEY_PAIR = new RegExp(String.raw`(?<!\)\s*)(${KEY})(\s*)(${KEY})(?!\s*\(\s*[A-Z]\s*[),e])`, "g");
const keyLetters = (s: string) => (s.match(/[A-Z]/g) || []).sort().join("");

/**
 * A row of the official key table without its "VERSÃO 1 | VERSÃO 2" header: "3. (D) (B) 10" is item 3, (D) in
 * versão 1, (B) in versão 2, 10 points. Keeps one key: the one equal to the answer when there is a single row,
 * otherwise this exam's version. Only short texts: in a long one two keys in a row may mean something else.
 */
export function keyRowForVersion(text: string, version: string, answer = ""): string {
  if (text.length > 250) return text;
  const pairs = [...text.matchAll(KEY_PAIR)];
  if (!pairs.length) return text;
  const want = keyLetters(answer);
  if (pairs.length === 1 && want) {
    const [, a, , b] = pairs[0];
    // An answer equal to neither key: the row is not what it seems, so it stays as it is.
    if (keyLetters(a) !== want && keyLetters(b) !== want) return text;
    return text.replace(KEY_PAIR, () => (keyLetters(a) === want ? a : b));
  }
  return text.replace(KEY_PAIR, (_m, a: string, _sp: string, b: string) => (version === "2" ? b : a));
}
