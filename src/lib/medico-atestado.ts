import { isHospitalUnimed } from "./hospitais.ts";

/** Médico Unimed (layout atual) */
export const MEDICO_UNIMED = {
  nome: "Dr(a). WALTER HARUAN I",
  crm: "17514",
  nomePdf: "DR(a). WALTER HARUAN I",
} as const;

/** Médico para Hapvida, SUS, UPA, UBS, São Camilo e demais */
export const MEDICO_OUTROS = {
  nome: "Dra. Helena Cristina Amorim Prado",
  crm: "197965",
  nomePdf: "DRA. HELENA CRISTINA AMORIM PRADO",
} as const;

/** @deprecated use medicoParaHospital — mantido p/ compat */
export const MEDICO_ATESTADO = MEDICO_UNIMED;

export type MedicoAtestado = {
  nome: string;
  crm: string;
  nomePdf: string;
};

export function medicoParaHospital(hospitalId?: string | null): MedicoAtestado {
  if (isHospitalUnimed(hospitalId)) return MEDICO_UNIMED;
  return MEDICO_OUTROS;
}

export function formatarCrmMedico(medico: MedicoAtestado, uf?: string | null) {
  const u = (uf || "").trim().toUpperCase();
  return u ? `${medico.crm} - ${u}` : medico.crm;
}
