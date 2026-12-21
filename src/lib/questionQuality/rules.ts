import fs from "fs";
import type { Hit, QRecord, Rule, RuleContext } from "./core";
import { isRoman, plain, snippet } from "./core";
import { analyzeRecovery, criterionSingleLetter, VERDICT_LABEL } from "./recovery";
import { provenRecovery } from "./proof";

/**
 * Regras de auditoria (Fase K3). Cada regra tem uma versão: mudar a lógica de uma regra obriga a subir a versão, o que
 * invalida na cache só os resultados dessa regra. As regras «suspeita» são heurísticas e nunca provam um erro.
 *
 * Princípios: não marcar como erro uma pergunta antiga só por não estar no programa atual (as regras curriculares são
 * INFO/LOW e não mudam o estado de qualidade); não contar duas vezes o mesmo problema; dar sempre a evidência.
 */

const hit = (evidence: string, extra: Partial<Hit> = {}): Hit => ({ evidence, ...extra });
const nonGroup = (r: QRecord) => r.q.weight > 0 && String(r.q.type).toLowerCase() !== "group";

// ---------------------------------------------------------------- enunciado

const MOJIBAKE = /Ã[\u0080-\u00BF¡-¿]|â€[™œ\u009d“”˜–—]|Â[ ­°ºª«»]|\uFFFD|[\u0000-\u0008\u000B\u000C\u000E-\u001F]/;
const HEADER_FOOTER = /\bP[aá]gina\s+\d+\s*(?:\/|de)\s*\d+\b|\bProva\s+\d{2,3}(?:\/\d|\s*[-–.]\s*\d\.?\s*ª?\s*Fase)[^\n]{0,30}\bP[aá]gina|\bVERS[AÃ]O\s+[12]\s*[-–]\s*P[aá]gina|\bCOTA[CÇ][OÕ]ES\b|\n\s*[-–—]?\s*FIM\s*[-–—]?\s*$|\bIAVE\b.{0,10}\b(?:20\d\d|19\d\d)\b.{0,20}P[aá]g/i;
const FUNCTION_END = /(?:^|\s)(de|da|do|das|dos|a|o|as|os|e|em|no|na|com|por|para|que|um|uma|ao|à|the|of|and|to|le|la|les|du|des|et|el|los|y|der|die|das|und)\s*$/i;

