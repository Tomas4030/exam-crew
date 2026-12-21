// Fase K.2 (K2-E1): recupera critérios em falta por ASSOCIAÇÃO (o critério já foi extraído mas não está ligado à pergunta
// certa). Determinístico, local, sem IA paga e sem rede. Só lê data/output e k1/criterios.json; só escreve em
// <QQ_DATA_DIR>/k2/criterios/assoc/ (por defeito data/question-quality/k2/criterios/assoc/).
//
//   node scripts/question-quality/k2-criterios-assoc.mjs
//
// Regras (nunca associar só porque o número coincide):
//  - o item do critério tem de ter o mesmo número (sem etiqueta) e o mesmo grupo da pergunta, salvo as 37 associações
//    que a K.1 confirmou nos PDFs (grupo mal etiquetado na extração), que têm prioridade;
//  - etiquetas de variante («Percurso A/B», «Texto B1», «Section 2», parte «C.») têm de bater; conflito exclui;
//  - cotação, chave (letra dentro das opções, na versão da prova), palavras do enunciado citadas no critério e a ordem
//    dos itens contam como sinais;
//  - um critério só vai para uma pergunta e uma pergunta só recebe um critério; empates (critério partilhado por
//    variantes) e ambiguidades ficam PENDENTES, com o motivo.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
process.chdir(repo);
const QQ = process.env.QQ_DATA_DIR || path.join("data", "question-quality");
const OUT = path.join(QQ, "k2", "criterios", "assoc");
const OUTPUT_DIR = path.join("data", "output");
fs.mkdirSync(OUT, { recursive: true });

const K1 = JSON.parse(fs.readFileSync(path.join(QQ, "k1", "criterios.json"), "utf8"));
const K1A = JSON.parse(fs.readFileSync(path.join(QQ, "k1", "criterios-assoc", "assoc.resultado.json"), "utf8"));
const CAUSAS = ["extraido_nao_associado", "associado_a_variante_da_mesma_pergunta", "numero_repetido_noutro_grupo"];

// ---------------------------------------------------------------------------------------------------------------- util
const cache = new Map();
const load = (p) => { if (!cache.has(p)) cache.set(p, fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : null); return cache.get(p); };
const fold = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const STOP = new Set(("which about their there these those would could should while where other being after before between through because " +
  "texto qual quais segundo conforme partir apresentado apresentada apresentadas seguinte seguintes resposta respostas pontos ponto " +
  "entre sobre assim ainda todos todas cada mesmo mesma outro outra deve devem deverá através aspetos aspectos question answer " +
  "write using following read text above below given words word sentence sentences paragraph").split(/\s+/));
const tokens = (s) => new Set(fold(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 5 && !STOP.has(w)));
const numKey = (n) => String(n ?? "").replace(/\(.*?\)/g, "").trim().replace(/\.+$/, "").toLowerCase();
const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

/** Etiquetas de variante (família:valor) de um texto de cabeça (enunciado ou critério) e da numeração do critério. */
function labels(head, numberText = "") {
  const out = {};
  const h = String(head ?? "");
  const nt = String(numberText ?? "");
  let m;
  if ((m = (nt + " " + h).match(/percurso\s+([ab])\b/i))) out.percurso = m[1].toUpperCase();
  if ((m = (nt + " " + h).match(/\btext[oe]?\s+([a-z]\d)\b/i))) out.texto = m[1].toUpperCase();
  if ((m = (nt + " " + h).match(/\bsection\s+(\d)\b/i))) out.section = m[1];
  if ((m = h.match(/^\s*(?:[IVX]+\s*[.\-–]\s*)?([A-F])\s*[.\-–)]\s*\d/))) out.parte = m[1];
  return out;
}
const qLabels = (q) => labels(clean(q.statementPlain || q.statement).slice(0, 160) + " " + clean(q.displayNumber), q.number);
const iLabels = (it) => labels(clean(it.rawText).slice(0, 160), it.number);

