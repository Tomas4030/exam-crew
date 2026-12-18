import { NextResponse } from "next/server";
import { dataDirFromEnv } from "@/lib/bomAluno/program";
import { loadIdentity } from "@/lib/bomAluno/identity";
import { loadSiteData } from "@/lib/siteExport/model";
import { mergeProposals, numericCandidates, proposeNumericRules, readNumFile, updateNumRule, type NumAction, type NumRule } from "@/lib/bomAluno/numeric";
import { sameOrigin } from "../guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Regras numéricas (todos os estados). */
export async function GET() {
  try {
    const f = await readNumFile(dataDirFromEnv());
    const rules = Object.entries(f.rules).map(([key, e]) => ({ key, ...e }));
    const counts = { proposta: 0, aprovada: 0, rejeitada: 0 };
    for (const r of rules) counts[r.status]++;
    return NextResponse.json({ rules, counts });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha." }, { status: 500 });
  }
}

/**
 * { action: "generate" } lê as provas e o livro de identidade localmente e junta propostas (nada é aprovado).
 * { action: "save"|"approve"|"reject", key, by, rule? }
 */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Origem não permitida." }, { status: 403 });
  const body = await request.json().catch(() => ({}));
  const dir = dataDirFromEnv();
  try {
    switch (body?.action) {
      case "generate": {
        const { papers } = await loadSiteData();
        // O livro é só lido: os ids dos itens novos ficam em memória e nada se grava aqui.
        const candidates = numericCandidates(papers, loadIdentity(dir));
        const proposals = proposeNumericRules(candidates);
        const merged = await mergeProposals(dir, proposals);
        return NextResponse.json({ candidates: candidates.length, proposals: proposals.length, ...merged });
      }
      case "save":
      case "approve":
      case "reject": {
        const key = String(body.key || "");
        if (!key) return NextResponse.json({ error: "Indica a regra (key)." }, { status: 400 });
        const rule = body.rule && typeof body.rule === "object" ? (body.rule as NumRule) : undefined;
        return NextResponse.json(await updateNumRule(dir, key, { action: body.action as NumAction, by: String(body.by || ""), rule }));
      }
      default:
        return NextResponse.json({ error: "Ação inválida." }, { status: 400 });
    }
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Falha." }, { status: 400 });
  }
}