const enunciado: Rule[] = [
  {
    id: "enunciado.vazio", version: "1", category: "enunciado", severity: "CRITICAL", kind: "confirmado", needsHuman: true,
    title: "Enunciado vazio",
    check: (r) => {
      const q = r.q;
      if (plain(q.statement) || q.figures.length || q.parts?.length) return [];
      if (q.options.some((o) => plain(o.text) || o.image)) return [hit("só há opções, sem enunciado nem figura", { severity: "HIGH" })];
      return [hit("sem enunciado, figura, alíneas nem opções")];
    },
  },
  {
    id: "enunciado.truncado", version: "4", category: "enunciado", severity: "MEDIUM", kind: "suspeita", needsHuman: true,
    title: "Enunciado possivelmente truncado",
    check: (r) => {
      const s = String(r.q.statement || "").trim();
      // frase a completar pelas opções ou pelos espaços: acabar em «a», «de» ou vírgula é normal
      if (s.length < 40 || r.q.options.length >= 2 || r.q.parts || /fill|blank|complet/i.test(r.q.type)) return [];
      const lastLine = s.split("\n").pop()!.trim();
      if (/[.?!:;)\]»"'”…$|*]$/.test(lastLine) || /\\\)$|\\\]$/.test(lastLine)) return [];
      if (!FUNCTION_END.test(lastLine) && !/,$/.test(lastLine)) return [];
      // exercícios de transformar ou continuar a frase («Ich habe das Handy verloren,»), letras soltas («L I S B O A»)
      // e listas de formas a identificar («6.1. think 6.2. are seeing 6.3. haven't faced up to»)
      if (/umformen|ergänz|fangen sie|anfang|complet|continu|transform|rewrite|reescrev|reformul|begin|start with|sagt:/i.test(s)) return [];
      if (/(?:\b[A-ZÁÉÍÓÚ]\s+){3,}[A-ZÁÉÍÓÚ]$/.test(s) || /\d+\.\d+\.\s+\S[^]*\d+\.\d+\.\s+\S/.test(s)) return [];
      // «… Ich träume von einer zukünftigen Welt,»: a frase a continuar repete o início de uma frase anterior
      const start = lastLine.replace(/,$/, "").slice(-40).trim();
      if (start.length >= 12 && s.slice(0, s.length - lastLine.length).includes(start.split(/\s+/).slice(0, 4).join(" "))) return [];
      return [hit(`termina em «${snippet(lastLine, lastLine.length, 60)}»`, { explanation: "A última frase acaba numa palavra de ligação ou numa vírgula: pode ter ficado cortada na extração." })];
    },
  },
  {
    id: "enunciado.caracteres", version: "2", category: "enunciado", severity: "MEDIUM", kind: "confirmado", needsHuman: false,
    title: "Caracteres corrompidos",
    check: (r) => {
      const hits: Hit[] = [];
      const fields: [string, string][] = [["enunciado", r.q.statement], ...r.q.options.map((o) => [`opção ${o.letter}`, o.text] as [string, string]), ["critério", r.q.criterion]];
      for (const [name, text] of fields) {
        const m = String(text || "").match(MOJIBAKE);
        if (!m) continue;
        const control = /^[\u0000-\u001F]$/.test(m[0]);
        hits.push(hit(`${name}: ${control ? `carácter de controlo U+${m[0].charCodeAt(0).toString(16).padStart(4, "0").toUpperCase()} perto de ` : ""}«${snippet(text, m.index || 0, 50).replace(/[\u0000-\u001F]/g, "·")}»`, control
          ? { severity: "LOW", explanation: "Carácter de controlo invisível vindo do PDF (ex.: U+0007): não se vê, mas pode partir a pesquisa e a cópia do texto." }
          : { explanation: "Sequência típica de texto com codificação errada (ex.: «Ã©» em vez de «é»)." }));
      }
      return hits.slice(0, 3);
    },
  },
  {
    id: "enunciado.ocr", version: "2", category: "enunciado", severity: "LOW", kind: "suspeita", needsHuman: true,
    title: "Possível erro de OCR",
    check: (r) => {
      const s = String(r.q.statement || "");
      const hits: Hit[] = [];
      // palavra partida pela translineação: «exa- me», «pro- va» (minúsculas dos dois lados, fora de compostos)
      const hy = s.match(/\b[a-záéíóúâêôãõç]{2,}-\s+[a-záéíóúâêôãõç]{2,}\b/);
      const nextWord = hy?.[0].split(/\s+/).pop()?.toLowerCase() || "";
      const SUSPENDED = new Set(["und", "oder", "bis", "sowie", "e", "ou", "and", "or", "et", "y", "o", "na", "no", "em", "como", "come", "per", "in", "di", "von"]);
      if (hy && !/\b(?:e|eu|o|a)-\s/.test(hy[0]) && !SUSPENDED.has(nextWord)) hits.push(hit(`«${hy[0]}»`, { explanation: "Palavra partida pela mudança de linha do PDF." }));
      const lig = s.match(/[ﬁﬂﬀﬃﬄ]/);
      if (lig) hits.push(hit(`ligadura «${lig[0]}» em «${snippet(s, lig.index || 0, 30)}»`, { explanation: "Ligadura tipográfica que o OCR não desfez." }));
      const mixed = s.match(/\b(?=[A-Za-z]*\d)(?=\d*[A-Za-z])[a-z]+[0O1l][a-z]+\b/);
      if (mixed && /\d/.test(mixed[0])) hits.push(hit(`«${mixed[0]}»`, { explanation: "Dígito no meio de uma palavra (0/O, 1/l)." }));
      return hits;
    },
  },
  {
    id: "enunciado.cabecalho_rodape", version: "1", category: "enunciado", severity: "LOW", kind: "suspeita", needsHuman: false,
    title: "Restos de cabeçalho ou rodapé",
    check: (r) => {
      const s = String(r.q.statement || "");
      const m = s.match(HEADER_FOOTER);
      return m ? [hit(`«${snippet(s, m.index || 0, 70)}»`, { explanation: "Texto de cabeçalho, rodapé ou paginação da prova ficou no enunciado." })] : [];
    },
  },
  {
    id: "enunciado.numeracao", version: "3", category: "enunciado", severity: "LOW", kind: "suspeita", needsHuman: true,
    title: "Numeração do enunciado diferente da pergunta",
    check: (r) => {
      const s = String(r.q.statement || "").trim();
      const m = s.match(/^(\d{1,2}(?:\.\d{1,2})*)\.\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ]/);
      if (!m) return [];
      if (m[1] === "1" && /[\s;]2\.\s+\S/.test(s)) return [];
      const num = String(r.q.number || r.q.label || "").replace(/[^\d.]/g, "").replace(/\.$/, "");
      // «6. …» no enunciado do 6.1: é o texto da pergunta-mãe, normal
      if (!num || m[1] === num || num.endsWith(m[1]) || m[1].startsWith(num + ".") || num.startsWith(m[1] + ".")) return [];
      return [hit(`enunciado começa por «${m[1]}.», a pergunta é «${r.q.label}»`, { explanation: "Pode ser o enunciado de outra pergunta ou uma alínea misturada." })];
    },
  },
  {
    id: "enunciado.contexto_em_falta", version: "4", category: "enunciado", severity: "MEDIUM", kind: "suspeita", needsHuman: true,
    title: "Refere texto, figura ou documento que não está ligado à pergunta",
    check: (r) => {
      if (!r.q.needsContext) return [];
      const s = String(r.q.statement);
      // só referências explícitas a material da prova: «o texto seguinte», «Figura 2», «Leia o poema», «el texto que acaba de escuchar»
      const WORD = /\b(?:(?:n?[oa]s?|d[oa]s?|pel[oa]s?|est[ea]s?|ness[ea]s?|dess[ea]s?|el|la|los|las|the|der|die|das|le|les)\s+)(?:textos?|texts?|figuras?|gr[aá]ficos?|tabelas?|tablas?|documentos?|excertos?|imagens?|mapas?|esquemas?|quadros?|poemas?|cartoons?)\s+(?:\d+|seguintes?|siguientes?|acima|abaixo|ao lado|apresentad[oa]s?|junt[oa]s?|below|above)|\b(?:figura|gr[aá]fico|tabela|documento|quadro|mapa|esquema|doc\.|texto|text|figure|table)\s+\d+|\b(?:leia|releia|observe|analise|lee|read|lesen|lisez)\b[^.]{0,30}\b(?:texto|text|figura|poema|excerto|documento|tabela|tabla)|\b(?:texto|text|audio|áudio) que acaba de\b|\bque acab[ao] de (?:ouvir|escuchar)\b/gi;
      // «o teu texto», «escreve um texto», «Não assines o texto»: é o texto que o aluno escreve
      const own = (i: number) => /(?:\b(?:teu|seus?|vosso|um|uma|assines o|assine os?|o seu|o teu|que elaborou na)\s+|\bno\s+)$/i.test(s.slice(Math.max(0, i - 14), i));
      const LETTERED = /\b(?:[Ff]igura|[Gg]r[aá]fico|[Tt]abela|[Dd]ocumento|[Qq]uadro|[Mm]apa|[Ee]squema|[Tt]exto|[Tt]ext|[Pp]oema)\s+[A-Z]\b/g;
      const refs = [...s.matchAll(WORD), ...s.matchAll(LETTERED)].filter((m) => !own(m.index || 0)).sort((a, b) => (a.index || 0) - (b.index || 0));
      // «Qual das figuras seguintes…» com alternativas em imagem: as figuras são as opções
      if (r.q.options.some((o) => o.image) && refs.every((m) => /figuras|imagens|gr[aá]ficos|esquemas|seguintes/i.test(m[0]))) return [];
      if (!refs.length) return [];
      const m = refs[0];
      // «… o esquema seguinte: …», «Quadro: à | de», «a afirmação seguinte: O cinema…»: o material vem a seguir, no próprio enunciado
      const after = s.slice((m.index || 0) + m[0].length);
      if (after.length >= 160 || /^[^?!]{0,80}:\s*\S[^]{20,}/.test(after) || /\$|\\\[/.test(after) || /^\s*seguintes?\.\s+\S[^]{40,}/i.test(after) || /^[^.]{0,20}seguintes?\.\s+\S[^]{40,}/i.test(after)) return [];
      return [hit(m ? `refere «${snippet(r.q.statement, m.index || 0, 60)}» e não tem figura nem excerto` : "refere material que não está ligado")];
    },
  },
  {
    id: "enunciado.referencia_anterior", version: "1", category: "enunciado", severity: "INFO", kind: "suspeita", needsHuman: false,
    title: "Depende de uma pergunta anterior",
    check: (r) => {
      const m = String(r.q.statement).match(/\b(?:no|na|do|da)\s+(?:item|quest[aã]o|pergunta|al[ií]nea)\s+anterior\b|\b(?:item|quest[aã]o)\s+\d+(?:\.\d+)*\s*\.?\s*(?:anterior)?\b(?=[^.]{0,40}\b(?:obtid|determinad|calculad|resposta))/i);
      return m ? [hit(`«${snippet(r.q.statement, m.index || 0, 70)}»`, { explanation: "Resolvida isoladamente no treino, a pergunta pode não ter o contexto da anterior." })] : [];
    },
  },
];

