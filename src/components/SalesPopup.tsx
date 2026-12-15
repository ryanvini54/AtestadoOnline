import { useEffect, useRef, useState } from "react";
import { CheckCircle2, X } from "lucide-react";

type SalesEntry = {
  nome: string;
  cidade: string;
  dias: number;
  tempo: string;
  acao: string;
};

const NOMES = [
  "Maria S.",
  "Lucas O.",
  "Ana Paula M.",
  "Gabriel R.",
  "Juliana C.",
  "Pedro H.",
  "Camila F.",
  "Rafael T.",
  "Larissa B.",
  "Matheus A.",
  "Beatriz L.",
  "Bruno N.",
  "Fernanda G.",
  "Thiago P.",
  "Mariana V.",
  "Rodrigo K.",
  "Patrícia D.",
  "Felipe M.",
];

const CIDADES = [
  "São Paulo, SP",
  "Rio de Janeiro, RJ",
  "Belo Horizonte, MG",
  "Curitiba, PR",
  "Salvador, BA",
  "Porto Alegre, RS",
  "Fortaleza, CE",
  "Brasília, DF",
  "Goiânia, GO",
  "Recife, PE",
  "Campinas, SP",
  "Florianópolis, SC",
];

const DIAS_OPCOES = [1, 2, 2, 3, 3, 3, 5, 7];

const TEMPOS = ["agora mesmo", "há 1 min", "há 2 min", "há 3 min", "há 4 min", "há 5 min"];

const ACOES = [
  "finalizou a consulta médica e recebeu atestado de",
  "concluiu a avaliação médica e garantiu atestado de",
  "teve o atendimento aprovado e recebeu atestado de",
];

function pickRandom<T>(list: readonly T[]): T {
  return list[Math.floor(Math.random() * list.length)]!;
}

function generateEntry(lastNome?: string): SalesEntry {
  const pool = lastNome ? NOMES.filter((n) => n !== lastNome) : NOMES;
  return {
    nome: pickRandom(pool),
    cidade: pickRandom(CIDADES),
    dias: pickRandom(DIAS_OPCOES),
    tempo: pickRandom(TEMPOS),
    acao: pickRandom(ACOES),
  };
}

export function SalesPopup() {
  const [entry, setEntry] = useState<SalesEntry | null>(null);
  const [visible, setVisible] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const lastNomeRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (dismissed) return;

    let cancelled = false;
    let showTimer: number | undefined;
    let hideTimer: number | undefined;

    const scheduleNext = (delayMs: number) => {
      showTimer = window.setTimeout(() => {
        if (cancelled) return;
        const next = generateEntry(lastNomeRef.current);
        lastNomeRef.current = next.nome;
        setEntry(next);
        setVisible(true);

        hideTimer = window.setTimeout(() => {
          if (cancelled) return;
          setVisible(false);
          scheduleNext(5500 + Math.floor(Math.random() * 4500));
        }, 5500);
      }, delayMs);
    };

    scheduleNext(3500);

    return () => {
      cancelled = true;
      if (showTimer !== undefined) window.clearTimeout(showTimer);
      if (hideTimer !== undefined) window.clearTimeout(hideTimer);
    };
  }, [dismissed]);

  if (dismissed || !entry) return null;

  const diasLabel = entry.dias === 1 ? "1 dia" : `${entry.dias} dias`;

  return (
    <aside
      className={`sales-popup ${visible ? "sales-popup-visible" : "sales-popup-hidden"}`}
      role="status"
      aria-live="polite"
      aria-hidden={!visible}
    >
      <div className="sales-popup-icon" aria-hidden="true">
        <CheckCircle2 size={20} />
      </div>
      <div className="sales-popup-body">
        <div className="sales-popup-top">
          <strong>{entry.nome}</strong>
          <span>{entry.cidade}</span>
        </div>
        <p className="sales-popup-msg">
          {entry.acao} <strong>{diasLabel}</strong>
        </p>
        <small className="sales-popup-time">Verificado · {entry.tempo}</small>
      </div>
      <button
        type="button"
        className="sales-popup-close"
        aria-label="Fechar aviso"
        onClick={() => {
          setVisible(false);
          setDismissed(true);
        }}
      >
        <X size={14} />
      </button>
    </aside>
  );
}
