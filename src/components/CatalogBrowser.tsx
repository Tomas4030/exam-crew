"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

interface CatalogExam {
  id: string;
  codigo: string;
  disciplina: string;
  schoolYear: string;
  ano: number;
  fase: "f1" | "f2" | "ee";
  faseNome: string;
  temEnunciado: boolean;
  temCriterios: boolean;
  jobs: { id: string; status: string; version?: string }[];
}

type RunState = { state: "waiting" | "running" | "done" | "error" | "skipped"; message?: string };

const FASES: { key: CatalogExam["fase"]; label: string }[] = [
  { key: "f1", label: "1.ª fase" },
  { key: "f2", label: "2.ª fase" },
  { key: "ee", label: "Época especial" },
];

function imported(e: CatalogExam) {
  return e.jobs.some((j) => j.status !== "error");
}

export default function CatalogBrowser() {
  const [exams, setExams] = useState<CatalogExam[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [subject, setSubject] = useState("");
  const [year, setYear] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [runs, setRuns] = useState<Record<string, RunState>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/catalog", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao ler o catálogo.");
      setExams(data.exams);
      setLoadError("");
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Erro de rede.");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const subjects = useMemo(() => {
    const seen = new Map<string, string>();
    for (const e of exams || []) seen.set(e.codigo, `${e.disciplina} (${e.codigo}) · ${e.schoolYear}.º ano`);
    return [...seen.entries()];
  }, [exams]);
  const years = useMemo(() => [...new Set((exams || []).map((e) => e.ano))].sort((a, b) => b - a), [exams]);

  const visible = useMemo(
    () => (exams || []).filter((e) => (!subject || e.codigo === subject) && (!year || String(e.ano) === year)),
    [exams, subject, year],
  );
  const bySubject = useMemo(() => {
    const groups = new Map<string, CatalogExam[]>();
    for (const e of visible) {
      if (!groups.has(e.codigo)) groups.set(e.codigo, []);
      groups.get(e.codigo)!.push(e);
    }
    return [...groups.values()];
  }, [visible]);

  const toggle = (id: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const selectableVisible = visible.filter((e) => e.temEnunciado && !imported(e));
  const allVisibleSelected = selectableVisible.length > 0 && selectableVisible.every((e) => selected.has(e.id));
  const toggleVisible = () => setSelected((prev) => {
    const next = new Set(prev);
    for (const e of selectableVisible) {
      if (allVisibleSelected) next.delete(e.id); else next.add(e.id);
    }
    return next;
  });

  async function processSelected() {
    const ids = (exams || []).filter((e) => selected.has(e.id)).map((e) => e.id);
    if (!ids.length) return;
    setBusy(true);
    setRuns(Object.fromEntries(ids.map((id) => [id, { state: "waiting" } as RunState])));
    // One paper at a time: each import downloads several PDFs from the Internet Archive.
    for (const id of ids) {
      setRuns((r) => ({ ...r, [id]: { state: "running" } }));
      try {
        const res = await fetch("/api/catalog/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id }),
        });
        const data = await res.json();
        if (res.status === 409 && data.already) {
          setRuns((r) => ({ ...r, [id]: { state: "skipped", message: "Já tinha sido importada." } }));
        } else if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        } else {
          const versions = data.jobs.map((j: { version: string }) => `V${j.version}`).join(" + ");
          const extra = (data.notes || []).join(" ");
          setRuns((r) => ({ ...r, [id]: { state: "done", message: `Na fila: ${versions}.${extra ? " " + extra : ""}` } }));
        }
      } catch (err) {
        setRuns((r) => ({ ...r, [id]: { state: "error", message: err instanceof Error ? err.message : "Erro." } }));
      }
    }
    setSelected(new Set());
    setBusy(false);
    void load();
  }

  if (loadError) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 p-6 text-red-700">
        <p className="font-semibold">{loadError}</p>
        <button onClick={() => void load()} className="mt-4 rounded-md border border-red-300 px-4 py-2 text-sm font-semibold">
          Tentar outra vez
        </button>
      </div>
    );
  }
  if (!exams) return <p className="text-lg text-[#53617f]">A ler o catálogo da exames.com…</p>;

  const runIds = Object.keys(runs);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end gap-5 rounded-lg border border-[#dce5f2] bg-white p-6">
        <label className="block">
          <span className="text-sm font-semibold">Disciplina</span>
          <select value={subject} onChange={(e) => setSubject(e.target.value)} className="mt-2 block h-11 rounded-md border border-[#b8c5d8] bg-white px-3">
            <option value="">Todas</option>
            {subjects.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="text-sm font-semibold">Ano</span>
          <select value={year} onChange={(e) => setYear(e.target.value)} className="mt-2 block h-11 rounded-md border border-[#b8c5d8] bg-white px-3">
            <option value="">Todos</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        <button
          type="button"
          onClick={toggleVisible}
          disabled={!selectableVisible.length || busy}
          className="h-11 rounded-md border border-[#0b66f6] px-4 text-sm font-semibold text-[#0b66f6] hover:bg-[#eef5ff] disabled:opacity-40"
        >
          {allVisibleSelected ? "Desmarcar as visíveis" : `Selecionar as visíveis por importar (${selectableVisible.length})`}
        </button>
        <div className="ml-auto flex items-center gap-4">
          <span className="text-sm text-[#53617f]">{selected.size} selecionada{selected.size === 1 ? "" : "s"}</span>
          <button
            type="button"
            onClick={() => void processSelected()}
            disabled={!selected.size || busy}
            className="h-12 rounded-md bg-[#0b66f6] px-8 text-base font-semibold text-white shadow-[0_12px_30px_rgba(11,102,246,0.18)] hover:bg-[#0052df] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? "A importar…" : "Processar selecionadas"}
          </button>
        </div>
      </div>

      {runIds.length > 0 && (
        <section className="rounded-lg border border-[#dce5f2] bg-white p-6" aria-live="polite">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-bold">Importação</h2>
            {!busy && <Link href="/exams" className="text-sm font-semibold text-[#0b66f6]">Ver processamentos →</Link>}
          </div>
          <ul className="space-y-2 text-sm">
            {runIds.map((id) => {
              const r = runs[id];
              const color = r.state === "error" ? "text-red-700" : r.state === "done" ? "text-emerald-700" : "text-[#53617f]";
              const label = { waiting: "à espera", running: "a descarregar…", done: "ok", error: "erro", skipped: "ignorada" }[r.state];
              return (
                <li key={id} className={color}>
                  <span className="font-mono font-semibold">{id}</span> · {label}{r.message ? ` · ${r.message}` : ""}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {bySubject.map((list) => {
        const first = list[0];
        const rows = [...new Set(list.map((e) => e.ano))].sort((a, b) => b - a);
        return (
          <section key={first.codigo} className="overflow-hidden rounded-lg border border-[#dce5f2] bg-white">
            <header className="flex items-baseline gap-3 border-b border-[#dce5f2] px-6 py-4">
              <h2 className="text-xl font-bold">{first.disciplina}</h2>
              <span className="text-sm text-[#53617f]">prova {first.codigo} · {first.schoolYear}.º ano</span>
            </header>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[#53617f]">
                  <th scope="col" className="w-24 px-6 py-3 font-semibold">Ano</th>
                  {FASES.map((f) => <th key={f.key} scope="col" className="px-4 py-3 font-semibold">{f.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map((ano) => (
                  <tr key={ano} className="border-t border-[#eef2f8]">
                    <th scope="row" className="px-6 py-3 text-left font-semibold">{ano}</th>
                    {FASES.map((f) => {
                      const e = list.find((x) => x.ano === ano && x.fase === f.key);
                      if (!e) return <td key={f.key} className="px-4 py-3 text-[#9aa6bb]">—</td>;
                      const done = imported(e);
                      const disabled = done || !e.temEnunciado || busy;
                      return (
                        <td key={f.key} className="px-4 py-3">
                          <label className={`flex items-center gap-3 ${disabled ? "" : "cursor-pointer"}`}>
                            <input
                              type="checkbox"
                              checked={selected.has(e.id)}
                              disabled={disabled}
                              onChange={() => toggle(e.id)}
                              aria-label={`${e.disciplina} ${ano} ${f.label}`}
                              className="h-5 w-5 accent-[#0b66f6]"
                            />
                            <span className="flex flex-wrap gap-1.5">
                              {done && (
                                <span className="rounded bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                                  importada{e.jobs.length > 1 ? ` (${e.jobs.length})` : ""}
                                </span>
                              )}
                              {!e.temCriterios && (
                                <span className="rounded bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">sem critérios</span>
                              )}
                              {!e.temEnunciado && (
                                <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">sem enunciado</span>
                              )}
                            </span>
                          </label>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        );
      })}
    </div>
  );
}
