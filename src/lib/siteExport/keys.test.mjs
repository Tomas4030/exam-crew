import { test } from "node:test";
import assert from "node:assert/strict";
import { keyRowForVersion } from "./keyRow.ts";

test("key table row without header: only this version's key", () => {
  assert.equal(keyRowForVersion("3. (D) (B) 10", "1", "D"), "3. (D) 10");
  assert.equal(keyRowForVersion("3. (D) (B) 10", "2", "B"), "3. (B) 10");
  assert.equal(keyRowForVersion("1.\n(B)\n(D)\n5", "1"), "1.\n(B)\n5");
  assert.equal(keyRowForVersion("1.\n(B)\n(D)\n5", "2"), "1.\n(D)\n5");
  assert.equal(keyRowForVersion("ITENS DE 2. (A, C) (B e D) 8 pontos", "2"), "ITENS DE 2. (B e D) 8 pontos");
});

test("the key equal to the answer wins over a wrong version", () => {
  assert.equal(keyRowForVersion("3. (D) (B) 10", "2", "D"), "3. (D) 10");
});

test("texts without a key pair or long texts are kept", () => {
  assert.equal(keyRowForVersion("Resposta (A) correta, 10 pontos", "2"), "Resposta (A) correta, 10 pontos");
  const long = "Descreve (A) (B) " + "x".repeat(300);
  assert.equal(keyRowForVersion(long, "2"), long);
});

test("three or more keys in a row are left alone", () => {
  for (const t of [
    "4. 3 / 6 pontos — (D) (A) (E) (C) (B) (F)",
    "(E) (B) (D) (F) (A) (C) OU (B) (D) (F) (A) (C)",
    "Chave (B) (D) (B) (C) (A) (D) (D)",
    "Item 1. 2. 3. | Chave (D) (A) (C)",
    "(F) (F) (V) (F) (V)",
  ]) {
    assert.equal(keyRowForVersion(t, "1", "D, A"), t);
    assert.equal(keyRowForVersion(t, "2"), t);
  }
});

test("an answer equal to neither key keeps the row", () => {
  assert.equal(keyRowForVersion("6. Chave: (C)(B) 13 pontos", "1", "D"), "6. Chave: (C)(B) 13 pontos");
});
