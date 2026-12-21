// Fase K.1.4: regista a revisão independente (coordenação, Opus) nos resultados dos lotes de validação.
// Cada entrada foi verificada à mão no PDF oficial; o resultado do agente fica guardado em `resultadoAgente` quando
// a revisão o altera. Idempotente: correr de novo não muda nada.
//
//   node scripts/question-quality/k1-revisao.mjs [--gravar]
import fs from "node:fs";
import path from "node:path";

const D = path.join(process.env.QQ_DATA_DIR || path.join("data", "question-quality"), "k1", "validacao");
const at = "2026-12-21";
const C = (nota) => ({ revisaoIndependente: "confirmada", notaRevisao: nota });
const REV = {
  // amostra fixa (ordem do hash do id): 6 prioritárias (completar / colunas misturadas) + 10 validadas
  cor_096bee36e52e: C("Critérios 712 EE p.4: «18. (C)»; opção C = «I-c; II-b; III-a»."),
  cor_438cd131495f: C("Critérios: «12. (C)»."),
  cor_bb871b30ec8b: C("Critérios: «6. (C)»."),
  cor_50026baee042: C("Critérios 712 1.ª F.: «2. (C) (D)», versão 1 = (C)."),
  cor_70e6bfffea2f: C("Critérios 517 p.4, 2.3: «Chave: a) amie; b) union; c) opinion; d) durement; e) stupéfiés; f) fruit»."),
  cor_6bb2cdb90343: C("Critérios 839 1.ª F.: «6. … Chave: a) recorda; b) muda; c) continua»."),
  cor_b260abb34f5e: C("Critérios Espanhol (uzmyl1) p.2: «3.2. a.»."),
  cor_eff81ae5a3cb: C("Critérios: «(a) – 2, 6, 9; (b) – 3, 4, 8; (c) – 1, 5, 7» = chave proposta."),
  cor_23dc8caa9af8: C("Critérios 501 1.ª F. p.3: «2.1. – (c)»."),
  cor_0b8f055d808b: C("Critérios: «1. – c. 2. – g. 3. – a. 4. – d. 5. – h.»."),
  cor_690c6c25416a: C("Critérios 702 EE p.6: «5. … Opção (D)»."),
  cor_34b8fe53c5e7: C("Critérios: «(a) – (2), (5); (b) – (1), (4), (7), (8); (c) – (3), (6), (9)» = chave proposta."),
  cor_e93cb56401fd: C("Critérios 702 p.7: «3. … Versão 1 – Opção (C)»."),
  cor_489dc927415a: C("Critérios: «(a) → (1); (4) (b) → (2); (7) (c) → (3); (5); (6)» = chave proposta."),
  cor_31902e8a3a25: C("Critérios 848/2018 p.9: «38. … R: A»."),
  cor_851b42acf772: C("Critérios 401 (digitalizado) p.2, lido em imagem: «Chave: … 6. a)»."),
  // decisões críticas
  cor_2b639eee246d: C("Critérios Espanhol (uzmyl1) p.2: «3.6. a.»; opção A = «a estos». A chave extraída (B) estava errada; a alteração (A) está certa."),
  cor_55c4546ca366: C("24 opções = 4 por frase (1: A–D, 2: E–H, …); «1. d) 2. b) 3. c) 4. a) 5. b) 6. b)» → D, F, K, M, R, V. Alteração certa."),
  cor_72cd7602dd87: C("Confirmado: grupo_b_q26_option_f.png é um fragmento quase em branco; a opção C não tem imagem. Nova extração necessária."),
  cor_67638238ef5b: {
    revisaoIndependente: "contestada", resultado: "VALIDADA_TECNICAMENTE",
    notaRevisao: "O enunciado só estava cortado no manifesto do lote (600 caracteres); em data/output tem 1072 caracteres e termina com a pergunta do 6.2. Chave (D) da versão 1 confirmada pelo agente. Continua a depender da Figura 8.",
  },
};

const gravar = process.argv.includes("--gravar");
let n = 0, mudou = 0;
const vistos = new Set();
for (const f of fs.readdirSync(D).filter((x) => /^lote-\d+\.resultado\.json$/.test(x))) {
  const file = path.join(D, f);
  const j = JSON.parse(fs.readFileSync(file, "utf8"));
  let dirty = false;
  for (const it of j.itens) {
    const r = REV[it.id];
    if (!r) continue;
    vistos.add(it.id);
    n++;
    const next = { ...it, ...r, revisaoEm: at };
    if (r.resultado && r.resultado !== it.resultado && !it.resultadoAgente) next.resultadoAgente = it.resultado;
    if (r.resultado && it.resultadoAgente) next.resultadoAgente = it.resultadoAgente;
    if (JSON.stringify(next) !== JSON.stringify(it)) { Object.assign(it, next); dirty = true; mudou++; }
  }
  if (dirty && gravar) fs.writeFileSync(file, JSON.stringify(j, null, 1));
}
const falta = Object.keys(REV).filter((k) => !vistos.has(k));
console.log(JSON.stringify({ revistas: n, alteradas: mudou, gravado: gravar, naoEncontradas: falta }));
if (falta.length) process.exit(1);
