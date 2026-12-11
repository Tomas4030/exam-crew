"use client";

import { useCallback, useEffect, useState } from "react";

type Status = "pending" | "downloading" | "queued" | "processing" | "criteria" | "done" | "review" | "failed" | "skipped";

interface GradeReport {
  grade: string;
  catalog: number;
  processable: number;
  digital: number;
  notProcessable: number;
  inSystem: number;
  preserved: number;
  covered: number;
  coveragePct: number;
  existingJobs: number;
  existingReview: number;
  existingFailed: number;
  onlyInSystem: number;
  exercises: number;
  run: Record<Status, number> & { toImport: number; toFix: number };
}

interface Item {
  unit: string;
  action: string;
  label: string;
  grade: string;
  status: Status;
  attempts: number;
  jobId?: string;
  reason?: string;
  issues?: string[];
  questions?: number;
  costUsd?: number;
  papers: string[];
  criteria?: string;
  sha256?: string;
}

interface Report {
  generatedAt: string;
  catalogFetchedAt: string;
  totals: GradeReport;
  grades: GradeReport[];
  run?: {
    id: string;
    name: string;
    state: "running" | "paused" | "done";
    createdAt: string;
    parallel: number;
    maxAttempts: number;
    costUsd: number;
    estimatedCostUsd: number;
    audit: { catalogUnits: number; catalogDocuments: number; existingJobs: number; duplicateGroups: number; archivedDuplicates: string[]; backupDir: string | null; excludedOtherRun: number };
    log: { at: string; msg: string }[];
    items: Item[];
  };
}

const LABEL: Record<Status, string> = {
  pending: "Por importar",
  downloading: "A descarregar",
  queued: "Na fila",
  processing: "A processar",
  criteria: "Critérios",
  done: "Concluídas",
  review: "Para revisão",
  failed: "Falhas",
  skipped: "Ignoradas",
};

const gradeName = (g: string) => (g === "total" ? "Total" : g === "?" ? "Sem ano" : `${g}.º ano`);