function labelScore(a, b) {
  let s = 0;
  for (const k of Object.keys(a)) {
    if (!(k in b)) continue;
    if (a[k] === b[k]) s += 4; else return -99;
  }
  return s;
}

const versionOf = (exam, crit) => {
  for (const c of [crit?.metadata?.examVersion, exam?.metadata?.version]) {
    const f = new Set(String(c ?? "").match(/[12]/g) || []);
    if (f.size === 1) return [...f][0];
  }
  return "1";
};
/** A chave da versão da prova (letras A–Z). Devolve null se não houver chave de letras. */
function keyLetters(answer, version) {
  const a = String(answer ?? "");
  if (!a.trim()) return null;
  const labs = [...a.matchAll(/vers[aã]o\s*([12])(?!\d)\s*[:\-–]?/gi)];
  let body = a;
  if (labs.length) {
    const mine = labs.map((m, i) => ({ v: m[1], body: a.slice(m.index + m[0].length, i + 1 < labs.length ? labs[i + 1].index : a.length) })).filter((p) => p.v === version);
    body = mine.length ? mine.map((p) => p.body).join(" ") : a.slice(0, labs[0].index);
  }
  const L = [...body.matchAll(/(?<![A-Za-zÀ-ÿ])\(?([A-H])\)?(?![A-Za-zÀ-ÿ])/g)].map((m) => m[1]);
  return L.length ? [...new Set(L)] : null;
}
const answerOk = (q, it, version) => {
  const opts = (q.options || []).map((o) => String(o.letter || "").replace(/[^A-Za-z]/g, "").toUpperCase()).filter(Boolean);
  if (!opts.length || !/multiple_choice|multi_select/.test(q.type || "")) return 0;
  const k = keyLetters(it.answer, version);
  if (!k) return 0;
  return k.every((l) => opts.includes(l)) ? 1 : -5;
};

function pair(q, it, ctx) {
  const sig = [];
  let s = 0;
  const lq = qLabels(q), li = iLabels(it);
  const ls = labelScore(lq, li);
  if (ls < 0) return { s: -99, sig: ["etiqueta_em_conflito:" + JSON.stringify(li) + "≠" + JSON.stringify(lq)] };
  if (ls > 0) { s += ls; sig.push("etiqueta:" + Object.entries(li).filter(([k]) => lq[k] === li[k]).map(([k, v]) => `${k}=${v}`).join(",")); }
  if (it.groupId === q.groupId) { s += 1; sig.push("grupo"); }
  if (numKey(it.number) === numKey(q.number)) sig.push("numero");
  const pq = +q.points, pi = +it.points;
  if (pq > 0 && pi > 0) { if (pq === pi) { s += 2; sig.push(`cotacao=${pi}`); } else { s -= 2; sig.push(`cotacao_difere(${pq}≠${pi})`); } }
  const ak = answerOk(q, it, ctx.version);
  if (ak > 0) { s += 1; sig.push("chave_dentro_das_opcoes"); } else if (ak < 0) { s -= 5; sig.push("chave_fora_das_opcoes"); }
  const qt = tokens(clean(q.statementPlain || q.statement).slice(0, 700) + " " + (q.options || []).map((o) => o.text).join(" "));
  const it_ = tokens(clean(it.rawText) + " " + (it.contentTopics || []).join(" "));
  let ov = 0; for (const t of qt) if (it_.has(t)) ov++;
  if (ov >= 8) { s += 2; sig.push(`texto(${ov})`); } else if (ov >= 4) { s += 1; sig.push(`texto(${ov})`); }
  return { s, sig, ov };
}

// ---------------------------------------------------------------------------------------------------------------- casos
const cases = K1.itens.filter((x) => CAUSAS.includes(x.causa));
const byJob = new Map();
for (const c of cases) { const [job] = c.loc.split("#"); (byJob.get(job) || byJob.set(job, []).get(job)).push(c); }
const K1CONF = new Map(K1A.itens.filter((x) => x.resultado === "ASSOCIACAO_CONFIRMADA").map((x) => [x.loc, x]));
const K1OTHER = new Map(K1A.itens.filter((x) => x.resultado !== "ASSOCIACAO_CONFIRMADA").map((x) => [x.loc, x]));

