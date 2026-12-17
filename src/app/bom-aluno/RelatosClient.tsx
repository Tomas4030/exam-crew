"use client";

import { useCallback, useEffect, useState } from "react";
import type { GroupState, GroupView } from "@/lib/bomAluno/reports";

const LABEL: Record<GroupState, string> = {
  por_rever: "Por rever",
  em_analise: "Em análise",
  arquivado: "Arquivado",
  rejeitado: "Rejeitado",
  duplicado: "Duplicado",
  aprovado: "Aprovado",
  enviado: "Enviado",
};
const CAT: Record<string, string> = {
  enunciado_incompleto: "Enunciado incompleto",
  figura_em_falta: "Figura em falta",
  formatacao: "Formatação",
  tema: "Tema",
  chave: "Chave",
  criterios: "Critérios",
  outro: "Outro",
};
const btn = "rounded-lg border border-[#c9d2e3] px-4 py-2 text-sm font-semibold disabled:opacity-50";
const btnPrimary = "rounded-lg bg-[#07122f] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const input = "w-full rounded-lg border border-[#c9d2e3] px-3 py-2 text-sm";

export default function RelatosClient() {
  const [groups, setGroups] = useState<GroupView[]>([]);
  const [imports, setImports] = useState<{ at: string; source: string; added: number; repeated: number }[]>([]);
  const [identityAvailable, setIdentityAvailable] = useState(true);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [by, setBy] = useState("");
  const [raw, setRaw] = useState("");
  const [filter, setFilter] = useState<GroupState | "all">("all");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/bom-aluno/relatos", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setGroups(data.groups);
      setImports(data.imports);
      setIdentityAvailable(data.identityAvailable);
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
      const res = await fetch("/api/bom-aluno/relatos", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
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

  const doImport = async () => {
    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      setError("O texto colado não é JSON válido.");
      return;
    }
    const r = await post({ action: "import", payload });
    if (r) {
      setInfo(`Importação: ${r.added} novos, ${r.repeated} repetidos, ${r.conflicts} em conflito, ${r.invalid} inválidos.`);
      setRaw("");
    }
  };

  const shown = groups.filter((g) => filter === "all" || g.state === filter);

  return (
    <div className="w-full min-w-0 space-y-8">
      {error && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {info && <p className="rounded-lg bg-[#eef4ff] px-4 py-3 text-sm text-[#07122f]">{info}</p>}
      {!identityAvailable && (
        <p className="rounded-lg bg-[#fff8e8] px-4 py-3 text-sm">Ainda não existe identidade.json: não é possível verificar a versão do item, por isso não se envia nada.</p>
      )}

      <section className="rounded-2xl border border-[#e3e8f2] bg-white p-6">
        <div className="flex flex-wrap items-end gap-4">
          <label className="text-sm text-[#53617f]">
            Responsável (regista as decisões)
            <input className={`${input} mt-1 w-56`} value={by} onChange={(e) => setBy(e.target.value)} placeholder="o teu nome" />
          </label>
          <label className="text-sm text-[#53617f]">
            Estado
            <select className={`${input} mt-1`} value={filter} onChange={(e) => setFilter(e.target.value as GroupState | "all")}>
              <option value="all">Todos</option>
              {Object.entries(LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        </div>
        <label className="mt-4 block text-sm text-[#53617f]">
          Importar relatos (cola o JSON exportado pelo site público; reimportar é seguro)
          <textarea className={`${input} mt-1 font-mono`} rows={3} value={raw} onChange={(e) => setRaw(e.target.value)} />
        </label>
        <button className={`${btn} mt-2`} disabled={busy || !raw.trim()} onClick={doImport}>Importar</button>
        {imports.length > 0 && (
          <p className="mt-3 text-xs text-[#53617f]">
            Últimas importações: {imports.map((i) => `${new Date(i.at).toLocaleString("pt-PT")} (+${i.added}, ${i.repeated} repetidos)`).join(" · ")}
          </p>
        )}
      </section>

      {shown.length === 0 && !error && <p className="text-[#53617f]">Sem grupos.</p>}
      {shown.map((g) => (
        <GroupCard key={g.id} g={g} by={by} busy={busy} post={post} />
      ))}
    </div>
  );
}

function GroupCard({ g, by, busy, post }: { g: GroupView; by: string; busy: boolean; post: (b: Record<string, unknown>) => Promise<unknown> }) {
  const [instruction, setInstruction] = useState("");
  const [dup, setDup] = useState("");
  const [note, setNote] = useState("");
  const dec = (to: GroupState, extra: Record<string, unknown> = {}) => post({ action: "decide", id: g.id, to, by, note: note || undefined, ...extra });
  const off = busy || !by.trim();

  return (
    <section className="rounded-2xl border border-[#e3e8f2] bg-white p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-[#07122f]">
          {CAT[g.category] ?? g.category} · item {g.itemId} · versão {String(g.v)}
        </h2>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-[#53617f]">{g.volume} relato{g.volume === 1 ? "" : "s"}</span>
          <span className="rounded-full bg-[#eef4ff] px-3 py-1 text-xs font-semibold text-[#0b66f6]">{LABEL[g.state]}</span>
        </div>
      </div>

      <div className="mt-4 grid gap-6 lg:grid-cols-2">
        <div>
          <h3 className="text-xs uppercase text-[#53617f]">Comentários dos alunos (só texto)</h3>
          <ul className="mt-2 max-h-64 space-y-2 overflow-y-auto text-sm">
            {g.reports.slice(0, 50).map((r) => (
              <li key={r.id} className="whitespace-pre-wrap break-words rounded-lg bg-[#f8fbff] p-3">
                {r.comment || <em className="text-[#53617f]">sem comentário</em>}
                <span className="mt-1 block text-xs text-[#53617f]">{r.createdAt} · rev {r.rev} · {r.page}</span>
              </li>
            ))}
            {g.reports.length > 50 && <li className="text-xs text-[#53617f]">… e mais {g.reports.length - 50}.</li>}
          </ul>
        </div>
        <div className="text-sm">
          <h3 className="text-xs uppercase text-[#53617f]">Conteúdo publicado</h3>
          {!g.item && <p className="mt-2 text-[#53617f]">Sem identidade.json.</p>}
          {g.item && !g.item.exists && <p className="mt-2 text-red-700">Item desconhecido na identidade.</p>}
          {g.item?.exists && (
            <ul className="mt-2 space-y-1">
              <li>Chave: <span className="break-all font-mono text-xs">{g.item.key}</span></li>
              <li>Versão atual (rev): <span className="font-mono">{g.item.currentRev ?? "—"}</span>{g.item.retired ? " · retirado" : ""}</li>
              <li>
                Página pública:{" "}
                {g.item.publicUrl ? <a className="break-all text-[#0b66f6] underline" href={g.item.publicUrl} target="_blank" rel="noreferrer noopener">{g.item.publicUrl}</a> : "—"}
              </li>
              <li>
                Critério original:{" "}
                {g.item.criterionUrl ? <a className="break-all text-[#0b66f6] underline" href={g.item.criterionUrl} target="_blank" rel="noreferrer noopener">{g.item.criterionUrl}</a> : "não disponível"}
              </li>
            </ul>
          )}
          {g.revChanged && <p className="mt-2 rounded bg-[#fff8e8] p-2">A versão do item mudou desde a revisão: o envio será recusado.</p>}
          {g.approval && (
            <p className="mt-3 whitespace-pre-wrap rounded bg-[#f8fbff] p-3">
              <strong>Instrução aprovada por {g.approval.by}:</strong> {g.approval.instruction}
            </p>
          )}
          {g.duplicateOf && <p className="mt-2">Duplicado de: {g.duplicateOf}</p>}
          {g.correctionId && <p className="mt-2">Pedido criado: <span className="font-mono">{g.correctionId}</span> (a execução do pipeline é uma ação separada).</p>}
        </div>
      </div>

      {g.state !== "enviado" && (
        <div className="mt-5 space-y-3">
          {g.state === "em_analise" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm text-[#53617f] sm:col-span-2">
                Instrução própria para aprovar (escrita por ti, não copiada dos relatos)
                <textarea className={`${input} mt-1`} rows={2} value={instruction} onChange={(e) => setInstruction(e.target.value)} />
              </label>
              <label className="text-sm text-[#53617f]">
                Referência do duplicado
                <input className={`${input} mt-1`} value={dup} onChange={(e) => setDup(e.target.value)} />
              </label>
            </div>
          )}
          <label className="block text-sm text-[#53617f]">
            Nota (opcional)
            <input className={`${input} mt-1`} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            {g.state === "por_rever" && <button className={btn} disabled={off} onClick={() => dec("em_analise")}>Pôr em análise</button>}
            {g.state === "em_analise" && (
              <>
                <button className={btn} disabled={off} onClick={() => dec("arquivado")}>Arquivar</button>
                <button className={btn} disabled={off} onClick={() => dec("rejeitado")}>Rejeitar</button>
                <button className={btn} disabled={off || !dup.trim()} onClick={() => dec("duplicado", { duplicateOf: dup })}>Marcar duplicado</button>
                <button className={btnPrimary} disabled={off || !instruction.trim()} onClick={() => dec("aprovado", { instruction })}>Aprovar com instrução</button>
              </>
            )}
            {["arquivado", "rejeitado", "duplicado", "aprovado"].includes(g.state) && <button className={btn} disabled={off} onClick={() => dec("em_analise")}>Reabrir (em análise)</button>}
            {g.state === "aprovado" && (
              <button
                className={btnPrimary}
                disabled={off}
                onClick={async () => {
                  if (!window.confirm("Enviar para a fila de correções? Cria um pedido em data/bom-aluno/correcoes/; não executa o pipeline.")) return;
                  await post({ action: "send", id: g.id, by });
                }}
              >
                Enviar para o pipeline
              </button>
            )}
          </div>
        </div>
      )}

      <details className="mt-4 text-sm">
        <summary className="cursor-pointer text-[#53617f]">Decisões ({g.history.length})</summary>
        <ul className="mt-2 space-y-1">
          {[...g.history].reverse().map((h, i) => (
            <li key={i}>{new Date(h.at).toLocaleString("pt-PT")} · {h.by} · {h.from ?? "—"} → {h.to}{h.note ? ` · ${h.note}` : ""}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}
