export type HospitalTema = "green" | "blue" | "red";

export type Hospital = {
  id: string;
  name: string;
  /** Caminho local em /public — funil e PDF */
  logoPath: string;
  tema: HospitalTema;
  /** Unimed usa layout + fluxo atuais; demais usam layout-outros */
  layout: "unimed" | "outros";
  /** Logo mais vertical/quadrada — precisa de mais altura no header */
  logoQuadrada?: boolean;
};

export const HOSPITALS: Hospital[] = [
  {
    id: "6548868e-9426-4aab-a4c6-ea9afea70ad2",
    name: "Hospital São Camilo",
    logoPath: "/hospitals/sao-camilo.png",
    tema: "red",
    layout: "outros",
    logoQuadrada: true,
  },
  {
    id: "33832169-c09b-4828-b3d8-1590416bfa21",
    name: "UBS - Unidade Básica de Saúde",
    logoPath: "/hospitals/ubs.png",
    tema: "blue",
    layout: "outros",
  },
  {
    id: "9cf5a119-a7da-4b0a-b11b-5ef8485fd5f4",
    name: "Hapvida",
    logoPath: "/hospitals/hapvida.png",
    tema: "blue",
    layout: "outros",
  },
  {
    id: "0ae395bb-2355-4f97-9c9b-4bb0727c2e17",
    name: "Unimed",
    logoPath: "/hospitals/unimed.png",
    tema: "green",
    layout: "unimed",
  },
  {
    id: "c60bba10-e817-4847-b4a4-7d900c68eca1",
    name: "SUS",
    logoPath: "/hospitals/sus.png",
    tema: "blue",
    layout: "outros",
  },
  {
    id: "ff7c2ffd-9c10-4d52-b3ab-e56d729b4956",
    name: "UPA",
    logoPath: "/hospitals/upa.png",
    tema: "blue",
    layout: "outros",
  },
];

export function getHospitalById(id: string | null | undefined): Hospital | undefined {
  if (!id) return undefined;
  return HOSPITALS.find((h) => h.id === id);
}

export function isHospitalUnimed(id: string | null | undefined): boolean {
  return getHospitalById(id)?.layout === "unimed";
}