const provaName = (exam, crit) => {
  const md = exam.metadata || {};
  const ph = String(md.phase || "");
  const f = ph.match(/^([12])/)?.[1] ? `${ph.match(/^([12])/)[1]}.ª F.` : /especial|ee/i.test(ph) ? "Ép. Esp." : ph;
  return `${md.examCode || ""}, ${f} ${md.year || ""}`.replace(/\s+/g, " ").trim();
};
const isFree = (it) => !it.questionId || it.status === "unmatched";
const hasContent = (it) => clean(it.rawText).length > 20 || !!clean(it.answer) || +it.points > 0;

const results = [];
const propostas = [];
const partilhadas = [];
const claimedItems = new Map(); // job -> Map(criteriaId -> loc)

function decide(job, cs) {
  const exam = load(path.join(OUTPUT_DIR, `${job}.json`));
  const crit = load(path.join(OUTPUT_DIR, `${job}.criteria.json`));
  const out = [];
  const base = (c) => ({ loc: c.loc, causa: c.causa, disciplina: c.disciplina, ano: c.ano, fase: c.fase, numero: c.numero, grupo: c.grupo, prova: `${c.codigo}/${c.ano}/${c.fase}` });
  if (!exam || !crit) { for (const c of cs) out.push({ ...base(c), criteriaId: null, confianca: null, sinais: [], veredicto: "PENDENTE", motivo: "dados em falta (exame ou critérios)" }); return out; }
  const version = versionOf(exam, crit);
  const ctx = { version };
  const items = crit.items || [];
  const Q = exam.questions || [];
  const qOf = new Map(Q.map((q) => [q.questionId, q]));
  const claimed = new Map(); // criteriaId -> loc já proposto neste exame
  const pname = provaName(exam, crit);

  const mkProposal = (c, q, it, conf, sinais, nota, extra = {}) => {
    const key = clean(it.rawText).slice(0, 110) || clean(it.answer);
    const payload = { op: "criterion", source: `Critérios ${pname}, p. ${it.sourcePage ?? (it.sourcePages || [])[0] ?? "?"}: «${key}${clean(it.rawText).length > 110 ? "…" : ""}»`, text: String(it.rawText ?? ""), };
    if (+it.points > 0) payload.points = +it.points;
    const ak = keyLetters(it.answer, version);
    if (it.answer && clean(it.answer)) {
      const opts = (q.options || []).map((o) => String(o.letter || "").replace(/[^A-Za-z]/g, "").toUpperCase());
      if (!opts.length || !ak || ak.every((l) => opts.includes(l))) payload.answer = String(it.answer);
      else nota += " [chave não incluída: fora das opções]";
    }
    const p = { loc: c.loc, payload, fonte: payload.source, risco: conf === "ALTA" ? "baixo" : "medio", nota, criteriaId: it.criteriaId, confianca: conf, sinais, ...extra };
    claimed.set(it.criteriaId, c.loc);
    return p;
  };

  // 1) associações já confirmadas na K.1 (prioridade)
  const pend = [];
  for (const c of cs) {
    const q = qOf.get(c.loc.split("#")[1]);
    const k1 = K1CONF.get(c.loc);
    if (!q) { out.push({ ...base(c), criteriaId: null, confianca: null, sinais: [], veredicto: "PENDENTE", motivo: "pergunta não encontrada no exame" }); continue; }
    if (k1) {
      const it = items.find((i) => i.criteriaId === k1.criteriaId);
      const sinais = ["K.1 confirmou nos PDFs (p." + k1.pagina + ")"];
      if (!it) { out.push({ ...base(c), criteriaId: k1.criteriaId, confianca: null, sinais, veredicto: "PENDENTE", motivo: "item K.1 já não existe nos critérios extraídos" }); continue; }
      if (!isFree(it)) { out.push({ ...base(c), criteriaId: it.criteriaId, confianca: null, sinais, veredicto: "PENDENTE", motivo: `item K.1 já está associado a ${it.questionId}` }); continue; }
      if (claimed.has(it.criteriaId)) { out.push({ ...base(c), criteriaId: it.criteriaId, confianca: null, sinais, veredicto: "PENDENTE", motivo: "item K.1 já proposto para outra pergunta" }); continue; }
      if (!hasContent(it)) { out.push({ ...base(c), criteriaId: it.criteriaId, confianca: null, sinais, veredicto: "PENDENTE", motivo: "item K.1 sem conteúdo extraído (sem texto, chave nem cotação): fica para a extração" }); continue; }
      const pr = pair(q, it, ctx);
      sinais.push(...pr.sig);
      if (pr.s <= -5) { out.push({ ...base(c), criteriaId: it.criteriaId, confianca: null, sinais, veredicto: "PENDENTE", motivo: "sinais contrários à confirmação da K.1 (" + pr.sig.join("; ") + ")" }); continue; }
      const p = mkProposal(c, q, it, "ALTA", sinais, "Associação confirmada nos PDFs oficiais na K.1; grupo da extração difere do da pergunta, número e item coincidem.", { origem: "K1" });
      propostas.push(p);
      out.push({ ...base(c), criteriaId: it.criteriaId, confianca: "ALTA", sinais, veredicto: "PROPOSTA", motivo: "confirmada na K.1" });
      continue;
    }
    if (K1OTHER.has(c.loc)) {
      const k = K1OTHER.get(c.loc);
      out.push({ ...base(c), criteriaId: null, confianca: null, sinais: ["K.1: " + k.resultado], veredicto: "PENDENTE", motivo: `K.1 ${k.resultado}: ${clean(k.justificacao).slice(0, 220)}`, categoria: k.resultado === "ASSOCIACAO_ERRADA" ? "k1_associacao_errada" : "k1_varios_possiveis" });
      continue;
    }
    pend.push(c);
  }
  if (!pend.length) return out;

  // 2) blocos (grupo + número)
  const blocks = new Map();
  for (const c of pend) { const k = c.grupo + "|" + numKey(c.numero); (blocks.get(k) || blocks.set(k, []).get(k)).push(c); }
  for (const [bk, bcs] of blocks) {
    const [grupo, nk] = bk.split("|");
    const qs = Q.filter((q) => q.groupId === grupo && numKey(q.number) === nk);
    // itens do bloco: mesmo grupo e número (qualquer estado) + livres de outros grupos com o mesmo número cujo grupo não existe no exame
    const groupsOfExam = new Set(Q.map((q) => q.groupId));
    const its = items.filter((i) => numKey(i.number) === nk && (i.groupId === grupo || (isFree(i) && !groupsOfExam.has(i.groupId))));
    const S = new Map(); // `${q}|${it}` -> pair
    for (const q of qs) for (const it of its) S.set(q.questionId + "|" + it.criteriaId, pair(q, it, ctx));
    const sc = (q, it) => S.get(q.questionId + "|" + it.criteriaId)?.s ?? -99;
    const holderOf = (it) => (isFree(it) ? null : it.questionId);

    for (const c of bcs) {
      const q = qOf.get(c.loc.split("#")[1]);
      const rec = { ...base(c), criteriaId: null, confianca: null, sinais: [], veredicto: "PENDENTE", motivo: "" };
      const cand = its.map((it) => ({ it, ...S.get(q.questionId + "|" + it.criteriaId) })).filter((x) => x.s > -90).sort((a, b) => b.s - a.s);
      rec.nCandidatos = cand.length;
      // item já associado à própria pergunta mas vazio
      const own = its.find((i) => i.questionId === q.questionId && !isFree(i));
      if (own) {
        rec.criteriaId = own.criteriaId;
        rec.motivo = hasContent(own) ? "a pergunta já tem item associado com conteúdo (rever a regra de diagnóstico)" : "item associado mas vazio (sem texto, chave nem cotação): é um caso de extração";
        rec.categoria = hasContent(own) ? "ja_associado" : "item_vazio_na_extracao";
        out.push(rec); continue;
      }
      if (!cand.length) {
        rec.motivo = its.length ? "os itens com este número e grupo têm etiqueta de variante contrária" : "os critérios extraídos não têm item com este número neste grupo: é um caso de extração";
        rec.categoria = its.length ? "etiqueta_contraria" : "sem_item_no_criterio";
        out.push(rec); continue;
      }
      const top = cand[0];
      const it = top.it;
      rec.criteriaId = it.criteriaId; rec.sinais = top.sig;
      const holder = holderOf(it);
      const rivals = qs.filter((o) => o !== q);
      const bestOther = rivals.map((o) => ({ o, s: sc(o, it) })).sort((a, b) => b.s - a.s)[0];
      const second = cand[1];
      // critério partilhado: vários candidatos empatados com a mesma cotação (um critério geral para alternativas)
      const tiedQs = qs.filter((o) => sc(o, it) >= top.s);
      const exactTie = tiedQs.every((o) => sc(o, it) === top.s);
      if (bestOther && bestOther.s >= top.s) {
        // o item serve igualmente (ou melhor) outra pergunta
        const hq = holder ? qOf.get(holder) : null;
        const allSamePts = tiedQs.every((o) => +o.points === +it.points || !(+it.points > 0));
        if (tiedQs.length >= 2 && exactTie && allSamePts && (!hq || tiedQs.includes(hq))) {
          rec.motivo = `critério geral partilhado por ${tiedQs.length} perguntas alternativas do mesmo grupo e número (empate de sinais); um critério só vai para uma pergunta`;
          rec.categoria = "criterio_partilhado_variantes";
          rec.partilhaCom = tiedQs.map((o) => o.questionId);
          rec.mesmaCotacao = allSamePts;
          out.push(rec); continue;
        }
        rec.motivo = `o item pertence melhor a ${bestOther.o.questionId} (sinais ${bestOther.s} ≥ ${top.s})`;
        rec.categoria = "item_pertence_a_outra_pergunta";
        out.push(rec); continue;
      }
      // margens
      const mItem = top.s - (bestOther ? bestOther.s : -99);
      const mQ = second ? top.s - second.s : 99;
      const holderSc = holder && holder !== q.questionId ? sc(qOf.get(holder) || {}, it) : -99;
      if (holder && holder !== q.questionId && holderSc >= top.s - 1) {
        rec.motivo = `o item está associado a ${holder} com sinais equivalentes (${holderSc} vs ${top.s})`;
        rec.categoria = "item_pertence_a_outra_pergunta";
        out.push(rec); continue;
      }
      const decisive = top.sig.some((x) => x.startsWith("etiqueta:"));
      const need = decisive ? 4 : 5;
      if (top.s < need || mQ < 2 || (holder && holder !== q.questionId && !decisive)) {
        rec.motivo = `sinais insuficientes ou ambíguos (pontuação ${top.s}, margem ${mQ})`;
        rec.categoria = "sinais_insuficientes";
        out.push(rec); continue;
      }
      if (claimed.has(it.criteriaId)) { rec.motivo = "item já proposto para outra pergunta"; rec.categoria = "conflito"; out.push(rec); continue; }
      if (!hasContent(it)) { rec.motivo = "item sem conteúdo extraído"; rec.categoria = "item_vazio_na_extracao"; out.push(rec); continue; }
      const conf = top.s >= 7 && mQ >= 3 ? "ALTA" : "MEDIA";
      const moved = holder && holder !== q.questionId;
      const p = mkProposal(c, q, it, conf, top.sig, moved ? `Reassociação: o item está hoje ligado a ${holder} (etiqueta/sinais contrários); pertence a esta pergunta.` : "Item de critérios livre, mesmo grupo e número, sem concorrentes.", moved ? { aSairDe: `${job}#${holder}` } : {});
      propostas.push(p);
      rec.confianca = conf; rec.veredicto = "PROPOSTA"; rec.motivo = moved ? `reassociação (hoje em ${holder})` : "item livre inequívoco"; rec.categoria = moved ? "reassociacao" : "item_livre";
      if (moved) rec.aSairDe = `${job}#${holder}`;
      out.push(rec);
    }
  }
  return out;
}