export default function EduqaRuns() {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<Status | "all">("all");

  const load = useCallback(async () => {
    try {
      const runs = await fetch("/api/eduqa/runs", { cache: "no-store" }).then((r) => r.json());
      const url = Array.isArray(runs) && runs[0] ? `/api/eduqa/runs/${runs[0].id}` : "/api/eduqa/report";
      const res = await fetch(url, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setReport(data);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 15_000);
    return () => clearInterval(t);
  }, [load]);

  const act = async (body: () => Promise<Response>) => {
    setBusy(true);
    try {
      const res = await body();
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const run = report?.run;
  const items = (run?.items || []).filter((i) => filter === "all" || i.status === filter);

  return (
    <div className="w-full min-w-0 space-y-8">
      {error && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {!report && !error && <p className="text-[#53617f]">A auditar o sistema contra o arquivo…</p>}

      {report && (
        <section className="rounded-2xl border border-[#e3e8f2] bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-[#07122f]">{run ? run.name : "Auditoria (sem run)"}</h2>
              <p className="text-sm text-[#53617f]">
                {run ? `Estado: ${run.state === "running" ? "a correr" : run.state === "paused" ? "em pausa" : "terminada"} · ${run.parallel} em paralelo · até ${run.maxAttempts} tentativas · ` : ""}
                Catálogo lido a {new Date(report.catalogFetchedAt).toLocaleString("pt-PT")}
              </p>
            </div>
            <div className="flex gap-2">
              {run && run.state === "running" && (
                <button disabled={busy} onClick={() => act(() => fetch(`/api/eduqa/runs/${run.id}`, { method: "POST", body: JSON.stringify({ action: "pause" }) }))} className="rounded-lg border border-[#c9d2e3] px-4 py-2 text-sm font-semibold">Pausar</button>
              )}
              {run && run.state === "paused" && (
                <button disabled={busy} onClick={() => act(() => fetch(`/api/eduqa/runs/${run.id}`, { method: "POST", body: JSON.stringify({ action: "resume" }) }))} className="rounded-lg bg-[#07122f] px-4 py-2 text-sm font-semibold text-white">Retomar</button>
              )}
              {(!run || run.state === "done") && (
                <button disabled={busy} onClick={() => act(() => fetch("/api/eduqa/runs", { method: "POST", body: "{}" }))} className="rounded-lg bg-[#07122f] px-4 py-2 text-sm font-semibold text-white">Nova run</button>
              )}
            </div>
          </div>

          {run && (
            <dl className="mt-6 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
              <Stat label="Provas no arquivo" value={run.audit.catalogUnits} />
              <Stat label="Duplicados arquivados" value={run.audit.archivedDuplicates.length} />
              <Stat label="Custo real" value={`$${run.costUsd.toFixed(2)}`} />
              <Stat label="Custo estimado restante" value={`$${run.estimatedCostUsd.toFixed(2)}`} />
            </dl>
          )}

          <div className="mt-6 overflow-x-auto">
            <table className="w-full min-w-[64rem] text-right text-sm [&_td]:px-2 [&_th]:px-2 [&_th]:align-bottom">
              <thead className="text-xs uppercase text-[#53617f]">
                <tr>
                  <th className="py-2 text-left">Ano</th>
                  <th>No arquivo</th>
                  <th>Processáveis</th>
                  <th>Digitais</th>
                  <th>No sistema</th>
                  <th>Preservadas</th>
                  <th>Cobertura</th>
                  <th>Exercícios</th>
                  <th>Por importar</th>
                  <th>A processar</th>
                  <th>Por corrigir</th>
                  <th>Concluídas (run)</th>
                  <th>Revisão</th>
                  <th>Falhas</th>
                </tr>
              </thead>
              <tbody>
                {[...report.grades, report.totals].map((g) => (
                  <tr key={g.grade} className={g.grade === "total" ? "border-t-2 border-[#07122f] font-bold" : "border-t border-[#eef1f6]"}>
                    <td className="py-2 text-left">{gradeName(g.grade)}</td>
                    <td>{g.catalog}</td>
                    <td>{g.processable}</td>
                    <td>{g.digital}</td>
                    <td>{g.inSystem}</td>
                    <td>{g.preserved}</td>
                    <td>{g.coveragePct.toFixed(1)}%</td>
                    <td>{g.exercises}</td>
                    <td>{g.run.toImport}</td>
                    <td>{g.run.downloading + g.run.queued + g.run.processing + g.run.criteria}</td>
                    <td>{g.run.toFix + g.existingFailed}</td>
                    <td>{g.run.done}</td>
                    <td>{g.run.review + g.existingReview}</td>
                    <td>{g.run.failed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {run && (
        <section className="rounded-2xl border border-[#e3e8f2] bg-white p-6">
          <div className="mb-4 flex flex-wrap gap-2">
            {(["all", ...Object.keys(LABEL)] as (Status | "all")[]).map((s) => (
              <button key={s} onClick={() => setFilter(s)} className={`rounded-full px-3 py-1 text-xs font-semibold ${filter === s ? "bg-[#07122f] text-white" : "bg-[#eef1f6] text-[#07122f]"}`}>
                {s === "all" ? `Todas (${run.items.length})` : `${LABEL[s]} (${run.items.filter((i) => i.status === s).length})`}
              </button>
            ))}
          </div>
          <div className="max-h-[32rem] overflow-y-auto">
            <table className="w-full text-sm">
              <tbody>
                {items.slice(0, 400).map((i) => (
                  <tr key={i.unit} className="border-t border-[#eef1f6] align-top">
                    <td className="py-2 pr-3 whitespace-nowrap">{gradeName(i.grade)}</td>
                    <td className="py-2 pr-3">
                      <div className="font-medium text-[#07122f]">{i.label}</div>
                      <div className="text-xs text-[#53617f]">
                        {i.action === "fix-criteria" ? "Corrigir critérios" : i.action === "reimport" ? "Reimportar" : "Importar"}
                        {i.papers[0] && <> · <a className="underline" href={i.papers[0]} target="_blank" rel="noreferrer">enunciado</a></>}
                        {i.criteria && <> · <a className="underline" href={i.criteria} target="_blank" rel="noreferrer">critérios</a></>}
                        {i.jobId && <> · <a className="underline" href={`/exams/${i.jobId}`}>{i.jobId}</a></>}
                      </div>
                      {(i.reason || i.issues?.length) && <div className="mt-1 text-xs text-[#8a5a00]">{[i.reason, ...(i.issues || [])].filter(Boolean).join(" ")}</div>}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap">{LABEL[i.status]}{i.attempts ? ` (${i.attempts})` : ""}</td>
                    <td className="py-2 text-right whitespace-nowrap">{i.questions != null ? `${i.questions} ex.` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {items.length > 400 && <p className="mt-2 text-xs text-[#53617f]">A mostrar 400 de {items.length}.</p>}
          </div>
        </section>
      )}

      {run && (
        <section className="rounded-2xl border border-[#e3e8f2] bg-white p-6">
          <h3 className="mb-3 font-bold text-[#07122f]">Registo</h3>
          <ul className="max-h-72 space-y-1 overflow-y-auto text-xs text-[#53617f]">
            {[...run.log].reverse().map((l, n) => (
              <li key={n}><span className="text-[#9aa5bd]">{new Date(l.at).toLocaleTimeString("pt-PT")}</span> {l.msg}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl bg-[#f6f8fc] px-4 py-3">
      <dt className="text-xs text-[#53617f]">{label}</dt>
      <dd className="text-xl font-bold text-[#07122f]">{value}</dd>
    </div>
  );
}
