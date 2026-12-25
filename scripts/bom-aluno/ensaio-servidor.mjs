// Ensaio num Apache verdadeiro (e, se pedido, numa MariaDB), só neste computador. Ao contrário do php-router.php, aqui os
// bloqueios vêm dos .htaccess da exportação, como no alojamento.
//
//   node scripts/bom-aluno/ensaio-servidor.mjs --site <pasta com exercicios/> --tmp <pasta temporária>
//        [--porta 8088] [--mysql] [--config <chave=valor PHP,…>] [--sem-htaccess]
//        [--verificar [opções do verificar-servidor]]      corre o verificador e sai
//        [--carga <alunos> [--guardar <n>] [--pausa <ms>]] alunos em simultâneo, cada um com um treino completo
//        [--manter]                                        deixa o servidor ligado até Ctrl+C ou aparecer <tmp>/parar
//
// --config escreve <site>/exercicios/_dados/config.php de ensaio (só se não existir ou se for deste programa).
// XAMPP: EX_XAMPP (omissão C:/xampp). Nunca usa a configuração nem as bases do XAMPP: tudo fica em --tmp.
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { verify, print, visitor, firstAnswer } from "./verificar-servidor.mjs";

const args = process.argv.slice(2);
const has = (k) => args.includes(`--${k}`);
const val = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : d; };
const fwd = (p) => path.resolve(p).replace(/\\/g, "/");
if (!val("site") || !val("tmp")) { console.error("uso: ensaio-servidor.mjs --site <pasta> --tmp <pasta> [--mysql] [--verificar] [--carga N]"); process.exit(2); }
const X = fwd(process.env.EX_XAMPP || "C:/xampp"), ROOT = fwd(val("site")), TMP = fwd(val("tmp")), PORT = +val("porta", 8088), DBPORT = PORT + 1000;
const SITE = `http://127.0.0.1:${PORT}/exercicios/`;
const MARK = "// config de ensaio (ensaio-servidor.mjs)";
fs.mkdirSync(TMP, { recursive: true });
const procs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stop = () => { for (const p of procs.splice(0)) spawnSync("taskkill", ["/PID", String(p.pid), "/T", "/F"], { stdio: "ignore" }); };
process.on("exit", stop);
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(130));

/** Nunca ensaiar contra um servidor que já lá estava: a porta tem de estar livre antes de arrancar o nosso. */
async function freePort(port) {
  const busy = await new Promise((r) => {
    const s = net.connect(port, "127.0.0.1");
    s.once("connect", () => { s.destroy(); r(true); });
    s.once("error", () => r(false));
  });
  if (busy) throw new Error(`a porta ${port} já está a ser usada por outro programa: escolhe outra com --porta`);
}
/** Só reescreve ficheiros de configuração que este programa fez. */
function writeOwn(file, comment, text) {
  const mark = `${comment} ensaio-servidor.mjs`;
  if (fs.existsSync(file) && !fs.readFileSync(file, "utf8").startsWith(mark)) throw new Error(`${file} já existe e não é deste ensaio: usa outra pasta em --tmp`);
  fs.writeFileSync(file, `${mark}\n${text}`);
}
const alive = (p, name) => { if (p.exitCode !== null) throw new Error(`${name} terminou logo ao arrancar (saída ${p.exitCode})`); };

async function up(url, proc) {
  for (let i = 0; i < 60; i++) { alive(proc, "o Apache"); try { await fetch(url, { redirect: "manual" }); return; } catch { await sleep(250); } }
  throw new Error("o Apache não arrancou: " + (fs.existsSync(`${TMP}/erro.log`) ? fs.readFileSync(`${TMP}/erro.log`, "utf8").slice(-800) : ""));
}

