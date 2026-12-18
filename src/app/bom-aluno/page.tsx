import Link from "next/link";
import AppShell from "@/components/AppShell";

export default function BomAlunoPage() {
  const card = "block rounded-2xl border border-[#e3e8f2] bg-white p-6 transition-colors hover:border-[#0b66f6]";
  return (
    <AppShell>
      <main className="mx-auto w-full min-w-0 max-w-7xl px-6 py-12 lg:px-10">
        <div className="mb-10">
          <h1 className="text-4xl font-bold tracking-[-0.04em] text-[#07122f]">Bom Aluno</h1>
          <p className="mt-3 text-lg text-[#53617f]">
            Áreas internas do responsável: programa anual por prova, correção numérica e caixa de revisão das comunicações públicas. Nada
            se publica nem se envia sem a tua decisão explícita.
          </p>
        </div>
        <div className="grid gap-6 sm:grid-cols-2">
          <Link href="/bom-aluno/programa" className={card}>
            <h2 className="text-xl font-bold text-[#07122f]">Programa anual</h2>
            <p className="mt-2 text-sm text-[#53617f]">
              Informação-Prova por prova, diferenças quando o documento muda e aprovação humana do mapeamento.
            </p>
          </Link>
          <Link href="/bom-aluno/numerica" className={card}>
            <h2 className="text-xl font-bold text-[#07122f]">Correção numérica</h2>
            <p className="mt-2 text-sm text-[#53617f]">
              Regras determinísticas para respostas numéricas: tolerâncias, unidades e arredondamentos. Propor, editar e aprovar.
            </p>
          </Link>
          <Link href="/bom-aluno/relatos" className={card}>
            <h2 className="text-xl font-bold text-[#07122f]">Comunicações públicas</h2>
            <p className="mt-2 text-sm text-[#53617f]">
              Relatos de alunos agrupados por pergunta, versão e motivo. Aprovar e enviar para a fila de correções.
            </p>
          </Link>
        </div>
      </main>
    </AppShell>
  );
}
