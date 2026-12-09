import AppShell from "@/components/AppShell";
import CatalogBrowser from "@/components/CatalogBrowser";

export default function CatalogPage() {
  return (
    <AppShell active="catálogo iave">
      <main className="mx-auto w-full max-w-7xl px-6 py-12 lg:px-10">
        <div className="mb-10">
          <h1 className="text-4xl font-bold tracking-[-0.04em] text-[#07122f]">Catálogo IAVE</h1>
          <p className="mt-3 text-lg text-[#53617f]">
            Provas oficiais desde 2022, listadas pela exames.com. Escolhe as que queres e o ExamCrew descarrega as
            versões e os critérios e processa tudo.
          </p>
        </div>
        <CatalogBrowser />
      </main>
    </AppShell>
  );
}
