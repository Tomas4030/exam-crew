// Fase K.3: verificação retroativa do risco das propostas combinadas pelo k2-aplicar.
// Uma combinação nunca pode baixar o risco: o risco certo é o maior de todas as propostas que entraram no multi
// (as que não vieram da K.2 contam como «medio»). Por omissão só mostra; com --gravar corrige (sobe) o risco, com
// histórico, dentro do trinco e com cópia .bak. Respeita --dir e QQ_DATA_DIR.
//   node --import ./scripts/bom-aluno/register.mjs scripts/question-quality/k3-risco.mjs [--dir <pasta>] [--gravar]
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const val = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const { qualityDir, withLock } = await import("../../src/lib/questionQuality/store.ts");
const { readCorrections, saveCorrections, correctionsFile } = await import("../../src/lib/questionQuality/corrections.ts");
const { maxRisk, RISK_ORDER } = await import("../../src/lib/questionQuality/eligibility.ts");

const dir = val("--dir") ? path.resolve(val("--dir")) : qualityDir();
const gravar = args.includes("--gravar");

// riscos de todas as propostas K.2 por loc
const riscos = new Map();
const walk = (d) => {
  if (!fs.existsSync(d)) return;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name === "propostas.json") for (const x of JSON.parse(fs.readFileSync(p, "utf8")).propostas || []) (riscos.get(x.loc) || riscos.set(x.loc, []).get(x.loc)).push(x.risco || "medio");
  }
};
walk(path.join(dir, "k2"));

const run = (f) => {
  const casos = [];
  for (const c of Object.values(f.corrections)) {
    if (!c.history?.some((h) => h.action === "combinada")) continue;
    const anterior = c.history[0]?.by === "k2-aplicar" ? [] : ["medio"]; // a correção de partida não veio da K.2
    const certo = maxRisk(...anterior, ...(riscos.get(c.loc) || []));
    const atual = c.risco || "";
    casos.push({ loc: c.loc, status: c.status, atual, certo, errado: (RISK_ORDER[atual] ?? 3) < RISK_ORDER[certo] });
  }
  return casos;
};

if (!gravar) {
  const casos = run(readCorrections(dir));
  console.log(`SIMULAÇÃO em ${correctionsFile(dir)}: ${casos.length} combinadas, ${casos.filter((x) => x.errado).length} com risco abaixo do devido`);
  for (const x of casos) console.log(`  ${x.errado ? "ERRADO" : "ok    "} ${x.loc} [${x.status}] ${x.atual || "(vazio)"} → ${x.certo}`);
} else {
  withLock(dir, "corrections", () => {
    const f = readCorrections(dir);
    const casos = run(f).filter((x) => x.errado);
    if (casos.length) {
      const file = correctionsFile(dir);
      fs.copyFileSync(file, `${file}.k3-risco-${new Date().toISOString().replace(/[:.]/g, "-")}.bak`);
      const now = new Date().toISOString();
      for (const x of casos) {
        const c = f.corrections[x.loc];
        c.history.push({ at: now, by: "k3-risco", action: "risco", note: `risco corrigido de «${x.atual || "vazio"}» para «${x.certo}» (uma combinação não baixa o risco)` });
        c.risco = x.certo;
        c.updatedAt = now;
      }
      saveCorrections(f, dir);
    }
    console.log(`GRAVADO: ${casos.length} risco(s) corrigido(s)`);
  });
}