/** Letra do critério para esta pergunta: numa chave de vários itens («3.1. (B); 3.5. (C)») só conta o item dela. */
export function criterionKeyFor(q: QRecord["q"]): string {
  const t = plain(q.criterion);
  const keyed = [...t.matchAll(/(?:^|[\s;,(])(\d{1,2}(?:\.\d{1,2})+)\.?\s*[-–—:]?\s*\(\s*([A-J])\s*\)/g)];
  if (keyed.length >= 2) {
    const num = String(q.number || q.label || "").match(/\d{1,2}(?:\.\d{1,2})+/g)?.pop() || "";
    return keyed.find((m) => m[1] === num)?.[2] || "";
  }
  return criterionSingleLetter(q.criterion);
}

// ---------------------------------------------------------------- opções

const LETTERS = "ABCDEFGHIJ";
const opcoes: Rule[] = [
  {
    id: "opcoes.vazia", version: "1", category: "opcoes", severity: "HIGH", kind: "confirmado", needsHuman: true,
    title: "Opção sem texto nem imagem",
    check: (r) => {
      if (!r.q.isChoice || r.q.parts) return [];
      const empty = r.q.options.filter((o) => !plain(o.text) && !o.image);
      return empty.length ? [hit(`opções vazias: ${empty.map((o) => o.letter || "?").join(", ")}`)] : [];
    },
  },
  {
    id: "opcoes.letra_repetida", version: "1", category: "opcoes", severity: "HIGH", kind: "confirmado", needsHuman: true,
    title: "Identificadores de opção repetidos",
    check: (r) => {
      if (r.q.parts) return [];
      const seen = new Map<string, number>();
      for (const o of r.q.options) if (o.letter) seen.set(o.letter, (seen.get(o.letter) || 0) + 1);
      const rep = [...seen].filter(([, n]) => n > 1).map(([l]) => l);
      return rep.length ? [hit(`repetidas: ${rep.join(", ")} (rótulos: ${r.q.options.map((o) => o.letter).join(" ")})`, { explanation: "Opções de várias alíneas ou colunas ficaram na mesma lista." })] : [];
    },
  },
  {
    id: "opcoes.texto_repetido", version: "3", category: "opcoes", severity: "MEDIUM", kind: "confirmado", needsHuman: true,
    title: "Alternativas com o mesmo texto",
    check: (r) => {
      // em correspondências, tabelas e textos a completar repetir uma opção é normal («vértice» em todas as etiquetas)
      if (!r.q.isChoice || r.q.parts || r.q.multi || !r.q.options.every((o) => /^[A-J]$/.test(o.letter || ""))) return [];
      const seen = new Map<string, string>();
      const dup: string[] = [];
      for (const o of r.q.options) {
        const group = String(o.letter || "").replace(/[\s.)–-]*[A-Za-z0-9]+$/, "");
        const body = plain(o.text).toLowerCase();
        if (!body || o.image || (body.match(/\p{L}/gu) || []).length < 2) continue;
        const t = group + "\u0000" + body;
        if (seen.has(t)) dup.push(`${seen.get(t)} = ${o.letter}`);
        else seen.set(t, o.letter);
      }
      return dup.length ? [hit(`iguais: ${dup.join("; ")}`)] : [];
    },
  },
  {
    id: "opcoes.sequencia", version: "1", category: "opcoes", severity: "MEDIUM", kind: "suspeita", needsHuman: true,
    title: "Alternativas em falta ou fora de ordem",
    check: (r) => {
      if (!r.q.isChoice || r.q.parts) return [];
      const ls = r.q.options.map((o) => o.letter).filter((l) => /^[A-J]$/.test(l));
      if (ls.length < 2 || ls.length !== r.q.options.length) return [];
      const idx = ls.map((l) => LETTERS.indexOf(l));
      const max = Math.max(...idx);
      const missing = LETTERS.slice(0, max + 1).split("").filter((l) => !ls.includes(l));
      const hits: Hit[] = [];
      if (missing.length) hits.push(hit(`existem ${ls.join(", ")}; falta ${missing.join(", ")}`, { explanation: "A sequência de letras tem buracos: uma alternativa pode ter ficado de fora." }));
      else if (idx.some((v, i) => i && v < idx[i - 1])) hits.push(hit(`ordem: ${ls.join(", ")}`, { severity: "LOW", explanation: "As alternativas não estão pela ordem das letras." }));
      return hits;
    },
  },
  {
    id: "opcoes.no_enunciado", version: "1", category: "opcoes", severity: "MEDIUM", kind: "suspeita", needsHuman: true,
    title: "Alternativas incorporadas no enunciado",
    check: (r) => {
      if (r.q.options.length >= 2 || r.q.parts) return [];
      const s = String(r.q.statement);
      const marks = s.match(/(?:^|\n)\s*\(?([A-D])\)\s+\S/g) || [];
      const ls = new Set(marks.map((m) => m.replace(/[^A-D]/g, "")));
      return ls.size >= 3 && /selecione|assinale|escolha|op[cç][aã]o/i.test(s) ? [hit(`o enunciado tem ${[...ls].map((l) => `(${l})`).join(" ")} e a pergunta não tem opções`)] : [];
    },
  },
  {
    id: "opcoes.escolha_como_escrita", version: "7", category: "opcoes", severity: "HIGH", kind: "suspeita", needsHuman: true,
    title: "Pergunta de escolha mostrada como resposta escrita",
    check: (r) => {
      if (r.evalNow !== "self") return [];
      const labels = r.q.options.map((o) => o.letter).filter(Boolean);
      if (labels.length < 2) return [];
      const rec = provenRecovery(r, analyzeRecovery(r.q, r.evalNow));
      if (rec.verdict === "falso_positivo" || rec.verdict === "correta") return [];
      // Sem pares, sem chave de uma letra e sem colunas: o mais provável é ser mesmo uma resposta escrita com lista.
      if (rec.form === "desconhecida" && !/matching|multiple_choice|fill|ordering|true_false|multi_select/.test(r.q.type)) return [];
      return [hit(`${VERDICT_LABEL[rec.verdict]} (${rec.form}): ${rec.reason}`, {
        severity: rec.verdict === "recuperavel" ? "HIGH" : rec.verdict === "nova_extracao" ? "HIGH" : "MEDIUM",
        explanation: "O treino pede uma resposta escrita com autoavaliação, mas as opções e o critério indicam uma pergunta de escolha, correspondência ou ordenação.",
        proposal: rec.correction ? JSON.stringify(rec.correction) : "",
      })];
    },
  },
  {
    id: "opcoes.escrita_como_escolha", version: "1", category: "opcoes", severity: "MEDIUM", kind: "suspeita", needsHuman: true,
    title: "Pergunta de resposta escrita classificada como escolha",
    check: (r) => {
      if (!r.q.isChoice || r.q.answer) return [];
      const c = plain(r.q.criterion);
      if (!/t[oó]picos de resposta|composi[cç][aã]o|n[ií]veis de desempenho|apresenta (?:corretamente )?(?:a|uma) justifica/i.test(c)) return [];
      return [hit(`critério: «${snippet(c, 0, 100)}»`, { explanation: "Tem opções, mas o critério descreve uma resposta escrita e não há chave." })];
    },
  },
];

