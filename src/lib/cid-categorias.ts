export type CidOpcao = {
  cid: string;
  descricao: string;
};

export type MotivoSaude = {
  id: string;
  label: string;
  cid: string;
  /** Texto que aparece no atestado */
  descricao: string;
  emoji: string;
};

/** Motivos principais — seleção simplificada no funnel */
export const MOTIVOS_SAUDE: MotivoSaude[] = [
  {
    id: "dor-cabeca",
    label: "Dor de cabeça",
    cid: "R51",
    descricao: "Dor de cabeça",
    emoji: "🤕",
  },
  {
    id: "febre",
    label: "Febre",
    cid: "R50.9",
    descricao: "Estado febril",
    emoji: "🌡️",
  },
  {
    id: "resfriado-gripe",
    label: "Tosse ou gripe",
    cid: "J00",
    descricao: "Resfriado",
    emoji: "🤧",
  },
  {
    id: "dor-garganta",
    label: "Dor de garganta",
    cid: "J02.9",
    descricao: "Faringite aguda",
    emoji: "😷",
  },
  {
    id: "dor-corpo",
    label: "Dor no corpo",
    cid: "M79.1",
    descricao: "Mialgia",
    emoji: "😣",
  },
  {
    id: "gastroenterite",
    label: "Problemas digestivos",
    cid: "A09",
    descricao: "Gastroenterite",
    emoji: "🤢",
  },
  {
    id: "alergias",
    label: "Alergias",
    cid: "T78.4",
    descricao: "Alergia",
    emoji: "🌼",
  },
  {
    id: "estresse",
    label: "Ansiedade ou estresse",
    cid: "F43.9",
    descricao: "Estresse",
    emoji: "😰",
  },
  {
    id: "checkup",
    label: "Quero fazer um check-up",
    cid: "Z00.0",
    descricao: "Avaliação clínica de rotina",
    emoji: "❤️",
  },
  {
    id: "enxaqueca",
    label: "Enxaqueca",
    cid: "G43.9",
    descricao: "Enxaqueca",
    emoji: "🧠",
  },
  {
    id: "dor-costas",
    label: "Dor nas costas",
    cid: "M54.5",
    descricao: "Lombalgia",
    emoji: "🦴",
  },
  {
    id: "colica-menstrual",
    label: "Cólica menstrual",
    cid: "N94.6",
    descricao: "Cólica menstrual",
    emoji: "🌸",
  },
  {
    id: "cistite",
    label: "Cistite",
    cid: "N30.9",
    descricao: "Cistite",
    emoji: "🩺",
  },
  {
    id: "outro",
    label: "Outro motivo",
    cid: "R69",
    descricao: "",
    emoji: "💬",
  },
];

/** Lista plana (compatibilidade). */
export const CID_OPCOES: CidOpcao[] = MOTIVOS_SAUDE.map((m) => ({
  cid: m.cid,
  descricao: m.descricao,
}));

/** @deprecated Use MOTIVOS_SAUDE — mantido para imports antigos */
export type CidCategoria = {
  id: string;
  nome: string;
  icon: "lungs" | "virus" | "stethoscope" | "bone" | "hospital";
  opcoes: CidOpcao[];
};

export const CID_CATEGORIAS: CidCategoria[] = [
  {
    id: "principais",
    nome: "Motivos principais",
    icon: "stethoscope",
    opcoes: CID_OPCOES,
  },
];

export const CID_REGEX = /^[A-Za-z]\d{2}(\.\d{1,2})?$/;

export function normalizarCid(cid: string) {
  return cid.trim().toUpperCase();
}

/** Texto da doença no corpo do atestado (sem termos extras do CID). */
export function textoDoencaNoAtestado(doenca: string, cid?: string) {
  if (normalizarCid(cid ?? "") === "J00") return "resfriado";
  const t = doenca.trim().toLowerCase();
  if (t === "resfriado comum" || t === "resfriado / gripe") return "resfriado";
  return t;
}

export const TIPOS_ATESTADO = [
  { label: "Atestado para Trabalho", icon: "briefcase" },
  { label: "Atestado para Escola/Faculdade", icon: "graduationCap" },
  { label: "Atestado para Acompanhante", icon: "users" },
  { label: "Atestado de Comparecimento", icon: "calendarCheck" },
] as const;

export type TipoAtestadoIcon = (typeof TIPOS_ATESTADO)[number]["icon"];
