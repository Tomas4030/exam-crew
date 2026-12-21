import AppShell from "@/components/AppShell";
import QualidadeClient from "./QualidadeClient";

export default function QualidadePage() {
  return (
    <AppShell>
      <main className="mx-auto w-full min-w-0 max-w-7xl px-6 py-12 lg:px-10">
        <div className="mb-10">
          <h1 className="text-4xl font-bold tracking-[-0.04em] text-[#07122f]">Qualidade das perguntas</h1>
          <p className="mt-3 text-lg text-[#53617f]">
            Resultado da última auditoria das provas extraídas. Nada aqui altera os exames: as decisões ficam registadas à parte e
            só as correções aprovadas por ti entram na exportação. Para auditar de novo corre{" "}
            <code className="rounded bg-[#f3f5fa] px-1 text-sm">scripts/question-quality/auditar.mjs</code>.
          </p>
        </div>
        <QualidadeClient />
      </main>
    </AppShell>
  );
}