async function startDb() {
  await freePort(DBPORT);
  const dir = `${TMP}/mariadb`;
  if (!fs.existsSync(dir)) {
    const r = spawnSync(`${X}/mysql/bin/mysql_install_db.exe`, [`--datadir=${dir}`, "--password="], { encoding: "utf8" });
    if (r.status !== 0) throw new Error("mysql_install_db: " + (r.stderr || r.stdout));
  }
  procs.push(spawn(`${X}/mysql/bin/mysqld.exe`, ["--no-defaults", `--datadir=${dir}`, `--port=${DBPORT}`, "--bind-address=127.0.0.1", "--max-connections=151", `--lc-messages-dir=${X}/mysql/share`], { stdio: "ignore" }));
  const sql = (q) => spawnSync(`${X}/mysql/bin/mysql.exe`, ["--no-defaults", "-h127.0.0.1", `-P${DBPORT}`, "-uroot", "-N", "-e", q], { encoding: "utf8" });
  for (let i = 0; i < 60 && sql("SELECT 1").status !== 0; i++) { alive(procs.at(-1), "a MariaDB"); await sleep(500); }
  alive(procs.at(-1), "a MariaDB");
  const r = sql("CREATE DATABASE IF NOT EXISTS ba_ensaio CHARACTER SET utf8mb4");
  if (r.status !== 0) throw new Error("MariaDB: " + r.stderr);
}

