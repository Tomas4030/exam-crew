"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type Overview = any;
type Row = {
  loc: string; itemId: string; v: string; subject: string; year: string; phase: string; grade: string; label: string; state: string; worst: string;
  rules: string[]; recovery: string; family: string; findings: number; review: string; correction: string; evalNow: string;
  validacao: string; independente: string; lote: string;
};
type Detail = any;

const STATE_LABEL: Record<string, string> = {
  BLOCKED: "Bloqueada", NEEDS_REVIEW: "Precisa de revisão", RECOVERABLE: "Recuperável", SUSPECT: "Suspeita",
  INSUFFICIENT_DATA: "Dados insuficientes", NO_ISSUES_DETECTED: "Sem problemas detetados", VALIDATED: "Validada",
};
const RECOVERY_LABEL: Record<string, string> = {
  recuperavel: "Recuperável", revisao_humana: "Revisão humana", nova_extracao: "Nova extração", informacao_insuficiente: "Informação insuficiente", falso_positivo: "Falso positivo", correta: "Correta",
};
const REVIEW_LABEL: Record<string, string> = { falso_positivo: "Falso positivo", confirmado: "Erro confirmado", adiada: "Adiada", resolvida: "Resolvida", validada: "Validada", pendente: "Pendente" };
const CORR_LABEL: Record<string, string> = { proposta: "Proposta", aprovada: "Aprovada", rejeitada: "Rejeitada", revertida: "Revertida", obsoleta: "Obsoleta", adiada: "Adiada" };
const VAL_LABEL: Record<string, string> = {
  VALIDADA_TECNICAMENTE: "Validada tecnicamente", INCORRETA: "Incorreta", CORRIGIDA_EM_PROPOSTA: "Corrigida em proposta", AMBIGUA: "Ambígua",
  NECESSITA_REVISAO_HUMANA: "Revisão humana", NECESSITA_NOVA_EXTRACAO: "Nova extração", FONTE_INDISPONIVEL: "Fonte indisponível",
  DESATUALIZADA: "Desatualizada (a proposta mudou depois de validada)",
};
const IND_LABEL: Record<string, string> = { pendente: "Pendente", confirmada: "Confirmada", contestada: "Contestada" };
const SEV_CLASS: Record<string, string> = { CRITICAL: "bg-red-100 text-red-800", HIGH: "bg-orange-100 text-orange-800", MEDIUM: "bg-amber-100 text-amber-800", LOW: "bg-sky-100 text-sky-800", INFO: "bg-slate-100 text-slate-700" };

const btn = "rounded-lg border border-[#c9d2e3] px-3 py-1.5 text-sm font-semibold disabled:opacity-50";
const btnPrimary = "rounded-lg bg-[#07122f] px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50";
const input = "rounded-lg border border-[#c9d2e3] px-3 py-1.5 text-sm";
const card = "rounded-2xl border border-[#e3e8f2] bg-white p-6";
const n = (x: number | undefined) => (x ?? 0).toLocaleString("pt-PT");

