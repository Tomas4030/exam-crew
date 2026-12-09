"use client";

import { useState } from "react";

const SLOTS = [
  { phase: "1", fields: [["f1v1", "Versão 1"], ["f1v2", "Versão 2"], ["f1crit", "Critérios"]] },
  { phase: "2", fields: [["f2v1", "Versão 1"], ["f2v2", "Versão 2"], ["f2crit", "Critérios"]] },
] as const;

/** One exam year by hand: 1.ª and 2.ª fase, each with versão 1, versão 2 and the criteria PDF. */
export default function UploadSetForm() {
  const [year, setYear] = useState("");
  const [schoolYear, setSchoolYear] = useState("12");
  const [files, setFiles] = useState<Record<string, File | undefined>>({});
  const [status, setStatus] = useState<"idle" | "uploading" | "done" | "error">("idle");
  const [message, setMessage] = useState("");

  const pick = (field: string, file?: File) => setFiles((prev) => ({ ...prev, [field]: file }));
  const phaseHasExam = (p: string) => !!(files[`f${p}v1`] || files[`f${p}v2`]);
  const missingCriteria = ["1", "2"].filter((p) => phaseHasExam(p) && !files[`f${p}crit`]);
  const anyExam = phaseHasExam("1") || phaseHasExam("2");
  const yearOk = /^20\d{2}$/.test(year.trim());
  const canSend = yearOk && anyExam && !missingCriteria.length && status !== "uploading";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSend) return;
    setStatus("uploading");
    setMessage("");
    const body = new FormData();
    body.append("year", year.trim());
    body.append("schoolYear", schoolYear);
    for (const [field, file] of Object.entries(files)) if (file) body.append(field, file);
    try {
      const res = await fetch("/api/exams/upload-set", { method: "POST", body });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro no upload.");
      setStatus("done");
      setMessage(`${data.total} ${data.total === 1 ? "exame enviado" : "exames enviados"} para processamento.`);
      setFiles({});
      (event.target as HTMLFormElement).reset();
    } catch (err) {
      setStatus("error");
      setMessage(err instanceof Error ? err.message : "Erro de rede.");
    }
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <p className="text-base text-[#53617f]">
        Para quando o site do IAVE está em baixo. Cada versão fica como um exame próprio, com a chave de respostas
        da sua versão, e no quiz aparece um botão para trocar entre a versão 1 e a versão 2 da mesma fase.
      </p>

      <div className="flex flex-wrap gap-6">
      <label className="block">
        <span className="text-sm font-semibold text-[#07122f]">Ano do exame</span>
        <input
          value={year}
          onChange={(e) => setYear(e.target.value)}
          inputMode="numeric"
          placeholder="2022"
          className="mt-2 block h-12 w-40 rounded-md border border-[#b8c5d8] px-4 text-lg outline-none focus:border-[#0b66f6]"
        />
      </label>
      <label className="block">
        <span className="text-sm font-semibold text-[#07122f]">Ano de escolaridade</span>
        <select
          value={schoolYear}
          onChange={(e) => setSchoolYear(e.target.value)}
          className="mt-2 block h-12 w-40 rounded-md border border-[#b8c5d8] bg-white px-4 text-lg outline-none focus:border-[#0b66f6]"
        >
          {["12", "11", "10", "9"].map((y) => <option key={y} value={y}>{y}.º ano</option>)}
        </select>
      </label>
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        {SLOTS.map(({ phase, fields }) => (
          <fieldset key={phase} className="rounded-lg border border-[#dce5f2] p-5">
            <legend className="px-2 text-lg font-bold text-[#07122f]">{phase}.ª fase</legend>
            <div className="space-y-4">
              {fields.map(([field, label]) => (
                <label key={field} className="block">
                  <span className="text-sm font-semibold text-[#07122f]">{label}</span>
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    onChange={(e) => pick(field, e.target.files?.[0])}
                    className="mt-1 block w-full text-sm text-[#53617f] file:mr-3 file:rounded-md file:border-0 file:bg-[#eaf2ff] file:px-4 file:py-2 file:font-semibold file:text-[#0b66f6]"
                  />
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </div>

      {missingCriteria.length > 0 && (
        <p className="rounded-md bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
          Falta o PDF dos critérios da {missingCriteria.map((p) => `${p}.ª fase`).join(" e da ")}.
        </p>
      )}

      <button
        type="submit"
        disabled={!canSend}
        className="inline-flex h-14 items-center justify-center rounded-md bg-[#0b66f6] px-10 text-lg font-semibold text-white transition hover:bg-[#0052df] disabled:cursor-not-allowed disabled:opacity-40"
      >
        {status === "uploading" ? "A enviar…" : "Enviar conjunto"}
      </button>

      {message && (
        <p className={`rounded-md px-4 py-3 text-sm font-medium ${status === "error" ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700"}`}>
          {message}
        </p>
      )}
    </form>
  );
}
