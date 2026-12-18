// Cliente mínimo de WebDriver BiDi (sem pacotes) para o Firefox: lança em modo headless com um perfil temporário,
// abre uma sessão e avalia JavaScript na página. Usado só nos ensaios de compatibilidade (scripts/bom-aluno/compat/).
import { spawn } from "node:child_process";
import fs from "node:fs";

export const FIREFOX = ["C:/Program Files/Mozilla Firefox/firefox.exe", "C:/Program Files (x86)/Mozilla Firefox/firefox.exe"].find((p) => fs.existsSync(p));

export async function launchFirefox(profileDir, port = 9444, { width = 1280, height = 900 } = {}) {
  if (!FIREFOX) throw new Error("Firefox não encontrado");
  fs.mkdirSync(profileDir, { recursive: true });
  // Sem pedidos de rede próprios do Firefox (atualizações, telemetria, páginas iniciais).
  fs.writeFileSync(`${profileDir}/user.js`, [
    'user_pref("app.update.enabled", false);', 'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
    'user_pref("toolkit.telemetry.enabled", false);', 'user_pref("browser.shell.checkDefaultBrowser", false);',
    'user_pref("browser.startup.homepage_override.mstone", "ignore");', 'user_pref("network.captive-portal-service.enabled", false);',
    'user_pref("browser.safebrowsing.malware.enabled", false);', 'user_pref("browser.safebrowsing.phishing.enabled", false);',
  ].join("\n"));
  const proc = spawn(FIREFOX, ["--headless", "--no-remote", "--profile", profileDir, `--remote-debugging-port=${port}`,
    `--width=${width}`, `--height=${height}`, "about:blank"], { stdio: "ignore" });
  for (let i = 0; i < 80; i++) {
    try {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/session`);
      await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
      const b = new Bidi(ws, proc);
      await b.send("session.new", { capabilities: { alwaysMatch: { acceptInsecureCerts: true } } });
      const tree = await b.send("browsingContext.getTree", {});
      b.context = tree.contexts[0].context;
      await b.send("session.subscribe", { events: ["log.entryAdded"] }).catch(() => { /* sem registos */ });
      return b;
    } catch { await new Promise((r) => setTimeout(r, 250)); }
  }
  try { proc.kill(); } catch { /* já terminou */ }
  throw new Error("o Firefox não abriu o WebDriver BiDi");
}

export class Bidi {
  constructor(ws, proc) {
    this.ws = ws; this.proc = proc; this.n = 0; this.pending = new Map(); this.logs = [];
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id); this.pending.delete(msg.id);
        msg.type === "error" ? rej(new Error(`${msg.error}: ${msg.message}`)) : res(msg.result);
      } else if (msg.method === "log.entryAdded") {
        const p = msg.params; if (p.level === "error") this.logs.push(p.text);
      }
    };
  }
  send(method, params) {
    const id = ++this.n;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => { this.pending.set(id, { res, rej }); setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); rej(new Error(`tempo esgotado: ${method}`)); } }, 30000); });
  }
  goto(url) { return this.send("browsingContext.navigate", { context: this.context, url, wait: "complete" }); }
  /** Avalia uma expressão e devolve o valor (serializado em JSON dentro da página). */
  async ev(expr) {
    const r = await this.send("script.evaluate", { expression: `(async () => JSON.stringify(await (${expr})))()`, target: { context: this.context }, awaitPromise: true, resultOwnership: "none" });
    if (r.type === "exception") throw new Error(r.exceptionDetails?.text || "exceção na página");
    const v = r.result?.value;
    return v === undefined ? undefined : JSON.parse(v);
  }
  async waitFor(expr, ms = 15000) {
    const t0 = Date.now();
    for (;;) {
      if (await this.ev(`!!(${expr})`).catch(() => false)) return true;
      if (Date.now() - t0 > ms) throw new Error(`à espera de: ${expr}`);
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  async screenshot(file) {
    const r = await this.send("browsingContext.captureScreenshot", { context: this.context, format: { type: "image/jpeg", quality: 0.7 } });
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
  }
  async setViewport(width, height) { await this.send("browsingContext.setViewport", { context: this.context, viewport: { width, height } }); }
  async close() {
    try { await this.send("session.end", {}); } catch { /* fechado */ }
    try { this.ws.close(); } catch { /* fechado */ }
    try { this.proc.kill(); } catch { /* já terminou */ }
  }
}