async function getJson(url: string) {
  const res = await fetch(url, { cache: "no-store" });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
async function postJson(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export default function QualidadeClient() {
  const [ov, setOv] = useState<Overview | null>(null);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [list, setList] = useState<{ total: number; pages: number; rows: Row[] } | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [det, setDet] = useState<Detail | null>(null);
  const [by, setBy] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
    return p;
  }, [filters]);

  const loadOverview = useCallback(async () => {
    try { setOv(await getJson("/api/qualidade/resumo")); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, []);
  const loadList = useCallback(async () => {
    try {
      const p = new URLSearchParams(qs);
      p.set("page", String(page));
      setList(await getJson(`/api/qualidade/lista?${p}`));
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [qs, page]);
  const loadDetail = useCallback(async (loc: string) => {
    setDet(null);
    try { setDet(await getJson(`/api/qualidade/detalhe?loc=${encodeURIComponent(loc)}`)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, []);

  useEffect(() => { const t = setTimeout(() => void loadOverview(), 0); return () => clearTimeout(t); }, [loadOverview]);
  useEffect(() => { const t = setTimeout(() => void loadList(), 0); return () => clearTimeout(t); }, [loadList]);
  useEffect(() => { if (!sel) return; const t = setTimeout(() => void loadDetail(sel), 0); return () => clearTimeout(t); }, [sel, loadDetail]);

  const setF = (k: string, v: string) => { setPage(1); setFilters((f) => ({ ...f, [k]: v })); };

  const doAction = async (action: Record<string, unknown>, locs: string[]) => {
    setBusy(true); setInfo("");
    try {
      const r = await postJson("/api/qualidade/acao", { locs, action, by });
      setInfo(`Registado em ${r.done} pergunta(s).${r.failed.length ? ` Falhou: ${r.failed.map((f: any) => f.error).join("; ")}` : ""}`);
      setError("");
      await Promise.all([loadOverview(), loadList(), sel ? loadDetail(sel) : null]);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  if (ov?.empty) {
    return <p className={card}>Ainda não há nenhuma auditoria completa. Corre <code>node --import ./scripts/bom-aluno/register.mjs scripts/question-quality/auditar.mjs</code> e volta a abrir esta página.</p>;
  }
  const s = ov?.summary;

  return (
    <div className="w-full min-w-0 space-y-8">
      {error && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {info && <p className="rounded-lg bg-[#eef4ff] px-4 py-3 text-sm text-[#07122f]">{info}</p>}

      {s && (
        <section className={card}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-xl font-bold text-[#07122f]">Resumo da auditoria {s.runId}</h2>
            <p className="text-sm text-[#53617f]">versão do auditor {s.auditorVersion} · {new Date(s.finishedAt).toLocaleString("pt-PT")} · {(s.perf.totalMs / 1000).toFixed(0)} s</p>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Perguntas auditadas" value={n(s.questions)} note={`${n(s.exams)} provas`} />
            <Stat label="Com erro confirmado" value={n(s.confirmedQuestions)} note="ex.: critério em falta, opção vazia" />
            <Stat label="Só com suspeitas" value={n(s.suspectOnlyQuestions)} note="precisam de olhar humano" />
            <Stat label="Recuperáveis sem nova extração" value={n(s.recovery.recuperavel)} note={`${n(ov.corrections.aprovada)} aprovadas`} />
          </div>
          {ov.validation && (
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Correções por decidir" value={n(ov.validation.pendentes)} note={`${n(ov.corrections.aprovada)} aprovadas · ${n(ov.corrections.revertida)} revertidas`} />
              <Stat label="Verificadas nos PDFs (K.1)" value={`${n(ov.validation.verificadas)} / ${n(ov.validation.pendentes)}`} note={`lotes concluídos: ${ov.validation.lotesFeitos} de ${ov.validation.lotes.length}`} />
              <Stat label="Validadas tecnicamente" value={n(ov.validation.porResultado.VALIDADA_TECNICAMENTE)} note={Object.entries(ov.validation.porResultado as Record<string, number>).filter(([k]) => k !== "VALIDADA_TECNICAMENTE").map(([k, v]) => `${VAL_LABEL[k] || k} ${v}`).join(" · ") || "—"} />
              <Stat label="Revisão independente" value={n((ov.validation.porRevisao.confirmada || 0) + (ov.validation.porRevisao.contestada || 0))} note={Object.entries(ov.validation.porRevisao as Record<string, number>).map(([k, v]) => `${IND_LABEL[k] || k} ${v}`).join(" · ")} />
            </div>
          )}
          <div className="mt-6 flex flex-wrap gap-2">
            {Object.entries(s.byState as Record<string, number>).map(([k, v]) => (
              <button key={k} className={filters.state === k ? btnPrimary : btn} onClick={() => setF("state", filters.state === k ? "" : k)}>
                {STATE_LABEL[k] || k} ({n(v)})
              </button>
            ))}
          </div>
          <p className="mt-4 text-sm text-[#53617f]">
            Duplicados: {n(s.duplicates.families)} famílias com {n(s.duplicates.questions)} perguntas (nenhuma apagada). Revisões humanas:{" "}
            {Object.entries(ov.reviews).map(([k, v]) => `${REVIEW_LABEL[k] || k} ${v}`).join(", ") || "nenhuma"}. Pedidos de reprocessamento preparados: {ov.reprocess} (não executados).
          </p>
          <PolicyBox ov={ov} by={by} onSaved={loadOverview} setError={setError} setInfo={setInfo} />
        </section>
      )}

      <section className={card}>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm text-[#53617f]">Responsável<br /><input className={`${input} w-44`} value={by} onChange={(e) => setBy(e.target.value)} placeholder="o teu nome" /></label>
          <label className="text-sm text-[#53617f]">Procurar<br /><input className={`${input} w-48`} value={filters.q || ""} onChange={(e) => setF("q", e.target.value)} placeholder="id, disciplina, pergunta" /></label>
          <Select label="Disciplina" value={filters.subject} onChange={(v) => setF("subject", v)} options={(ov?.options.subjects || []).map((x: string) => [x, x])} />
          <Select label="Ano" value={filters.year} onChange={(v) => setF("year", v)} options={(ov?.options.years || []).map((x: string) => [x, x])} />
          <Select label="Gravidade" value={filters.severity} onChange={(v) => setF("severity", v)} options={["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"].map((x) => [x, x])} />
          <Select label="Categoria" value={filters.category} onChange={(v) => setF("category", v)} options={["enunciado", "opcoes", "criterios", "imagens", "matematica", "curricular", "duplicados"].map((x) => [x, x])} />
          <Select label="Regra" value={filters.rule} onChange={(v) => setF("rule", v)} options={(ov?.options.rules || []).map((x: string) => [x, `${x} (${s?.byRule[x]?.questions ?? 0})`])} />
          <Select label="Tipo" value={filters.kind} onChange={(v) => setF("kind", v)} options={[["confirmado", "Erro confirmado"], ["suspeita", "Suspeita"]]} />
          <Select label="Recuperação" value={filters.recovery} onChange={(v) => setF("recovery", v)} options={Object.entries(RECOVERY_LABEL)} />
          <Select label="Correção" value={filters.correction} onChange={(v) => setF("correction", v)} options={[["sem", "Sem correção"], ...Object.entries(CORR_LABEL)]} />
          <Select label="Revisão" value={filters.review} onChange={(v) => setF("review", v)} options={[["sem", "Por rever"], ...Object.entries(REVIEW_LABEL)]} />
          <Select label="Validação técnica" value={filters.validacao} onChange={(v) => setF("validacao", v)} options={[["sem", "Por validar"], ...Object.entries(VAL_LABEL)]} />
          <Select label="Revisão independente" value={filters.independente} onChange={(v) => setF("independente", v)} options={[["sem", "Por rever"], ...Object.entries(IND_LABEL)]} />
          <Select label="Lote" value={filters.lote} onChange={(v) => setF("lote", v)} options={(ov?.options.lotes || []).map((x: string) => [x, x])} />
          <Select label="Lote de aprovação" value={filters.aprovacao} onChange={(v) => setF("aprovacao", v)} options={[["A", "A · K.1 validadas"], ["B", "B · K.2 risco baixo"], ["C", "C · médio/editadas/combinadas"], ["D", "D · só individual"]]} />
          <button className={btn} onClick={() => { setPage(1); setFilters({}); }}>Limpar filtros</button>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
          <span className="text-[#53617f]">{list ? `${n(list.total)} perguntas` : "a carregar…"}</span>
          <a className={btn} href={`/api/qualidade/exportar?${qs}`}>Exportar CSV</a>
          <a className={btn} href={`/api/qualidade/exportar?${qs}&formato=json`}>Exportar JSON</a>
        </div>
        <BulkBox filters={filters} by={by} total={list?.total || 0} onDone={async () => { await Promise.all([loadOverview(), loadList()]); }} setError={setError} setInfo={setInfo} />

        <div className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="text-[#53617f]">
              <tr><th className="py-2">Pergunta</th><th>Estado</th><th>Pior</th><th>Regras</th><th>Recuperação</th><th>Correção</th><th>Validação</th><th>Revisão</th></tr>
            </thead>
            <tbody>
              {list?.rows.map((r) => (
                <tr key={r.loc} className={`cursor-pointer border-t border-[#e3e8f2] hover:bg-[#f7f9fc] ${sel === r.loc ? "bg-[#eef4ff]" : ""}`} onClick={() => setSel(r.loc)}>
                  <td className="py-2 pr-3"><div className="font-semibold text-[#07122f]">{r.subject} {r.year}, {r.phase}.ª fase</div><div className="text-xs text-[#53617f]">{r.label} · {r.itemId}</div></td>
                  <td className="pr-3">{STATE_LABEL[r.state] || r.state}</td>
                  <td className="pr-3">{r.worst && <span className={`rounded px-2 py-0.5 text-xs font-semibold ${SEV_CLASS[r.worst]}`}>{r.worst}</span>}</td>
                  <td className="max-w-[260px] truncate pr-3 text-xs" title={r.rules.join(", ")}>{r.rules.join(", ")}</td>
                  <td className="pr-3">{RECOVERY_LABEL[r.recovery] || ""}</td>
                  <td className="pr-3">{CORR_LABEL[r.correction] || ""}</td>
                  <td className="pr-3 text-xs">{VAL_LABEL[r.validacao] || ""}{r.independente && r.independente !== "pendente" ? ` · ${IND_LABEL[r.independente] || r.independente}` : ""}</td>
                  <td>{REVIEW_LABEL[r.review] || ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {list && list.pages > 1 && (
          <div className="mt-4 flex items-center gap-3 text-sm">
            <button className={btn} disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</button>
            <span>Página {page} de {list.pages}</span>
            <button className={btn} disabled={page >= list.pages} onClick={() => setPage(page + 1)}>Seguinte</button>
          </div>
        )}
      </section>

      {sel && <DetailView det={det} loc={sel} busy={busy} by={by} onAction={(a) => doAction(a, [sel])} onClose={() => { setSel(null); setDet(null); }} />}
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl bg-[#f7f9fc] p-4">
      <div className="text-sm text-[#53617f]">{label}</div>
      <div className="mt-1 text-2xl font-bold text-[#07122f]">{value}</div>
      {note && <div className="mt-1 text-xs text-[#53617f]">{note}</div>}
    </div>
  );
}

function Select({ label, value, onChange, options }: { label: string; value?: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <label className="text-sm text-[#53617f]">
      {label}<br />
      <select className={`${input} max-w-[220px]`} value={value || ""} onChange={(e) => onChange(e.target.value)}>
        <option value="">Todas</option>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

const BULK_ACTIONS: [string, string, Record<string, unknown>][] = [
  ["fp", "Marcar como falso positivo (regra filtrada)", { kind: "review", status: "falso_positivo" }],
  ["adiar", "Adiar revisão", { kind: "review", status: "adiada" }],
  ["confirmar", "Marcar erro como confirmado", { kind: "review", status: "confirmado" }],
  ["aprovar", "Aprovar as correções propostas", { kind: "correction", action: "approve" }],
  ["rejeitar", "Rejeitar as correções propostas", { kind: "correction", action: "reject" }],
  ["reverter", "Reverter as correções aprovadas", { kind: "correction", action: "revert" }],
  ["reprocessar", "Preparar pedido de nova extração", { kind: "reprocess", reason: "pedido em massa a partir do painel" }],
];

function BulkBox({ filters, by, total, onDone, setError, setInfo }: { filters: Record<string, string>; by: string; total: number; onDone: () => Promise<void>; setError: (s: string) => void; setInfo: (s: string) => void }) {
  const [choice, setChoice] = useState("");
  const [preview, setPreview] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const action = () => {
    const a = BULK_ACTIONS.find((x) => x[0] === choice)?.[2];
    if (!a) return null;
    return a.kind === "review" && a.status === "falso_positivo" ? { ...a, rule: filters.rule || undefined } : a;
  };
  const hasFilter = Object.values(filters).some(Boolean);
  return (
    <div className="mt-4 rounded-xl border border-dashed border-[#c9d2e3] p-4 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-semibold text-[#07122f]">Ação em massa sobre as {total.toLocaleString("pt-PT")} perguntas filtradas</span>
        <select className={input} value={choice} onChange={(e) => { setChoice(e.target.value); setPreview(null); setConfirmText(""); }}>
          <option value="">Escolher…</option>
          {BULK_ACTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <button className={btn} disabled={!choice || !hasFilter || busy || (choice === "fp" && !filters.rule)} onClick={async () => {
          setBusy(true);
          try { setPreview(await postJson("/api/qualidade/massa", { step: "preview", filters, action: action() })); setError(""); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
        }}>Pré-visualizar</button>
        {!hasFilter && <span className="text-[#53617f]">Escolhe pelo menos um filtro.</span>}
        {choice === "fp" && !filters.rule && <span className="text-[#53617f]">Para falsos positivos filtra primeiro por uma regra.</span>}
      </div>
      {preview && (
        <div className="mt-3 space-y-2">
          <p>Vai afetar <b>{preview.count}</b> pergunta(s). Primeiras: {preview.sample.map((x: any) => `${x.subject} ${x.year} ${x.label}`).join("; ")}{preview.count > preview.sample.length ? "…" : ""}</p>
          {preview.byLote && <p>Por lote de aprovação: {Object.entries(preview.byLote).map(([l, n]) => `${l}: ${n}`).join(" · ")}</p>}
          {preview.refused > 0 && (
            <p className="text-[#a3361b]">Ficam de fora <b>{preview.refused}</b> (só por decisão individual): {Object.entries(preview.refusedByReason || {}).map(([m, n]) => `${n} — ${m}`).join("; ")}</p>
          )}
          {preview.confirmText && (
            <label className="block text-[#53617f]">Para confirmar escreve <b>{preview.confirmText}</b>
              <input className={`${input} ml-2 w-40`} value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
            </label>
          )}
          <button className={btnPrimary} disabled={busy || !by.trim() || (!!preview.confirmText && confirmText.trim() !== preview.confirmText)} onClick={async () => {
            setBusy(true);
            try {
              const r = await postJson("/api/qualidade/massa", { step: "apply", filters, action: action(), by, token: preview.token, confirm: confirmText });
              setInfo(`Ação em massa aplicada a ${r.done} de ${r.count} pergunta(s).${r.failed.length ? ` ${r.failed.length} sem efeito (ex.: ${r.failed[0].error}).` : ""}`);
              setPreview(null);
              await onDone();
            } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
          }}>Confirmar e aplicar</button>
          {!by.trim() && <span className="ml-2 text-[#53617f]">Indica o responsável.</span>}
        </div>
      )}
    </div>
  );
}

function PolicyBox({ ov, by, onSaved, setError, setInfo }: { ov: any; by: string; onSaved: () => Promise<void>; setError: (s: string) => void; setInfo: (s: string) => void }) {
  const p = ov.policy;
  const imp = ov.summary.policy;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ excluir: p.excluir.join(", "), semCorrecaoAutomatica: p.semCorrecaoAutomatica.join(", ") });
  const [confirm, setConfirm] = useState("");
  const save = async (modo: string) => {
    try {
      const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
      await postJson("/api/qualidade/politica", { policy: { ...p, modo, excluir: list(draft.excluir), semCorrecaoAutomatica: list(draft.semCorrecaoAutomatica) }, by, confirm });
      setInfo(`Política gravada (${modo}). O impacto recalcula-se na próxima auditoria completa.`);
      setError("");
      await onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <div className="mt-6 rounded-xl bg-[#f7f9fc] p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>
          <b>Política de elegibilidade: {p.modo === "ativo" ? "ATIVA" : "em simulação"}.</b> Se fosse ativada, sairiam do treino {imp.saemDoTreino} pergunta(s) e{" "}
          {imp.perdemCorrecaoAutomatica} deixariam de ter correção automática. As páginas públicas não mudam em caso nenhum.
        </p>
        <button className={btn} onClick={() => setOpen(!open)}>{open ? "Fechar" : "Configurar"}</button>
      </div>
      {open && (
        <div className="mt-3 space-y-2">
          <label className="block">Regras que excluem do treino<input className={`${input} mt-1 w-full`} value={draft.excluir} onChange={(e) => setDraft({ ...draft, excluir: e.target.value })} /></label>
          <label className="block">Regras que tiram a correção automática<input className={`${input} mt-1 w-full`} value={draft.semCorrecaoAutomatica} onChange={(e) => setDraft({ ...draft, semCorrecaoAutomatica: e.target.value })} /></label>
          <div className="flex flex-wrap items-center gap-2">
            <button className={btn} disabled={!by.trim()} onClick={() => save("simulacao")}>Gravar em simulação</button>
            <input className={`${input} w-32`} value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="escreve ATIVAR" />
            <button className={btn} disabled={!by.trim() || confirm !== "ATIVAR"} onClick={() => save("ativo")}>Ativar</button>
            {p.modo === "ativo" && <button className={btn} disabled={!by.trim()} onClick={() => save("simulacao")}>Voltar a simulação</button>}
          </div>
        </div>
      )}
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl border border-[#e3e8f2] p-4">
      <h4 className="mb-2 text-sm font-bold text-[#07122f]">{title}</h4>
      <div className="min-w-0 text-sm">{children}</div>
    </div>
  );
}

const pre = "max-h-80 overflow-auto whitespace-pre-wrap break-words rounded bg-[#f7f9fc] p-2 text-xs";

function DetailView({ det, loc, busy, by, onAction, onClose }: { det: Detail | null; loc: string; busy: boolean; by: string; onAction: (a: Record<string, unknown>) => void; onClose: () => void }) {
  const [note, setNote] = useState("");
  const [edit, setEdit] = useState("");
  if (!det) return <section className={card}>A carregar {loc}… (a primeira abertura lê todas as provas e demora alguns segundos)</section>;
  if (det.missing) return <section className={card}>A pergunta {loc} já não existe nas provas atuais. <button className={btn} onClick={onClose}>Fechar</button></section>;
  const cor = det.correction;
  const noBy = !by.trim();
  return (
    <section className={card}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-xl font-bold text-[#07122f]">{det.meta.subject} ({det.meta.code}) {det.meta.year}, {det.meta.phase}.ª fase, versão {det.meta.version} — {det.meta.label}</h3>
          <p className="text-sm text-[#53617f]">{det.summary?.itemId} · {loc} · estado {STATE_LABEL[det.summary?.state] || "?"} · no treino hoje: {det.bomAluno.excl.length ? `excluída (${det.bomAluno.excl.join(", ")})` : det.bomAluno.eval}</p>
        </div>
        <div className="flex gap-2">
          {det.pdf && <a className={btn} href={det.pdf} target="_blank" rel="noreferrer">PDF do enunciado{/#page=/.test(det.pdf) ? ` (p. ${det.pdf.split("#page=")[1]})` : ""}</a>}
          {det.pdfCriterios && <a className={btn} href={det.pdfCriterios} target="_blank" rel="noreferrer">PDF dos critérios{/#page=/.test(det.pdfCriterios) ? ` (p. ${det.pdfCriterios.split("#page=")[1]})` : ""}</a>}
          <button className={btn} onClick={onClose}>Fechar</button>
        </div>
      </div>

      <div className="mt-4 space-y-2">
        {det.findings.map((f: any) => (
          <div key={f.id} className="flex flex-wrap items-start gap-2 rounded-lg border border-[#e3e8f2] p-3 text-sm">
            <span className={`rounded px-2 py-0.5 text-xs font-semibold ${SEV_CLASS[f.severity]}`}>{f.severity}</span>
            <span className="rounded bg-[#f3f5fa] px-2 py-0.5 text-xs">{f.kind === "confirmado" ? "erro confirmado" : "suspeita"}</span>
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{f.title} <span className="font-normal text-[#53617f]">({f.rule} v{f.ruleVersion})</span></div>
              <div className="break-words">{f.evidence}</div>
              {f.explanation && <div className="text-[#53617f]">{f.explanation}</div>}
              {f.proposal && <div className="text-[#53617f]">Proposta: {f.proposal}</div>}
            </div>
            <button className={btn} disabled={busy || noBy} onClick={() => onAction({ kind: "review", status: "falso_positivo", rule: f.rule, note })}>Falso positivo</button>
            <button className={btn} disabled={busy || noBy} onClick={() => onAction({ kind: "review", status: "confirmado", rule: f.rule, note })}>Confirmar</button>
          </div>
        ))}
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Block title="Original (data/output, sem alterações)"><pre className={pre}>{JSON.stringify(det.original, null, 1)}</pre></Block>
        <Block title="Extraída (como a exportação a lê)">
          <pre className={pre}>{det.extracted.statement}</pre>
          <ul className="mt-2 list-disc pl-5">{det.extracted.options.map((o: any, i: number) => <li key={i}><b>{o.letter}</b> {o.text}</li>)}</ul>
          <p className="mt-2"><b>Resposta:</b> {det.extracted.answer || "—"} · <b>Tipo:</b> {det.extracted.type} · <b>Cotação:</b> {det.extracted.points || "—"}</p>
        </Block>
        <Block title={`Bom Aluno hoje (${det.bomAluno.eval})`}><div className="prose prose-sm max-w-none" dangerouslySetInnerHTML={{ __html: det.bomAluno.html }} /></Block>
        <Block title={det.proposal ? `Com a correção proposta (${det.proposal.eval || "erro"})` : "Correção proposta"}>
          {!cor && <p className="text-[#53617f]">Sem proposta de correção para esta pergunta.</p>}
          {cor && (
            <>
              <p><b>{CORR_LABEL[cor.status]}</b> · {cor.form} · {cor.reason}</p>
              <pre className={pre}>{JSON.stringify(cor.payload)}</pre>
              {det.proposal?.error ? <p className="text-red-700">{det.proposal.error}</p> : <div className="prose prose-sm mt-2 max-w-none" dangerouslySetInnerHTML={{ __html: det.proposal?.html || "" }} />}
              {det.proposal && !det.proposal.error && <p className="mt-2 text-xs text-[#53617f]">Chave usada pelo treino: {JSON.stringify(det.proposal.key)}</p>}
            </>
          )}
        </Block>
        <Block title="Validação contra os PDFs oficiais (K.1)">
          {det.validation ? (
            <div className="space-y-1">
              <p><b>{VAL_LABEL[det.validation.resultado] || det.validation.resultado}</b> · lote {det.validation.lote} · revisão independente: {IND_LABEL[det.validation.revisaoIndependente] || det.validation.revisaoIndependente || "pendente"}</p>
              {det.validation.fonteOficial && <p>Fonte: {det.validation.fonteOficial}{det.validation.paginaEnunciado != null || det.validation.paginaCriterios != null ? ` (enunciado p. ${det.validation.paginaEnunciado ?? "?"}, critérios p. ${det.validation.paginaCriterios ?? "?"})` : ""}</p>}
              {det.validation.evidencia && <p>Evidência: {det.validation.evidencia}</p>}
              {det.validation.justificacao && <p className="text-[#53617f]">{det.validation.justificacao}</p>}
              {det.validation.alteracaoProposta ? <pre className={pre}>Alteração proposta: {JSON.stringify(det.validation.alteracaoProposta)}</pre> : null}
              {det.validation.notaRevisao && <p className="text-[#53617f]">Revisão: {det.validation.notaRevisao}</p>}
            </div>
          ) : <p className="text-[#53617f]">Ainda não validada contra os PDFs.</p>}
        </Block>
        <Block title="Critério oficial (extraído)"><pre className={pre}>{det.extracted.criterion || "—"}</pre></Block>
        <Block title={`Imagens (${det.images.length})`}>
          {det.images.length ? <div className="flex flex-wrap gap-2">{det.images.map((im: any) => (
            // eslint-disable-next-line @next/next/no-img-element
            <a key={im.src} href={im.url} target="_blank" rel="noreferrer"><img src={im.url} alt={im.src} className="max-h-48 rounded border border-[#e3e8f2]" /></a>
          ))}</div> : <p className="text-[#53617f]">Sem imagens.</p>}
        </Block>
      </div>

      <div className="mt-6 rounded-xl bg-[#f7f9fc] p-4">
        <label className="block text-sm text-[#53617f]">Nota (fica no histórico)<input className={`${input} mt-1 w-full`} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        <div className="mt-3 flex flex-wrap gap-2">
          {cor && ["proposta", "adiada", "obsoleta"].includes(cor.status) && <button className={btnPrimary} disabled={busy || noBy} onClick={() => onAction({ kind: "correction", action: "approve", note })}>Aprovar correção</button>}
          {cor && ["proposta", "adiada", "obsoleta"].includes(cor.status) && <button className={btn} disabled={busy || noBy} onClick={() => onAction({ kind: "correction", action: "reject", note })}>Rejeitar</button>}
          {cor && cor.status === "proposta" && <button className={btn} disabled={busy || noBy} onClick={() => onAction({ kind: "correction", action: "defer", note })}>Adiar</button>}
          {cor && ["aprovada", "obsoleta"].includes(cor.status) && <button className={btn} disabled={busy || noBy} onClick={() => onAction({ kind: "correction", action: "revert", note })}>Reverter</button>}
          {cor && ["rejeitada", "revertida"].includes(cor.status) && <button className={btn} disabled={busy || noBy} onClick={() => onAction({ kind: "correction", action: "reopen", note })}>Reabrir</button>}
          <button className={btn} disabled={busy || noBy} onClick={() => onAction({ kind: "review", status: "validada", note })}>Validar pergunta</button>
          <button className={btn} disabled={busy || noBy} onClick={() => onAction({ kind: "review", status: "adiada", note })}>Adiar revisão</button>
          <button className={btn} disabled={busy || noBy} onClick={() => onAction({ kind: "review", status: "resolvida", note })}>Marcar resolvido</button>
          <button className={btn} disabled={busy || noBy} onClick={() => onAction({ kind: "reprocess", reason: note || "pedido a partir do painel" })}>Preparar pedido de reprocessamento</button>
        </div>
        {cor && ["proposta", "adiada", "obsoleta"].includes(cor.status) && (
          <div className="mt-3">
            <label className="block text-sm text-[#53617f]">Editar a correção (JSON; é validada contra as opções antes de gravar)
              <textarea className={`${input} mt-1 h-20 w-full font-mono text-xs`} value={edit || JSON.stringify(cor.payload)} onChange={(e) => setEdit(e.target.value)} />
            </label>
            <button className={btn} disabled={busy || noBy} onClick={() => { try { onAction({ kind: "correction", action: "edit", note, payload: JSON.parse(edit || JSON.stringify(cor.payload)) }); } catch { alert("JSON inválido"); } }}>Gravar edição</button>
          </div>
        )}
        {noBy && <p className="mt-2 text-sm text-[#53617f]">Indica o responsável (no topo da lista) para registar decisões.</p>}
      </div>

      <div className="mt-6">
        <h4 className="mb-2 text-sm font-bold text-[#07122f]">Histórico</h4>
        {det.history.length ? (
          <ul className="space-y-1 text-sm">{det.history.map((h: any, i: number) => <li key={i}>{new Date(h.at).toLocaleString("pt-PT")} · {h.by} · {h.what}{h.note ? ` · ${h.note}` : ""}</li>)}</ul>
        ) : <p className="text-sm text-[#53617f]">Sem decisões registadas.</p>}
      </div>
    </section>
  );
}