// ---------------------------------------------------------------- critérios e respostas

const DEMONSTRA = /\b(mostre que|prove que|demonstre|justifique|explique|fundamente|apresente (?:todos )?os c[aá]lculos|apresente o seu racioc[ií]nio)\b/i;
const criterios: Rule[] = [
  {
    id: "criterios.em_falta", version: "1", category: "criterios", severity: "HIGH", kind: "confirmado", needsHuman: true,
    title: "Sem chave nem critério",
    check: (r) => (nonGroup(r) && !r.q.answer && !plain(r.q.criterion) ? [hit("sem resposta oficial nem texto de critério associado")] : []),
  },
  {
    id: "criterios.chave_fora_das_opcoes", version: "1", category: "criterios", severity: "CRITICAL", kind: "confirmado", needsHuman: true,
    title: "Resposta correta não existe nas opções",
    check: (r) => {
      const q = r.q;
      if (!q.isChoice || q.parts || !q.answer) return [];
      const valid = new Set(q.options.map((o) => o.letter));
      const tok = plain(q.answer).toUpperCase().replace(/^OP[CÇ][AÃ]O\s+/, "");
      const m = tok.match(/^\(?([A-J])\)?\.?$/);
      if (!m) return [];
      return valid.has(m[1]) ? [] : [hit(`chave ${m[1]}; opções ${[...valid].join(", ") || "nenhuma"}`)];
    },
  },
  {
    id: "criterios.chave_contraditoria", version: "2", category: "criterios", severity: "HIGH", kind: "suspeita", needsHuman: true,
    title: "Resposta extraída e critério com letras diferentes",
    check: (r) => {
      const q = r.q;
      if (!q.isChoice || q.parts || q.multi) return [];
      const a = plain(q.answer).toUpperCase().match(/^\(?([A-J])\)?\.?$/)?.[1];
      const c = criterionKeyFor(q);
      return a && c && a !== c ? [hit(`resposta ${a}, critério (${c})`, { explanation: "A chave pode ter sido associada à pergunta errada ou à outra versão." })] : [];
    },
  },
  {
    id: "criterios.cotacao", version: "2", category: "criterios", severity: "MEDIUM", kind: "suspeita", needsHuman: true,
    title: "Cotação da pergunta e do critério diferentes",
    check: (r) => {
      const a = Number(String(r.q.points).replace(",", "."));
      const b = Number(String(r.q.criterionPoints).replace(",", "."));
      if (!(a > 0 && b > 0 && Math.abs(a - b) > 0.001)) return [];
      // K.1.5: um critério partilhado por duas provas escreve «3 / 6 pontos»; as duas cotações são oficiais e só
      // diferem na coluna escolhida. Não é erro de cotação (fica para a revisão da versão/código, não desta regra).
      const n = (x: number) => String(x).replace(".", "[.,]");
      if (new RegExp(`(^|\\D)(${n(a)}\\s*/\\s*${n(b)}|${n(b)}\\s*/\\s*${n(a)})\\s*pontos`).test(String(r.q.criterion))) return [];
      return [hit(`pergunta ${a} pontos, critério ${b} pontos`)];
    },
  },
  {
    id: "criterios.outra_versao", version: "1", category: "criterios", severity: "LOW", kind: "suspeita", needsHuman: true,
    title: "Critério ainda menciona a outra versão",
    check: (r) => {
      const other = r.v === "2" ? "1" : "2";
      const m = String(r.q.criterion).match(new RegExp(`vers[aã]o\\s*${other}(?!\\d)`, "i"));
      return m ? [hit(`«${snippet(r.q.criterion, m.index || 0, 70)}»`, { explanation: "A chave mostrada pode ser a da outra versão da prova." })] : [];
    },
  },
  {
    id: "criterios.demonstracao_automatica", version: "1", category: "criterios", severity: "HIGH", kind: "suspeita", needsHuman: true,
    title: "Pergunta que pede justificação corrigida automaticamente",
    check: (r) => {
      if (r.evalNow === "self" || r.evalNow === "excluded") return [];
      const m = String(r.q.statement).match(DEMONSTRA);
      if (!m) return [];
      // «Selecione a opção… e justifique» em escolha múltipla: só a escolha conta automaticamente
      if (r.evalNow === "choice" && !/\bjustifique\b.*\bop[cç][aã]o\b|\bop[cç][aã]o\b.*\bjustifique\b/i.test(r.q.statement) && !/mostre que|prove que|demonstre/i.test(m[0])) return [];
      return [hit(`«${snippet(r.q.statement, m.index || 0, 70)}» e o treino corrige como «${r.evalNow}»`, { explanation: "A classificação total não deve vir só do resultado final quando se pede raciocínio." })];
    },
  },
];

