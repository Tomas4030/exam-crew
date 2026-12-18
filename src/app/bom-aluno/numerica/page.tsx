import AppShell from "@/components/AppShell";
import NumericaClient from "../NumericaClient";

export default function NumericaPage() {
  return (
    <AppShell>
      <main className="mx-auto w-full min-w-0 max-w-7xl px-6 py-12 lg:px-10">
        <div className="mb-10">
          <h1 className="text-4xl font-bold tracking-[-0.04em] text-[#07122f]">Correção numérica</h1>
          <p className="mt-3 text-lg text-[#53617f]">
            Propostas de regras para respostas curtas numéricas, com tolerâncias, unidades e arredondamentos. Nada é aprovado
            automaticamente: só as regras aprovadas por ti passam a corrigir sozinhas; as restantes ficam em autoavaliação.
          </p>
        </div>
        <NumericaClient />
      </main>
    </AppShell>
  );
}
