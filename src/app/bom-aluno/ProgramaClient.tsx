"use client";

import { useCallback, useEffect, useState } from "react";
import type { ProgramRecord, ProgramStatus } from "@/lib/bomAluno/program";
import { summarizeSimulation, validateSimulation, type SimStructure } from "@/lib/bomAluno/simulation";

const LABEL: Record<ProgramStatus, string> = {
  documento_encontrado: "Documento encontrado",
  mapeamento_em_revisao: "Mapeamento em revisão",
  treino_validado: "Treino validado",
  simulacao_validada: "Simulação validada",
};
const NEXT: Record<ProgramStatus, ProgramStatus | null> = {
  documento_encontrado: "mapeamento_em_revisao",
  mapeamento_em_revisao: "treino_validado",
  treino_validado: "simulacao_validada",
  simulacao_validada: null,
};
const btn = "rounded-lg border border-[#c9d2e3] px-4 py-2 text-sm font-semibold disabled:opacity-50";
const btnPrimary = "rounded-lg bg-[#07122f] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const input = "w-full rounded-lg border border-[#c9d2e3] px-3 py-2 text-sm";

const safeHref = (u: string) => (/^https:\/\//i.test(u) ? u : undefined);

export default function ProgramaClient() {
  const [programs, setPrograms] = useState<ProgramRecord[]>([]);
  const [exportable, setExportable] = useState<{ code: string; year: number; status: string; fromSnapshot?: boolean }[]>([]);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [by, setBy] = useState("");
  const [seedYear, setSeedYear] = useState(String(new Date().getFullYear() + (new Date().getMonth() >= 7 ? 1 : 0)));
  const [seedCodes, setSeedCodes] = useState("623, 715");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/bom-aluno/programa", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setPrograms(data.programs);
      setExportable(data.exportable);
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
      const res = await fetch("/api/bom-aluno/programa", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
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
          <label className="text-sm text-[#53617f]">
            Ano do exame
            <input className={`${input} mt-1 w-24`} value={seedYear} onChange={(e) => setSeedYear(e.target.value)} inputMode="numeric" />
          </label>
          <label className="text-sm text-[#53617f]">
            Códigos das provas
            <input className={`${input} mt-1 w-40`} value={seedCodes} onChange={(e) => setSeedCodes(e.target.value)} />
          </label>
          <button
            className={btn}
            disabled={busy || !by.trim() || !/^\d{4}$/.test(seedYear.trim())}
            onClick={async () => {
              const codes = seedCodes.split(/[\s,;]+/).filter(Boolean);
              const r = await post({ action: "seed", by, year: Number(seedYear), codes });
              if (r) setInfo(`Semente: criados ${r.created.join(", ") || "nenhum"}; já existiam ${r.skipped.join(", ") || "nenhum"}.`);
            }}
          >
            Criar semente ({seedCodes.trim() || "—"} de {seedYear})
          </button>
          <button
            className={btnPrimary}
            disabled={busy}
            onClick={async () => {
              if (!window.confirm("Isto faz pedidos de rede aos sites oficiais permitidos (EduQA/IAVE). Continuar?")) return;
              const r = await post({ action: "discover", confirm: true });
              if (r) setInfo(`Descoberta: ${r.candidates} documentos candidatos, ${r.entries.length} analisados, ${r.errors.length} erros.`);
            }}
          >
            Procurar documentos (usa a rede)
          </button>
        </div>
        <p className="mt-3 text-xs text-[#53617f]">
          Exportáveis agora: {exportable.length ? exportable.map((e) => `${e.code}/${e.year} (${e.status}${e.fromSnapshot ? ", instantâneo aprovado" : ""})`).join(", ") : "nenhum"}.
        </p>
      </section>

      {programs.length === 0 && !error && <p className="text-[#53617f]">Sem programas. Cria a semente ou procura documentos.</p>}
      {programs.map((p) => (
        <ProgramCard key={`${p.year}/${p.code}`} p={p} by={by} busy={busy} post={post} />
      ))}
    </div>
  );
}

function ProgramCard({ p, by, busy, post }: { p: ProgramRecord; by: string; busy: boolean; post: (b: Record<string, unknown>) => Promise<unknown> }) {
  const [topics, setTopics] = useState(p.eligibleTopics.join("\n"));
  const [notes, setNotes] = useState(p.structure.notes);
  const [duration, setDuration] = useState(p.duration == null ? "" : String(p.duration));
  const [materials, setMaterials] = useState(p.materials.join(", "));
  const [simText, setSimText] = useState(p.simulation ? JSON.stringify(p.simulation, null, 2) : "");
  const next = NEXT[p.status];
  const validated = p.status === "treino_validado" || p.status === "simulacao_validada";
  const lastChange = [...p.history].reverse().find((h) => h.diff);
  const ids = { year: p.year, code: p.code, by };
  const fields = {
    eligibleTopics: topics.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
    structure: { ...p.structure, notes },
    duration: duration.trim() || null,
    materials: materials.split(",").map((s) => s.trim()).filter(Boolean),
  };
  const simDisabled = p.status === "simulacao_validada";
  const sim = (() => {
    if (!simText.trim()) return { empty: true as const };
    try {
      const parsed = JSON.parse(simText) as SimStructure;
      const v = validateSimulation(parsed, fields.eligibleTopics);
      return { empty: false as const, parsed, v, json: true as const };
    } catch (e) {
      return { empty: false as const, json: false as const, parseError: e instanceof Error ? e.message : String(e) };
    }
  })();
  const simPayload = sim.empty ? { simulation: null } : sim.json ? { simulation: sim.parsed } : {};
  const simBlocked = !sim.empty && !sim.json;
  const href = safeHref(p.source.url);

  return (
    <section className="rounded-2xl border border-[#e3e8f2] bg-white p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold text-[#07122f]">
          Prova {p.code} · {p.year}
        </h2>
        <span className="rounded-full bg-[#eef4ff] px-3 py-1 text-xs font-semibold text-[#0b66f6]">{LABEL[p.status]}</span>
      </div>
      <dl className="mt-4 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs uppercase text-[#53617f]">Documento</dt>
          <dd className="break-all">{href ? <a className="text-[#0b66f6] underline" href={href} target="_blank" rel="noreferrer noopener">{p.source.url}</a> : p.source.url || "—"}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase text-[#53617f]">Entidade · obtido · página</dt>
          <dd className="break-all">{p.source.entity} · {p.source.fetchedAt ? new Date(p.source.fetchedAt).toLocaleString("pt-PT") : "ainda não obtido"} · {p.source.page || "—"}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-xs uppercase text-[#53617f]">Excerto · sha256</dt>
          <dd>{p.source.excerpt || "—"} <span className="break-all font-mono text-xs text-[#53617f]">{p.source.sha256 || "sem sha256"}</span></dd>
        </div>
        {p.retifications && p.retifications.length > 0 && (
          <div className="sm:col-span-2">
            <dt className="text-xs uppercase text-[#53617f]">Retificações</dt>
            <dd>{p.retifications.map((r) => <div key={r.url} className="break-all">{r.url}</div>)}</dd>
          </div>
        )}
        {p.approvedBy && (
          <div>
            <dt className="text-xs uppercase text-[#53617f]">Aprovado por</dt>
            <dd>{p.approvedBy} · {p.approvedAt ? new Date(p.approvedAt).toLocaleString("pt-PT") : ""}</dd>
          </div>
        )}
      </dl>

      {lastChange?.diff && (
        <div className="mt-4 rounded-lg border border-[#f3d9a4] bg-[#fff8e8] p-4 text-sm">
          <p className="font-semibold">Última diferença ({lastChange.action}, {new Date(lastChange.at).toLocaleString("pt-PT")})</p>
          <p className="mt-1">{lastChange.diff.summary}</p>
          {lastChange.diff.removed.map((l, i) => <p key={`r${i}`} className="text-red-700">− {l}</p>)}
          {lastChange.diff.added.map((l, i) => <p key={`a${i}`} className="text-green-700">+ {l}</p>)}
          {p.status === "mapeamento_em_revisao" && lastChange.from && (lastChange.from === "treino_validado" || lastChange.from === "simulacao_validada") && (
            <p className="mt-2 text-xs text-[#53617f]">A versão aprovada anterior continua guardada e em vigor até aprovares esta.</p>
          )}
        </div>
      )}

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <label className="text-sm text-[#53617f] sm:col-span-2">
          Temas elegíveis (um identificador por linha; decisão tua)
          <textarea className={`${input} mt-1 font-mono`} rows={4} value={topics} disabled={validated} onChange={(e) => setTopics(e.target.value)} />
        </label>
        <label className="text-sm text-[#53617f] sm:col-span-2">
          Estrutura / notas
          <textarea className={`${input} mt-1`} rows={3} value={notes} disabled={validated} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <label className="text-sm text-[#53617f]">
          Duração
          <input className={`${input} mt-1`} value={duration} disabled={validated} onChange={(e) => setDuration(e.target.value)} />
        </label>
        <label className="text-sm text-[#53617f]">
          Materiais (separados por vírgula)
          <input className={`${input} mt-1`} value={materials} disabled={validated} onChange={(e) => setMaterials(e.target.value)} />
        </label>
      </div>

      <div className="mt-6 rounded-lg border border-[#e3e8f2] p-4">
        <p className="text-sm font-semibold text-[#07122f]">
          Estrutura oficial da simulação{sim.empty ? "" : sim.json && sim.parsed.synthetic ? " · ENSAIO (sintética, não oficial)" : ""}
        </p>
        <p className="mt-1 text-xs text-[#53617f]">
          JSON: version, durationMin, toleranceMin, totalPoints, scale, materials, groups (slots com id, points, fmt, eval, topics, grade; choose) e bestOf.
          Só uma estrutura válida permite «Simulação validada». Os temas dos slots têm de estar nos temas elegíveis.
        </p>
        <textarea className={`${input} mt-2 font-mono text-xs`} rows={10} value={simText} disabled={simDisabled} onChange={(e) => setSimText(e.target.value)} spellCheck={false} />
        {!simDisabled && sim.empty && (
          <button
            className={`${btn} mt-2`}
            onClick={() =>
              setSimText(JSON.stringify({ version: 1, durationMin: 120, toleranceMin: 30, totalPoints: 200, scale: { max: 20, decimals: 1 }, materials: [], groups: [{ id: "g1", label: "Grupo I", slots: [{ id: "g1-1", points: 200 }] }] }, null, 2))
            }
          >
            Inserir modelo
          </button>
        )}
        {!sim.empty && !sim.json && <p className="mt-2 text-sm text-red-700">JSON inválido: {sim.parseError}</p>}
        {!sim.empty && sim.json && !sim.v.ok && (
          <ul className="mt-2 list-disc pl-5 text-sm text-red-700">
            {sim.v.errors.map((e, i) => <li key={i}>{e}</li>)}
          </ul>
        )}
        {!sim.empty && sim.json && sim.v.ok && (
          <ul className="mt-2 list-disc pl-5 text-sm text-green-800">
            {summarizeSimulation(sim.parsed).map((l, i) => <li key={i}>{l}</li>)}
          </ul>
        )}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {!validated && (
          <button className={btn} disabled={busy || !by.trim() || simBlocked} onClick={() => post({ action: "mapping", ...ids, ...fields, ...simPayload })}>
            Guardar mapeamento
          </button>
        )}
        {next && !validated && (
          <button className={btnPrimary} disabled={busy || !by.trim() || simBlocked} onClick={() => post({ action: "transition", ...ids, ...fields, ...simPayload, to: next })}>
            Passar a «{LABEL[next]}»
          </button>
        )}
        {next && validated && (
          <button className={btnPrimary} disabled={busy || !by.trim() || simBlocked} onClick={() => post({ action: "transition", ...ids, ...simPayload, to: next })}>
            Passar a «{LABEL[next]}»
          </button>
        )}
        {validated && (
          <button className={btn} disabled={busy || !by.trim()} onClick={() => post({ action: "transition", ...ids, to: "mapeamento_em_revisao", note: "reaberto" })}>
            Reabrir para revisão
          </button>
        )}
      </div>

      <details className="mt-4 text-sm">
        <summary className="cursor-pointer text-[#53617f]">Histórico ({p.history.length})</summary>
        <ul className="mt-2 space-y-1">
          {[...p.history].reverse().map((h, i) => (
            <li key={i}>
              {new Date(h.at).toLocaleString("pt-PT")} · {h.action} · {h.by} · {h.from ?? "—"} → {h.to}
              {h.note ? ` · ${h.note}` : ""}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