for (const [job, cs] of byJob) results.push(...decide(job, cs));

// critérios partilhados por variantes: propostas separadas (não entram em propostas.json; decisão da coordenação)
{
  const byItem = new Map();
  for (const r of results.filter((x) => x.categoria === "criterio_partilhado_variantes" && x.mesmaCotacao)) {
    const k = r.loc.split("#")[0] + "|" + r.criteriaId;
    (byItem.get(k) || byItem.set(k, []).get(k)).push(r);
  }
  for (const [k, rs] of byItem) {
    const [job] = k.split("|");
    const exam = load(path.join(OUTPUT_DIR, `${job}.json`)); const crit = load(path.join(OUTPUT_DIR, `${job}.criteria.json`));
    const it = crit.items.find((i) => i.criteriaId === rs[0].criteriaId);
    const key = clean(it.rawText).slice(0, 110);
    for (const r of rs) {
      const payload = { op: "criterion", source: `Critérios ${provaName(exam, crit)}, p. ${it.sourcePage ?? (it.sourcePages || [])[0] ?? "?"}: «${key}${clean(it.rawText).length > 110 ? "…" : ""}»`, text: String(it.rawText ?? "") };
      if (+it.points > 0) payload.points = +it.points;
      partilhadas.push({ loc: r.loc, payload, fonte: payload.source, risco: "medio", nota: `Critério geral partilhado por ${r.partilhaCom.length} perguntas alternativas (${r.partilhaCom.join(", ")}); um só item oficial serve todas.`, criteriaId: it.criteriaId, confianca: "PARTILHADO", partilhaCom: r.partilhaCom });
    }
  }
}

