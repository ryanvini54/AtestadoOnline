import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return (
    <div className="min-h-screen bg-gradient-to-b from-background to-accent/30">
      <header className="mx-auto max-w-6xl px-6 pt-8">
        <div className="flex items-center gap-2">
          <div className="h-8 w-8 rounded-lg bg-primary" />
          <span className="text-lg font-bold text-foreground">Atestado Fácil</span>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-6 pt-20 pb-16 text-center">
        <span className="inline-block rounded-full bg-accent px-4 py-1.5 text-xs font-medium text-accent-foreground">
          100% online · pré-visualização gratuita
        </span>
        <h1 className="mt-6 text-5xl font-bold tracking-tight text-foreground sm:text-6xl">
          Seu atestado médico<br />pronto em minutos
        </h1>
        <p className="mx-auto mt-6 max-w-2xl text-lg text-muted-foreground">
          Encontramos a unidade Unimed mais próxima do seu endereço. Preencha os dados,
          visualize o atestado em PDF e finalize quando quiser.
        </p>
        <div className="mt-10 flex justify-center gap-4">
          <Link
            to="/solicitar-atestado/$step"
            params={{ step: "1" }}
            className="inline-flex items-center justify-center rounded-lg bg-primary px-8 py-4 text-base font-semibold text-primary-foreground shadow-lg shadow-primary/20 transition hover:opacity-90"
          >
            Solicitar atestado
          </Link>
        </div>

        <div className="mt-24 grid gap-6 sm:grid-cols-3 text-left">
          {[
            { t: "1. Endereço", d: "Digite seu CEP e encontramos clínicas próximas." },
            { t: "2. Dados", d: "Motivo, período de afastamento e informações pessoais." },
            { t: "3. Preview", d: "Visualize o PDF do atestado antes de pagar." },
          ].map((s) => (
            <div key={s.t} className="rounded-xl border bg-card p-6">
              <h3 className="font-semibold text-card-foreground">{s.t}</h3>
              <p className="mt-2 text-sm text-muted-foreground">{s.d}</p>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