// ---------------------------------------------------------------- imagens, tabelas e documentos

function imageDims(head: Buffer): { width: number; height: number } | null {
  if (head.length >= 24 && head.readUInt32BE(0) === 0x89504e47) return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
  if (head.length >= 30 && head.toString("ascii", 0, 4) === "RIFF" && head.toString("ascii", 8, 12) === "WEBP") {
    const chunk = head.toString("ascii", 12, 16);
    if (chunk === "VP8X") return { width: 1 + head.readUIntLE(24, 3), height: 1 + head.readUIntLE(27, 3) };
  }
  if (head.length >= 4 && head[0] === 0xff && head[1] === 0xd8) {
    for (let i = 2; i + 9 < head.length;) {
      if (head[i] !== 0xff) { i++; continue; }
      const marker = head[i + 1];
      const len = head.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xc3) return { height: head.readUInt16BE(i + 5), width: head.readUInt16BE(i + 7) };
      i += 2 + len;
    }
  }
  return null;
}

function validImage(head: Buffer): boolean {
  if (head.length < 8) return false;
  if (head.readUInt32BE(0) === 0x89504e47) return true;
  if (head[0] === 0xff && head[1] === 0xd8) return true;
  if (head.toString("ascii", 0, 4) === "RIFF" && head.toString("ascii", 8, 12) === "WEBP") return true;
  if (head.toString("ascii", 0, 3) === "GIF") return true;
  if (/^\s*<(\?xml|svg)/.test(head.toString("utf8", 0, 16))) return true;
  return false;
}

