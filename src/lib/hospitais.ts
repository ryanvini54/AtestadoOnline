export type HospitalTema = "green" | "blue" | "red";

export type Hospital = {
  id: string;
  name: string;
  logoUrl: string;
  /** Caminho local em /public para o funil e o PDF */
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
    logoUrl:
      "https://riinbjromntmzfdtfbcw.supabase.co/storage/v1/object/public/hospitals/1767654174592-mjtb9j.webp",
    logoPath: "/hospitals/sao-camilo.png",
    tema: "red",
    layout: "outros",
    logoQuadrada: true,
  },
  {
    id: "33832169-c09b-4828-b3d8-1590416bfa21",
    name: "UBS - Unidade Básica de Saúde",
    logoUrl:
      "https://riinbjromntmzfdtfbcw.supabase.co/storage/v1/object/public/hospitals/1767654132699-6z2eus.jpg",
    logoPath: "/hospitals/ubs.png",
    tema: "blue",
    layout: "outros",
  },
  {
    id: "9cf5a119-a7da-4b0a-b11b-5ef8485fd5f4",
    name: "Hapvida",
    logoUrl:
      "https://riinbjromntmzfdtfbcw.supabase.co/storage/v1/object/public/hospitals/1767654032964-vkuo1e.png",
    logoPath: "/hospitals/hapvida.png",
    tema: "blue",
    layout: "outros",
  },
  {
    id: "0ae395bb-2355-4f97-9c9b-4bb0727c2e17",
    name: "Unimed",
    logoUrl:
      "https://riinbjromntmzfdtfbcw.supabase.co/storage/v1/object/public/hospitals/1767653949753-zio9zu.png",
    logoPath: "/hospitals/unimed.png",
    tema: "green",
    layout: "unimed",
  },
  {
    id: "c60bba10-e817-4847-b4a4-7d900c68eca1",
    name: "SUS",
    logoUrl:
      "https://riinbjromntmzfdtfbcw.supabase.co/storage/v1/object/public/hospitals/1767653090110-ifgfq.png",
    logoPath: "/hospitals/sus.png",
    tema: "blue",
    layout: "outros",
  },
  {
    id: "ff7c2ffd-9c10-4d52-b3ab-e56d729b4956",
    name: "UPA",
    logoUrl:
      "https://riinbjromntmzfdtfbcw.supabase.co/storage/v1/object/public/hospitals/1767577226398-g1mlt.jpg",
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
