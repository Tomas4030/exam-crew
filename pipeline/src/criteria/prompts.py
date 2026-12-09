"""LLM prompts for the criteria pipeline.

Used as a fallback for legacy scanned PDFs whose native text layer is
corrupted (typically 2008-2014), and as the primary extractor for subjects
whose criteria don't follow the Grupo I/II/III layout (Matemática, FQ,
línguas estrangeiras…).
"""

# Whole-document variant: the model sees every page at once, so group headers
# on earlier pages give context to items on later pages.
CRITERIA_DOCUMENT_PROMPT = """Recebes TODAS as páginas de um documento oficial de CRITÉRIOS DE CLASSIFICAÇÃO de um exame nacional (Portugal):
para cada página, o texto nativo do PDF (pode faltar ou estar corrompido em PDFs antigos) e a imagem da página.

A prova é EXAM_ID. Se o documento tiver cotações para mais do que uma prova ou ano (ex: colunas
9.º ano / 12.º ano), usa SÓ a coluna desta prova.

Estes são os itens do EXAME, com o grupo e o número que usamos (grupo vazio = exame sem grupos):
EXAM_ITEMS

Extrai os critérios específicos de cada item. Usa EXATAMENTE o grupo e o número da lista acima para identificar
cada item (ex: grupo "grupo_ii", numero "1.2"). Não inventes itens que não estejam no documento; se um item do
exame não tiver critério no documento, omite-o. Se a lista tiver variantes do mesmo número (ex: "9 (Percurso A)"
e "9 (Percurso B)"), devolve um item por variante com o número EXATO da lista.
NÃO inventes respostas nem reescrevas critérios.

Para cada item devolve:
- grupo: o grupo da lista acima ("grupo_i", "parte_a", ...) ou null.
- numero: o número da lista acima.
- points: cotação máxima do item (inteiro), ou null se não aparecer.
- type: "multiple_choice", "open_answer", "calculation", "essay" ou "unknown".
- rawText: transcrição literal do critério (etapas e cotações parciais incluídas).
- correctAnswer: a chave de resposta de qualquer item de resposta fechada, como texto curto: escolha múltipla "C";
  seleção "II, III e V"; associação "a) 1; b) 3; c) 2"; ordenação "C, A, B, D". As chaves aparecem muitas vezes em
  tabelas com colunas "Itens" e "Chave" (lê-as linha a linha). Se houver Versão 1 e Versão 2, {"v1": "D", "v2": "B"}.
  Se as opções não tiverem letra e o critério indicar a opção pelo texto (ex: "Assinala apenas: ..."), copia esse texto.
  Null se o item for de resposta aberta.
- contentTopics: tópicos de conteúdo exigidos (curtos), [] se não aplicável.
- sourcePage: página onde está o critério.
- confidence: 0 a 1.

Ignora as tabelas gerais de cotações/distribuição.
Responde APENAS com JSON: {"criteriaItems": [{"grupo": null, "numero": "1", "points": 12, "type": "open_answer", "rawText": "...", "correctAnswer": null, "contentTopics": [], "sourcePage": 3, "confidence": 0.9}]}"""


def criteria_document_prompt(exam_items: list[str], exam_label: str) -> str:
    return CRITERIA_DOCUMENT_PROMPT.replace("EXAM_ID", exam_label).replace("EXAM_ITEMS", "\n".join(exam_items))
