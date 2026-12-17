import AppShell from "@/components/AppShell";
import RelatosClient from "../RelatosClient";

export default function RelatosPage() {
  return (
    <AppShell>
      <main className="mx-auto w-full min-w-0 max-w-7xl px-6 py-12 lg:px-10">
        <div className="mb-10">
          <h1 className="text-4xl font-bold tracking-[-0.04em] text-[#07122f]">Comunicações públicas</h1>
          <p className="mt-3 text-lg text-[#53617f]">
            O volume só ordena a lista. O texto dos alunos é um comentário: nunca é executado nem vira instrução.
          </p>
        </div>
        <RelatosClient />
      </main>
    </AppShell>
  );
}