/** Imagens que uma pergunta usa: caminho relativo → caminho absoluto (ou "" quando a prova não o tem). */
function imagesOf(r: QRecord): [string, string][] {
  const out: [string, string][] = [];
  for (const f of r.q.figures) if (f.src) out.push([f.src, r.exam.assets.get(f.src) || ""]);
  for (const o of r.q.options) if (o.image) out.push([o.image, r.exam.assets.get(o.image) || ""]);
  for (const p of r.q.parts || []) for (const o of p.options) if (o.image) out.push([o.image, r.exam.assets.get(o.image) || ""]);
  const seen = new Set<string>();
  return out.filter(([rel]) => !seen.has(rel) && !!seen.add(rel));
}

const imagens: Rule[] = [
  {
    id: "imagens.ficheiro_em_falta", version: "2", category: "imagens", severity: "CRITICAL", kind: "confirmado", needsHuman: true,
    title: "Imagem referida que não existe",
    check: (r, ctx) => {
      const miss = imagesOf(r).filter(([, abs]) => !abs || !ctx.fileInfo(abs));
      return miss.length ? [hit(`em falta: ${miss.map(([rel]) => rel).slice(0, 4).join(", ")}${miss.length > 4 ? ` (+${miss.length - 4})` : ""}`)] : [];
    },
  },
  {
    id: "imagens.corrompida", version: "2", category: "imagens", severity: "HIGH", kind: "confirmado", needsHuman: true,
    title: "Imagem vazia ou corrompida",
    check: (r, ctx) => {
      const bad: string[] = [];
      for (const [rel, abs] of imagesOf(r)) {
        const info = abs ? ctx.fileInfo(abs) : null;
        if (info && (info.size < 100 || !validImage(info.head))) bad.push(`${rel} (${info.size} bytes)`);
      }
      return bad.length ? [hit(bad.slice(0, 4).join(", "))] : [];
    },
  },
  {
    id: "imagens.possivelmente_cortada", version: "2", category: "imagens", severity: "LOW", kind: "suspeita", needsHuman: true,
    title: "Imagem muito pequena ou desproporcionada",
    check: (r, ctx) => {
      const odd: string[] = [];
      for (const [rel, abs] of imagesOf(r)) {
        const info = abs ? ctx.fileInfo(abs) : null;
        if (!info?.width || !info.height) continue;
        const ratio = Math.max(info.width / info.height, info.height / info.width);
        if (Math.min(info.width, info.height) < 24 || ratio > 14) odd.push(`${rel} ${info.width}×${info.height}`);
      }
      return odd.length ? [hit(odd.slice(0, 3).join(", "), { explanation: "Uma imagem com poucos píxeis num dos lados ou muito estreita pode ter ficado cortada no recorte." })] : [];
    },
  },
  {
    id: "imagens.figura_referida_sem_figura", version: "1", category: "imagens", severity: "MEDIUM", kind: "suspeita", needsHuman: true,
    title: "Menciona uma figura numerada sem figura",
    check: (r) => {
      if (r.q.figures.length || r.q.options.some((o) => o.image) || r.q.needsContext) return [];
      const m = String(r.q.statement).match(/\b(?:na|da|a|pela)\s+(figura|gr[aá]fico|tabela|imagem|documento|esquema)\s+(\d+|[IVX]+|[A-D])\b/i);
      return m ? [hit(`«${snippet(r.q.statement, m.index || 0, 60)}»`)] : [];
    },
  },
  {
    id: "imagens.tabela_irregular", version: "1", category: "imagens", severity: "MEDIUM", kind: "confirmado", needsHuman: true,
    title: "Tabela com número de colunas irregular",
    check: (r) => {
      const texts = [r.q.statement, ...r.q.figures.map((f) => f.text || "")];
      for (const t of texts) {
        const rows = String(t || "").split("\n").filter((l) => /^\s*\|.*\|\s*$/.test(l));
        if (rows.length < 3) continue;
        const cols = rows.filter((l) => !/^\s*\|[\s:|-]+\|\s*$/.test(l)).map((l) => l.trim().split("|").length - 2);
        const set = new Set(cols);
        if (set.size > 1) return [hit(`linhas com ${[...set].sort((a, b) => a - b).join(", ")} colunas`, { explanation: "A tabela pode ter perdido células na extração." })];
      }
      return [];
    },
  },
];

// ---------------------------------------------------------------- matemática e fórmulas

