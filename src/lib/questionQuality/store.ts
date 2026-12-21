import fs from "fs";
import path from "path";

/**
 * Onde a qualidade das perguntas guarda o que produz. Tudo fica em data/question-quality/ (ignorado pelo git),
 * separado dos dados originais das provas, que o auditor só lê.
 *
 *   corrections.json   propostas de correção e decisões (com histórico)
 *   reviews.json       decisões sobre ocorrências (falso positivo, adiada, resolvida…) e perguntas validadas
 *   reprocessamento.json pedidos de nova extração preparados (nada é executado)
 *   politica.json      política de elegibilidade (modo simulação por omissão)
 *   cache/<prova>.json resultados por pergunta e por regra (auditoria incremental)
 *   runs/<id>/         uma auditoria: progress.json, summary.json, findings.ndjson, questions.ndjson
 *   latest.json        a última auditoria completa; history.json a evolução entre auditorias
 */
export function qualityDir(): string {
  return process.env.QQ_DATA_DIR || path.join(process.cwd(), "data", "question-quality");
}

export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8")) as T;
  } catch {
    return fallback;
  }
}

/** Escrita atómica (ficheiro temporário + rename, com novas tentativas no Windows). */
export function writeJsonAtomic(file: string, data: unknown, pretty = true): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, pretty ? JSON.stringify(data, null, 1) : JSON.stringify(data));
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (i >= 20 || !["EPERM", "EBUSY", "EACCES"].includes(String(code))) {
        fs.rmSync(tmp, { force: true });
        throw err;
      }
      const until = Date.now() + 100 * (i + 1);
      while (Date.now() < until) { /* espera curta: o Windows segura o ficheiro */ }
    }
  }
}

/**
 * Trinco simples entre processos (ficheiro criado com «wx») à volta de um ler-alterar-gravar: o painel e a auditoria
 * não apagam as decisões um do outro. Um trinco com mais de 60 s é de um processo que morreu e é retirado.
 */
export function withLock<T>(dir: string, name: string, fn: () => T, waitMs = 15000): T {
  fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, `${name}.lock`);
  const until = Date.now() + waitMs;
  for (;;) {
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: "wx" });
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      // trinco abandonado: só um processo o consegue renomear (operação atómica), e só esse o retira
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 60000) {
          const gone = `${lock}.${process.pid}.${Date.now()}.old`;
          try { fs.renameSync(lock, gone); fs.rmSync(gone, { force: true }); } catch { /* outro processo chegou primeiro */ }
          continue;
        }
      } catch { continue; }
      if (Date.now() > until) throw new Error(`${name} está a ser gravado por outro processo: tenta de novo daqui a pouco.`);
      const t = Date.now() + 50;
      while (Date.now() < t) { /* espera curta */ }
    }
  }
  try { return fn(); } finally { fs.rmSync(lock, { force: true }); }
}

export function readNdjson<T>(file: string): T[] {
  if (!fs.existsSync(file)) return [];
  const out: T[] = [];
  for (const line of fs.readFileSync(file, "utf-8").split("\n")) if (line.trim()) out.push(JSON.parse(line) as T);
  return out;
}

/** Tamanho total de uma pasta, em bytes. */
export function dirSize(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    total += e.isDirectory() ? dirSize(p) : fs.statSync(p).size;
  }
  return total;
}
