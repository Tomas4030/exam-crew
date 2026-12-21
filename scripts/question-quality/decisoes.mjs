// Decisões humanas do motor de qualidade: cópias de segurança, exportação, importação e restauro.
//   node --import ./scripts/bom-aluno/register.mjs scripts/question-quality/decisoes.mjs <comando>
//
//   copia [--rotulo nome]          cópia datada em data/question-quality/backups/
//   copias                         lista as cópias e confere a integridade de cada uma
//   exportar <ficheiro.json>       grava as decisões num ficheiro (formato versionado, com sha256)
//   importar <ficheiro.json>       mostra o que mudaria (nada é gravado)
//   importar <ficheiro.json> --aplicar   funde, depois de uma cópia de segurança; conflitos ficam com a versão local
//   repor <id da cópia>            repõe uma cópia, depois de guardar a situação atual noutra
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : undefined; };
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const cwd = process.cwd();
process.chdir(repo);
const d = await import("../../src/lib/questionQuality/decisions.ts");
const [cmd, arg] = args;
const abs = (p) => path.resolve(cwd, p);

if (cmd === "copia") {
  const r = d.backupDecisions(undefined, opt("rotulo") || "manual");
  console.log(`Cópia ${r.id}:`, Object.keys(r.files).join(", ") || "(sem ficheiros de decisões)");
} else if (cmd === "copias") {
  for (const b of d.listBackups()) { const e = d.verifyBackup(b.id); console.log(`${b.id}  ${Object.keys(b.files).join(", ")}  ${e.length ? "ERRO: " + e.join("; ") : "íntegra"}`); }
} else if (cmd === "exportar" && arg) {
  const out = abs(arg);
  if (fs.existsSync(out)) { console.error(`${out} já existe: escolhe outro nome.`); process.exit(2); }
  fs.writeFileSync(out, JSON.stringify(d.exportDecisions(), null, 1));
  console.log(`Exportado para ${out}`);
} else if (cmd === "importar" && arg) {
  const r = d.importDecisions(JSON.parse(fs.readFileSync(abs(arg), "utf-8")), undefined, { aplicar: args.includes("--aplicar") });
  console.log(JSON.stringify(r, null, 1));
  if (!r.aplicado) console.log("Nada foi gravado. Para aplicar: --aplicar");
} else if (cmd === "repor" && arg) {
  console.log(JSON.stringify(d.restoreBackup(arg), null, 1));
} else {
  console.error("Comandos: copia [--rotulo x] | copias | exportar <f> | importar <f> [--aplicar] | repor <id>");
  process.exit(2);
}
