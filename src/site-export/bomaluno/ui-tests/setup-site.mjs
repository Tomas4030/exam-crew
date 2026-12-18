// Põe o código atual (lib/** e public/treino/**) numa construção local, escreve a configuração de ensaio, apaga a base de
// dados anterior e semeia as estatísticas sintéticas. Uso: node setup-site.mjs <pasta-do-site>   (PHP em BA_PHP ou C:\xampp\php\php.exe)
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const site = path.resolve(process.argv[2] || "");
const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, "..");
const ex = path.join(site, "exercicios");
if (!fs.existsSync(path.join(ex, "_app", "bomaluno", "catalogo.json"))) { console.error("pasta de site inválida"); process.exit(2); }
const lib = path.join(ex, "_app", "bomaluno", "lib");
fs.rmSync(lib, { recursive: true, force: true });
fs.cpSync(path.join(src, "lib"), lib, { recursive: true });
for (const f of ["app.js", "app.css", "api.php"]) fs.copyFileSync(path.join(src, "public", "treino", f), path.join(ex, "treino", f));
const dados = path.join(ex, "_dados");
fs.rmSync(dados, { recursive: true, force: true });
fs.mkdirSync(path.join(dados, "outbox"), { recursive: true });
const cfg = path.join(dados, "config.php");
const extra = process.env.BA_UI_CFG_EXTRA || ""; // linhas PHP opcionais, p. ex. 'ads' => array(...)
fs.writeFileSync(cfg, `<?php
return array(
  'test_mode' => true, 'allow_synthetic_simulation' => true, 'cookie_secure' => false,
  'rate_ip_per_min' => 100000, 'rate_owner_per_min' => 100000, 'metrics_enabled' => true,
  'report_limits' => array('owner' => array(1000, 3600), 'ip' => array(10000, 3600)),
  'signup' => array('enabled' => true, 'url' => 'https://davinci.invalid/inscricao', 'label' => 'Conhecer as explicações',
    'params' => array('utm_source' => 'bomaluno', 'utm_medium' => 'treino', 'utm_campaign' => 'resultado')),
  ${extra}
);
`);
const php = process.env.BA_PHP || "C:/xampp/php/php.exe";
const r = spawnSync(php, [path.join(here, "seed-stats.php"), lib, path.join(ex, "_app", "bomaluno")], { env: { ...process.env, BA_CONFIG: cfg }, encoding: "utf8" });
console.log((r.stdout || "").trim(), (r.stderr || "").trim());
if (r.status !== 0) process.exit(1);
