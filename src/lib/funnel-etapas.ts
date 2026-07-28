/** Etapas do funil `/solicitar-atestado/{n}` — labels para o admin. */
export const ETAPAS_FUNIL: Record<
  number,
  { titulo: string; descricao: string }
> = {
  1: { titulo: "Sintomas", descricao: "Motivo de saúde e CID" },
  2: { titulo: "Dados pessoais", descricao: "Nome, CPF, telefone e e-mail" },
  3: { titulo: "Endereço", descricao: "CEP e endereço do paciente" },
  4: { titulo: "Dias de afastamento", descricao: "Quantidade de dias e preço" },
  5: { titulo: "Datas", descricao: "Período e horário da consulta" },
  6: { titulo: "Hospital", descricao: "Seleção do hospital / unidade" },
  7: { titulo: "Clínica Unimed", descricao: "Escolha da unidade Unimed" },
  8: { titulo: "Prévia do atestado", descricao: "PDF com marca d'água" },
  9: { titulo: "Pagamento", descricao: "Pix e order bumps" },
  10: { titulo: "Concluído", descricao: "Confirmação e download final" },
};

export function numeroEtapaDePath(path?: string | null): number | null {
  if (!path) return null;
  const m = path.match(/solicitar-atestado\/(\d+)/i);
  if (m) return Number(m[1]);
  return null;
}

export function labelEtapaFunil(
  step?: string | number | null,
  path?: string | null,
): string {
  const n =
    typeof step === "number"
      ? step
      : step && /^\d+$/.test(String(step))
        ? Number(step)
        : numeroEtapaDePath(path);
  if (n && ETAPAS_FUNIL[n]) {
    return `${n}. ${ETAPAS_FUNIL[n].titulo}`;
  }
  if (path?.includes("/validar")) return "Validação do atestado";
  if (path?.startsWith("/c/")) return "Link personalizado";
  if (path === "/" || path === "") return "Início";
  return path || "—";
}

export function descricaoEtapaFunil(
  step?: string | number | null,
  path?: string | null,
): string {
  const n =
    typeof step === "number"
      ? step
      : step && /^\d+$/.test(String(step))
        ? Number(step)
        : numeroEtapaDePath(path);
  if (n && ETAPAS_FUNIL[n]) return ETAPAS_FUNIL[n].descricao;
  return "";
}
