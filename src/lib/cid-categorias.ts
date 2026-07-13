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
  icon:
    | "thermometer"
    | "activity"
    | "zap"
    | "brain"
    | "baby";
};

/** Motivos principais — seleção simplificada no funnel */
export const MOTIVOS_SAUDE: MotivoSaude[] = [
  {
    id: "resfriado-gripe",
    label: "Resfriado / gripe",
    cid: "J00",
    descricao: "Resfriado",
    icon: "thermometer",
  },
  {
    id: "gastroenterite",
    label: "Gastroenterite",
    cid: "A09",
    descricao: "Gastroenterite",
    icon: "activity",
  },
  {
    id: "dor-cabeca",
    label: "Dor de cabeça",
    cid: "R51",
    descricao: "Dor de cabeça",
    icon: "brain",
  },
  {
    id: "estresse",
    label: "Estresse",
    cid: "F43.9",
    descricao: "Estresse",
    icon: "zap",
  },
  {
    id: "enxaqueca",
    label: "Enxaqueca",
    cid: "G43.9",
    descricao: "Enxaqueca",
    icon: "brain",
  },
  {
    id: "dor-costas",
    label: "Dor nas costas",
    cid: "M54.5",
    descricao: "Lombalgia",
    icon: "activity",
  },
  {
    id: "colica-menstrual",
    label: "Cólica menstrual",
    cid: "N94.6",
    descricao: "Cólica menstrual",
    icon: "baby",
  },
  {
    id: "cistite",
    label: "Cistite",
    cid: "N30.9",
    descricao: "Cistite",
    icon: "activity",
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
