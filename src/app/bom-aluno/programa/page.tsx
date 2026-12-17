import AppShell from "@/components/AppShell";
import ProgramaClient from "../ProgramaClient";

export default function ProgramaPage() {
  return (
    <AppShell>
      <main className="mx-auto w-full min-w-0 max-w-7xl px-6 py-12 lg:px-10">
        <div className="mb-10">
          <h1 className="text-4xl font-bold tracking-[-0.04em] text-[#07122f]">Programa anual</h1>
          <p className="mt-3 text-lg text-[#53617f]">
            Documento encontrado, mapeamento em revisão, treino validado e simulação validada. Só os dois últimos
            entram na exportação.
          </p>
        </div>
        <ProgramaClient />
      </main>
    </AppShell>
  );
}
