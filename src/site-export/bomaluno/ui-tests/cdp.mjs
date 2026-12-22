// Cliente mínimo do DevTools Protocol (sem pacotes): lança o Chrome/Edge headless e controla separadores.
import { spawn } from "node:child_process";
import fs from "node:fs";

export const CHROME = process.env.BA_BROWSER && fs.existsSync(process.env.BA_BROWSER) ? process.env.BA_BROWSER : ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));

export async function launch(userDir, port = 9333) {
  const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${userDir}`, "--headless=new", "--no-first-run", "--no-default-browser-check",
    "--disable-gpu", "--window-size=1280,900", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "about:blank"];
  const proc = spawn(CHROME, args, { stdio: "ignore" });
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); if (r.ok) return { proc, port }; } catch { /* a arrancar */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("o browser não arrancou");
}

export class Tab {
  constructor(ws, id, port) { this.ws = ws; this.id = id; this.port = port; this.n = 0; this.pending = new Map(); this.listeners = []; this.console = []; this.requests = []; this.failed = []; }
  static async open(port, url) {
    const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
    const ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const tab = new Tab(ws, t.id, port);
    ws.onmessage = (m) => tab.onMsg(JSON.parse(m.data));
    await tab.send("Page.enable"); await tab.send("Runtime.enable"); await tab.send("Network.enable"); await tab.send("Log.enable");
    if (url) await tab.goto(url);
    return tab;
  }
  onMsg(msg) {
    if (msg.id && this.pending.has(msg.id)) { const { res, rej } = this.pending.get(msg.id); this.pending.delete(msg.id); msg.error ? rej(new Error(msg.error.message)) : res(msg.result); return; }
    const p = msg.params || {};
    if (msg.method === "Runtime.consoleAPICalled" && (p.type === "error" || p.type === "warning")) this.console.push({ type: p.type, text: (p.args || []).map((a) => a.value ?? a.description ?? "").join(" ") });
    if (msg.method === "Runtime.exceptionThrown") this.console.push({ type: "exception", text: p.exceptionDetails?.exception?.description || p.exceptionDetails?.text });
    if (msg.method === "Log.entryAdded" && p.entry.level === "error") this.console.push({ type: "log-error", text: p.entry.text + " " + (p.entry.url || "") });
    if (msg.method === "Network.requestWillBeSent") this.requests.push({ url: p.request.url, method: p.request.method, post: p.request.postData });
    if (msg.method === "Network.responseReceived" && /api\.php/.test(p.response.url)) { (this.responses = this.responses || []).push({ url: p.response.url.replace(/^.*api\.php/, ""), status: p.response.status, id: p.requestId }); if (p.response.status !== 200) setTimeout(() => this.send("Network.getResponseBody", { requestId: p.requestId }).then((b) => { const r = this.responses.filter((x) => x.id === p.requestId)[0]; if (r) r.body = b.body.slice(0, 200); }).catch(() => {}), 200); }
    if (msg.method === "Network.loadingFailed") this.failed.push({ id: p.requestId, error: p.errorText });
  }
  send(method, params = {}) {
    const id = ++this.n;
    return new Promise((res, rej) => { this.pending.set(id, { res, rej }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  async goto(url) { await this.send("Page.navigate", { url }); await this.sleep(600); await this.waitFor("document.readyState === 'complete'", 15000); }
  async ev(expr) {
    const r = await this.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error("ev: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text) + " :: " + expr.slice(0, 120));
    return r.result.value;
  }
  sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
  async waitFor(expr, ms = 8000, what) {
    const t0 = Date.now();
    for (;;) {
      let v = false;
      try { v = await this.ev(expr); } catch { v = false; }
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error("tempo esgotado à espera de: " + (what || expr));
      await this.sleep(150);
    }
  }
  async shot(file, quality = 55) {
    const r = await this.send("Page.captureScreenshot", { format: "jpeg", quality });
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
  }
  async type(text) { await this.send("Input.insertText", { text }); }
  async viewport(w, h, mobile) { await this.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: !!mobile }); }
  async initScript(source) { await this.send("Page.addScriptToEvaluateOnNewDocument", { source }); }
  async offline(on) { await this.send("Network.emulateNetworkConditions", { offline: on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); }
  async close() { try { this.ws.close(); await fetch(`http://127.0.0.1:${this.port}/json/close/${this.id}`); } catch { /* ignorar */ } }
}