/** Segmentos de matemática ($…$, $$…$$, \(…\), \[…\]) e o que sobra; marca delimitadores desemparelhados. */
export function mathSegments(text: string): { math: string[]; rest: string; unbalanced: string } {
  const s = String(text || "").replace(/\\\$/g, "");
  const math: string[] = [];
  let rest = "";
  let unbalanced = "";
  const re = /\$\$([\s\S]*?)\$\$|\$([^$]*?)\$|\\\(([\s\S]*?)\\\)|\\\[([\s\S]*?)\\\]/g;
  let last = 0;
  for (const m of s.matchAll(re)) {
    rest += s.slice(last, m.index);
    math.push(m[1] ?? m[2] ?? m[3] ?? m[4] ?? "");
    last = (m.index || 0) + m[0].length;
  }
  rest += s.slice(last);
  if (/\$/.test(rest.replace(/\d+\s*\$|\$\s*\d+/g, ""))) unbalanced = "$";
  else if (/\\\(|\\\)/.test(rest)) unbalanced = "\\( \\)";
  else if (/\\\[|\\\]/.test(rest)) unbalanced = "\\[ \\]";
  return { math, rest, unbalanced };
}

function bracesBalanced(m: string): string {
  let depth = 0;
  const t = m.replace(/\\[{}]/g, "");
  for (const ch of t) {
    if (ch === "{") depth++;
    else if (ch === "}" && --depth < 0) return "} a mais";
  }
  if (depth > 0) return "{ por fechar";
  const lefts = (m.match(/\\left\b/g) || []).length, rights = (m.match(/\\right\b/g) || []).length;
  if (lefts !== rights) return `\\left ${lefts} / \\right ${rights}`;
  const begins = (m.match(/\\begin\{/g) || []).length, ends = (m.match(/\\end\{/g) || []).length;
  if (begins !== ends) return `\\begin ${begins} / \\end ${ends}`;
  return "";
}

function mathFields(r: QRecord): [string, string][] {
  return [["enunciado", r.q.statement], ...r.q.options.map((o) => [`opção ${o.letter}`, o.text] as [string, string]), ...(r.q.parts || []).flatMap((p) => p.options.map((o) => [`${p.n} ${o.letter}`, o.text] as [string, string]))];
}

/** Lê um argumento LaTeX a partir de i: {…} equilibrado, um comando (\\pi) ou um carácter. Devolve o índice seguinte ou -1. */
function readArg(m: string, i: number): number {
  while (m[i] === " ") i++;
  if (i >= m.length) return -1;
  if (m[i] === "{") {
    let d = 0;
    for (let j = i; j < m.length; j++) {
      if (m[j] === "\\") { j++; continue; }
      if (m[j] === "{") d++;
      else if (m[j] === "}" && --d === 0) return j + 1;
    }
    return -1;
  }
  if (m[i] === "}" || m[i] === "^" || m[i] === "_") return -1;
  if (m[i] === "\\") { const c = m.slice(i).match(/^\\[a-zA-Z]+|^\\./); return c ? i + c[0].length : -1; }
  return i + 1;
}

/** Posição de um \\frac sem dois argumentos ou de um \\sqrt sem argumento; -1 quando estão completos. */
export function incompleteCommand(m: string): number {
  for (const c of m.matchAll(/\\[dt]?frac(?![a-zA-Z])|\\sqrt(?![a-zA-Z])/g)) {
    let i = (c.index || 0) + c[0].length;
    if (c[0].endsWith("sqrt")) {
      while (m[i] === " ") i++;
      if (m[i] === "[") { const close = m.indexOf("]", i); if (close < 0) return c.index || 0; i = close + 1; }
      if (readArg(m, i) < 0) return c.index || 0;
      continue;
    }
    const a1 = readArg(m, i);
    if (a1 < 0 || readArg(m, a1) < 0) return c.index || 0;
  }
  return -1;
}

const matematica: Rule[] = [
  {
    id: "matematica.delimitadores", version: "1", category: "matematica", severity: "MEDIUM", kind: "confirmado", needsHuman: true,
    title: "Delimitadores matemáticos incompletos",
    check: (r) => {
      const out: Hit[] = [];
      for (const [name, text] of mathFields(r)) {
        if (!/[$\\]/.test(text || "")) continue;
        const { unbalanced } = mathSegments(text);
        if (unbalanced) out.push(hit(`${name}: ${unbalanced} sem par em «${snippet(text, String(text).indexOf(unbalanced[0]), 60)}»`));
      }
      return out.slice(0, 2);
    },
  },
  {
    id: "matematica.chavetas", version: "1", category: "matematica", severity: "MEDIUM", kind: "confirmado", needsHuman: true,
    title: "Chavetas, \\left/\\right ou ambientes desequilibrados",
    check: (r) => {
      const out: Hit[] = [];
      for (const [name, text] of mathFields(r)) {
        if (!/[$\\]/.test(text || "")) continue;
        for (const m of mathSegments(text).math) {
          const err = bracesBalanced(m);
          if (err) { out.push(hit(`${name}: ${err} em «${snippet(m, 0, 60)}»`)); break; }
        }
      }
      return out.slice(0, 2);
    },
  },
  {
    id: "matematica.fracao_incompleta", version: "1", category: "matematica", severity: "MEDIUM", kind: "confirmado", needsHuman: true,
    title: "Fração ou raiz incompleta",
    check: (r) => {
      for (const [name, text] of mathFields(r)) {
        for (const m of mathSegments(text).math) {
          const at = incompleteCommand(m);
          if (at >= 0) return [hit(`${name}: «${snippet(m, at, 50)}»`)];
        }
      }
      return [];
    },
  },
  {
    id: "matematica.latex_em_bruto", version: "1", category: "matematica", severity: "LOW", kind: "confirmado", needsHuman: false,
    title: "Fórmula fora de delimitadores (aparece como código)",
    check: (r) => {
      for (const [name, text] of mathFields(r)) {
        if (!/\\[a-zA-Z]/.test(text || "")) continue;
        const { rest } = mathSegments(text);
        const m = rest.match(/\\(?:frac|sqrt|times|cdot|infty|alpha|beta|pi|sum|int|lim|overline|vec|leq?|geq?|neq|in|mathbb|left|right|begin)\b/);
        if (m) return [hit(`${name}: «${snippet(rest, m.index || 0, 50)}»`, { explanation: "Comando LaTeX fora de $…$: o aluno vê o código em vez da fórmula." })];
      }
      return [];
    },
  },
  {
    id: "matematica.formula_larga", version: "1", category: "matematica", severity: "INFO", kind: "suspeita", needsHuman: false,
    title: "Fórmula longa que pode ultrapassar a largura do telemóvel",
    check: (r) => {
      for (const [name, text] of mathFields(r)) {
        for (const m of mathSegments(text).math) {
          const visible = m.replace(/\\[a-zA-Z]+|[{}^_\s]/g, "");
          if (visible.length > 70 && !/\\\\|\\begin\{(?:aligned|array|cases|matrix|pmatrix)/.test(m)) return [hit(`${name}: ${visible.length} símbolos numa só linha`)];
        }
      }
      return [];
    },
  },
];

// ---------------------------------------------------------------- organização curricular (não muda o estado de qualidade)

const curricular: Rule[] = [
  {
    id: "curricular.sem_tema", version: "1", category: "curricular", severity: "INFO", kind: "confirmado", needsHuman: false,
    title: "Sem tema associado",
    check: (r, ctx) => (nonGroup(r) && !r.q.topics.length && r.paper.subject.taxonomy && ctx.taxonomies.has(r.paper.subject.taxonomy) ? [hit("a disciplina tem taxonomia mas a pergunta não tem tema")] : []),
  },
  {
    id: "curricular.tema_desconhecido", version: "1", category: "curricular", severity: "LOW", kind: "confirmado", needsHuman: true,
    title: "Tema que não existe na taxonomia",
    check: (r, ctx) => {
      const unknown = r.q.topics.filter((t) => !ctx.topicGrade.has(t.id)).map((t) => t.id);
      return unknown.length ? [hit(`temas: ${unknown.join(", ")}`)] : [];
    },
  },
  {
    id: "curricular.ano_incompativel", version: "1", category: "curricular", severity: "INFO", kind: "suspeita", needsHuman: false,
    title: "Tema de um ano posterior ao da prova",
    check: (r, ctx) => {
      const g = Number(r.paper.grade);
      const later = r.q.topics.filter((t) => Number(ctx.topicGrade.get(t.id) || 0) > g).map((t) => `${t.id} (${ctx.topicGrade.get(t.id)}.º)`);
      return g && later.length ? [hit(`prova do ${g}.º ano; ${later.join(", ")}`)] : [];
    },
  },
  {
    id: "curricular.muitos_temas", version: "1", category: "curricular", severity: "INFO", kind: "suspeita", needsHuman: false,
    title: "Associada a muitos temas",
    check: (r) => (new Set(r.q.topics.map((t) => t.id)).size > 3 ? [hit(`${new Set(r.q.topics.map((t) => t.id)).size} temas`)] : []),
  },
];

export const RULES: Rule[] = [...enunciado, ...opcoes, ...criterios, ...imagens, ...matematica, ...curricular];

export const RULE_BY_ID = new Map(RULES.map((r) => [r.id, r]));

/** Leitor de ficheiros com cache (tamanho, cabeçalho e dimensões), para as regras de imagem. */
export function fileInfoReader(): (abs: string) => import("./core").FileInfo | null {
  const cache = new Map<string, import("./core").FileInfo | null>();
  return (abs: string) => {
    if (cache.has(abs)) return cache.get(abs)!;
    let info: import("./core").FileInfo | null = null;
    try {
      const st = fs.statSync(abs);
      if (st.isFile()) {
        const fd = fs.openSync(abs, "r");
        const head = Buffer.alloc(Math.min(st.size, 4096));
        fs.readSync(fd, head, 0, head.length, 0);
        fs.closeSync(fd);
        const dims = imageDims(head);
        info = { size: st.size, head: head.subarray(0, 64), ...(dims || {}) };
      }
    } catch { info = null; }
    cache.set(abs, info);
    return info;
  };
}

/** Assinatura dos ficheiros de imagem de uma pergunta (entra na chave da cache: uma imagem que muda volta a ser vista). */
export function imageSignature(r: QRecord, ctx: RuleContext): string {
  return imagesOf(r).map(([rel, abs]) => { const i = abs ? ctx.fileInfo(abs) : null; return `${rel}:${i ? `${i.size}.${i.head.toString("base64")}` : "x"}`; }).join("|");
}

export { isRoman };