// ------------------------------------------------------------------------------------------------------------- saídas
const now = new Date().toISOString();
const w = (f, o) => fs.writeFileSync(path.join(OUT, f), JSON.stringify(o, null, 1));
for (const cz of CAUSAS) {
  w(`${cz}.entrada.json`, { causa: cz, geradoEm: now, casos: cases.filter((c) => c.causa === cz).map((c) => c.loc) });
  w(`${cz}.resultado.json`, { causa: cz, geradoEm: now, itens: results.filter((r) => r.causa === cz) });
}
const count = (arr, f) => arr.reduce((m, x) => { const k = f(x); m[k] = (m[k] || 0) + 1; return m; }, {});
const prop = results.filter((r) => r.veredicto === "PROPOSTA");
const resumo = {
  geradoEm: now, total: results.length,
  porCausa: Object.fromEntries(CAUSAS.map((cz) => [cz, { casos: results.filter((r) => r.causa === cz).length, propostas: prop.filter((r) => r.causa === cz).length, pendentes: results.filter((r) => r.causa === cz && r.veredicto !== "PROPOSTA").length }])),
  propostasPorConfianca: count(prop, (r) => r.confianca),
  propostasPorDisciplina: count(prop, (r) => r.disciplina),
  pendentesPorMotivo: count(results.filter((r) => r.veredicto !== "PROPOSTA"), (r) => r.categoria || "outro"),
  perguntasQuePassariamATerCriterio: prop.length,
  reassociacoes: prop.filter((r) => r.categoria === "reassociacao").length,
  criteriosPartilhadosPropostasSeparadas: partilhadas.length,
};
w("resultado.json", { resumo, itens: results });
w("propostas.json", { frente: "criterios-assoc", geradoEm: now, propostas });
w("propostas-partilhadas.json", { frente: "criterios-assoc-partilhados", geradoEm: now, aviso: "Critério geral partilhado por perguntas alternativas; NÃO entra em propostas.json (um critério só vai para uma pergunta). Decisão da coordenação.", propostas: partilhadas });
console.log(JSON.stringify(resumo, null, 1));