function writeConfig(extra) {
  const f = `${ROOT}/exercicios/_dados/config.php`;
  if (fs.existsSync(f) && !fs.readFileSync(f, "utf8").includes(MARK)) throw new Error(`${f} já existe e não é de ensaio: não lhe toco`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const db = has("mysql") ? `    'dsn' => 'mysql:host=127.0.0.1;port=${DBPORT};dbname=ba_ensaio;charset=utf8mb4', 'user' => 'root', 'pass' => '',\n` : "";
  fs.writeFileSync(f, `<?php\n${MARK}\nreturn array(\n    'cookie_secure' => false,\n${db}${extra ? extra.split(",").map((kv) => { const [k, v] = kv.split("="); return `    '${k}' => ${v},\n`; }).join("") : ""});\n`);
}

async function startApache() {
  await freePort(PORT);
  const mods = ["access_compat", "authn_core", "authz_core", "authz_host", "deflate", "dir", "env", "expires", "filter", "headers", "log_config", "mime", "rewrite", "setenvif"];
  writeOwn(`${TMP}/php.ini`, ";", `extension_dir="${X}/php/ext"\nextension=openssl\nextension=pdo_sqlite\nextension=pdo_mysql\nextension=mbstring\nextension=curl\ndisplay_errors=Off\nlog_errors=On\nerror_log="${TMP}/php.log"\nallow_url_fopen=On\nmemory_limit=128M\n`);
  writeOwn(`${TMP}/httpd.conf`, "#", `ServerRoot "${X}/apache"
Listen 127.0.0.1:${PORT}
ServerName 127.0.0.1:${PORT}
PidFile "${TMP}/httpd.pid"
ErrorLog "${TMP}/erro.log"
LogLevel warn
${mods.filter((m) => fs.existsSync(`${X}/apache/modules/mod_${m}.so`)).map((m) => `LoadModule ${m}_module modules/mod_${m}.so`).join("\n")}
${["php8ts", "libsqlite3", "libcrypto-3-x64", "libssl-3-x64", "nghttp2", "libssh2"].filter((d) => fs.existsSync(`${X}/php/${d}.dll`)).map((d) => `LoadFile "${X}/php/${d}.dll"`).join("\n")}
LoadModule php_module "${X}/php/php8apache2_4.dll"
PHPIniDir "${TMP}"
ThreadsPerChild 150
TypesConfig conf/mime.types
AddHandler application/x-httpd-php .php
DirectoryIndex index.php index.html
DocumentRoot "${ROOT}"
<Directory "${ROOT}">
  Options FollowSymLinks
  AllowOverride ${has("sem-htaccess") ? "None" : "All"}
  Require all granted
</Directory>
`);
  const t = spawnSync(`${X}/apache/bin/httpd.exe`, ["-t", "-f", `${TMP}/httpd.conf`], { encoding: "utf8" });
  if (t.status !== 0) throw new Error("configuração do Apache: " + t.stderr);
  procs.push(spawn(`${X}/apache/bin/httpd.exe`, ["-f", `${TMP}/httpd.conf`], { stdio: "ignore" }));
  await up(SITE, procs.at(-1));
  alive(procs.at(-1), "o Apache");
}

/** N alunos ao mesmo tempo; cada um abre a página, escolhe, responde, entrega e revê. */
async function load(n, saves, pause) {
  const times = {}, errors = {};
  let done = 0;
  const t0 = Date.now();
  const student = async (i) => {
    const v = visitor(SITE);
    const timed = async (name, f) => {
      const t = Date.now();
      const r = await f();
      (times[name] ||= []).push(Date.now() - t);
      if (r.status !== 200) { const k = `${name}: ${r.status || r.error} ${r.json?.error || ""}`.trim(); errors[k] = (errors[k] || 0) + 1; }
      if (pause) await sleep(pause * (0.5 + Math.random()));
      return r;
    };
    if (pause) await sleep(Math.random() * pause);
    const page = await timed("página", async () => { const r = await fetch(SITE + "treino/"); await r.text(); return r; });
    if (page.status !== 200) return;
    if ((await timed("visitante", () => v.open())).status !== 200) return;
    const o = await timed("disciplinas", () => v.call("options"));
    const subs = o.json?.subjects;
    if (!subs?.length) return;
    const main = subs.filter((s) => /^12-(matematica-a|portugues|historia-a)$|^11-(biologia-e-geologia|fisica-e-quimica-a)$/.test(s.id));
    const sid = (main.length ? main : subs)[i % (main.length || subs.length)].id;
    await timed("opções", () => v.call("options", { query: { subject: sid } }));
    const sel = await timed("escolher", () => v.call("select", { body: { subject: sid, scope: "livre", topics: [], fmt: "ambos", source: "misto", n: 10 } }));
    if (!sel.json?.items?.length) return;
    const st = await timed("começar", () => v.call("start", { body: { subject: sid, mode: sel.json.mode || "treino", items: sel.json.items, meta: sel.json.meta || {} } }));
    if (!st.json?.items) return;
    let seq = 0;
    for (let k = 0; k < saves; k++) {
      const it = st.json.items[k % st.json.items.length];
      await timed("guardar", () => v.call("save", { body: { attempt: st.json.attempt, pos: it.pos, seq: ++seq, flagged: k % 7 === 0, answer: firstAnswer(it) } }));
    }
    const d = await timed("entregar", () => v.call("deliver", { body: { attempt: st.json.attempt, deliverKey: `carga-${i}-${t0}` } }));
    const rv = await timed("rever", () => v.call("review", { query: { attempt: st.json.attempt } }));
    if (d.json?.ok && rv.json?.ok) done++;
  };
  await Promise.all(Array.from({ length: n }, (_, i) => student(i)));
  const secs = (Date.now() - t0) / 1000;
  const q = (xs, p) => xs.sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))];
  const total = Object.values(times).reduce((s, x) => s + x.length, 0);
  console.log(`${n} alunos em simultâneo: ${done} terminaram o treino; ${total} pedidos em ${secs.toFixed(1)} s (${(total / secs).toFixed(0)}/s)`);
  for (const [k, xs] of Object.entries(times)) console.log(`  ${k.padEnd(12)} ${String(xs.length).padStart(5)} pedidos · mediana ${q(xs, 0.5)} ms · 95 % ${q(xs, 0.95)} ms · máx. ${q(xs, 1)} ms`);
  const e = Object.entries(errors);
  console.log(e.length ? "  ERROS: " + e.map(([k, c]) => `${k} ×${c}`).join("; ") : "  sem erros");
  return done === n && !e.length;
}

let ok = true;
try {
  if (has("config") || has("mysql")) writeConfig(val("config"));
  if (has("mysql")) await startDb();
  await startApache();
  if (has("verificar")) ok = !print(await verify(SITE, { paginas: +val("paginas", 25), semTreino: has("sem-treino"), desligado: has("desligado"), treino: has("treino") })) && ok;
  if (has("carga")) ok = (await load(+val("carga", 20), +val("guardar", 12), +val("pausa", 0))) && ok;
  const phpLog = `${TMP}/php.log`;
  if (fs.existsSync(phpLog)) { const l = fs.readFileSync(phpLog, "utf8").trim().split("\n"); console.log(`registo do PHP: ${l.length} linhas; última: ${l.at(-1)}`); }
  if (has("manter")) {
    const halt = `${TMP}/parar`;
    fs.rmSync(halt, { force: true });
    console.log(`ligado em ${SITE} (Ctrl+C, ou criar ${halt}, para parar)`);
    while (!fs.existsSync(halt)) await sleep(300);
    fs.rmSync(halt, { force: true });
  }
} catch (e) {
  console.error("ERRO", e.message);
  ok = false;
}
stop();
process.exit(ok ? 0 : 1);
