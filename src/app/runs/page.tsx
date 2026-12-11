import AppShell from "@/components/AppShell";
import EduqaRuns from "@/components/EduqaRuns";

export default function RunsPage() {
  return (
    <AppShell active="runs">
      <main className="mx-auto w-full min-w-0 max-w-7xl px-6 py-12 lg:px-10">
        <div className="mb-10">
          <h1 className="text-4xl font-bold tracking-[-0.04em] text-[#07122f]">Arquivo EduQA</h1>
          <p className="mt-3 text-lg text-[#53617f]">
            Importação das provas oficiais (1997–2026) do arquivo do EduQA: o que já está no sistema, o que falta e o
            progresso da run.
          </p>
        </div>
        <EduqaRuns />
      </main>
    </AppShell>
  );
}
