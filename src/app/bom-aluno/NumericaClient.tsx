"use client";

import { useCallback, useEffect, useState } from "react";
import { validateNumRule, type NumRule, type NumRuleEntry } from "@/lib/bomAluno/numericCore";

type Row = NumRuleEntry & { key: string };
const LABEL = { proposta: "Proposta", aprovada: "Aprovada", rejeitada: "Rejeitada" } as const;
const btn = "rounded-lg border border-[#c9d2e3] px-4 py-2 text-sm font-semibold disabled:opacity-50";
const btnPrimary = "rounded-lg bg-[#07122f] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const input = "w-full rounded-lg border border-[#c9d2e3] px-3 py-2 text-sm";

export default function NumericaClient() {
  const [rows, setRows] = useState<Row[]>([]);
  const [filter, setFilter] = useState<"proposta" | "aprovada" | "rejeitada">("proposta");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [by, setBy] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/bom-aluno/numerica", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setRows(data.rules);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const post = async (body: Record<string, unknown>) => {
    setBusy(true);
    setInfo("");
    try {
      const res = await fetch("/api/bom-aluno/numerica", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setError("");
      return data;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setBusy(false);
      await load();
    }
  };

  const shown = rows.filter((r) => r.status === filter);
  const count = (s: string) => rows.filter((r) => r.status === s).length;

  return (
    <div className="w-full min-w-0 space-y-8">
      {error && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {info && <p className="rounded-lg bg-[#eef4ff] px-4 py-3 text-sm text-[#07122f]">{info}</p>}
      <section className="rounded-2xl border border-[#e3e8f2] bg-white p-6">
        <div className="flex flex-wrap items-end gap-4">
          <label className="text-sm text-[#53617f]">
            Responsável (regista as decisões)
            <input className={`${input} mt-1 w-56`} value={by} onChange={(e) => setBy(e.target.value)} placeholder="o teu nome" />
          </label>
          <button
            className={btn}
            disabled={busy}
            onClick={async () => {
              const r = await post({ action: "generate" });
              if (r) setInfo(`Propostas: ${r.proposals} detetadas em ${r.candidates} itens com resposta oficial; novas ${r.added}, atualizadas ${r.replaced}, já existentes ${r.kept}.`);
            }}
          >
            Gerar propostas (lê as provas locais)
          </button>
          {(["proposta", "aprovada", "rejeitada"] as const).map((s) => (
            <button key={s} className={filter === s ? btnPrimary : btn} onClick={() => setFilter(s)}>
              {LABEL[s]} ({count(s)})
            </button>
          ))}
        </div>
      </section>
      {shown.length === 0 && !error && <p className="text-[#53617f]">Sem regras neste estado.</p>}
      {shown.map((r) => (
        <RuleCard key={`${r.key}:${r.rev}:${r.status}`} r={r} by={by} busy={busy} post={post} />
      ))}
    </div>
  );
}

function RuleCard({ r, by, busy, post }: { r: Row; by: string; busy: boolean; post: (b: Record<string, unknown>) => Promise<unknown> }) {
  const [text, setText] = useState(JSON.stringify(r.rule, null, 2));
  let parsed: NumRule | null = null;
  let errors: string[] = [];
  try {
    parsed = JSON.parse(text) as NumRule;
    errors = validateNumRule(parsed);
  } catch (e) {
    errors = [`JSON inválido: ${e instanceof Error ? e.message : String(e)}`];
  }
  const ok = parsed !== null && errors.length === 0;
  return (
    <section className="rounded-2xl border border-[#e3e8f2] bg-white p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="break-all font-mono text-base font-bold text-[#07122f]">{r.key}</h2>
        <span className="rounded-full bg-[#eef4ff] px-3 py-1 text-xs font-semibold text-[#0b66f6]">{LABEL[r.status]}</span>
      </div>
      <p className="mt-2 text-sm text-[#53617f]">
        Resposta oficial lida: <b className="text-[#07122f]">{r.proposedFrom || "—"}</b> · revisão {r.rev}
        {r.approvedBy ? ` · aprovada por ${r.approvedBy}` : ""}
      </p>
      <textarea className={`${input} mt-3 font-mono text-xs`} rows={9} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      <p className="mt-1 text-xs text-[#53617f]">
        answers (valor ou «p/q» e unidade), tolerance (abs, rel), rounding (decimals ou sig, required), units (required, accepted com fator), demonstration.
        Com demonstration a pergunta continua em autoavaliação.
      </p>
      {errors.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-sm text-red-700">
          {errors.map((e, i) => <li key={i}>{e}</li>)}
        </ul>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <button className={btn} disabled={busy || !by.trim() || !ok} onClick={() => post({ action: "save", key: r.key, by, rule: parsed })}>
          Guardar como proposta
        </button>
        <button className={btnPrimary} disabled={busy || !by.trim() || !ok} onClick={() => post({ action: "approve", key: r.key, by, rule: parsed })}>
          Aprovar
        </button>
        {r.status !== "rejeitada" && (
          <button className={btn} disabled={busy || !by.trim()} onClick={() => post({ action: "reject", key: r.key, by })}>
            Rejeitar
          </button>
        )}
      </div>
    </section>
  );
}
