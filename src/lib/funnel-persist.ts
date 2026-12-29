import type { Clinica } from "./clinicas.functions.ts";
import { normalizarCid } from "./cid-categorias.ts";
import { addDiasIso } from "./funnel-utils.ts";

const STORAGE_KEY = "atestado-funnel-v4";
const PREVIEW_IMG_KEY = "atestado-funnel-preview-img-v4";

export type FunnelFormData = {
  hospitalId: string;
  tipoAtestado: string;
  cid: string;
  doenca: string;
  dataInicio: string;
  dataFim: string;
  horaChegada: string;
  diasAfastamento: number;
  cpf: string;
  nome: string;
  dataNascimento: string;
  email: string;
  telefone: string;
  cep: string;
  uf: string;
  cidade: string;
  rua: string;
  numero: string;
  bairro: string;
  complemento: string;
  orderBumpQr: boolean;
  orderBumpPacote3: boolean;
  aceitaTermos: boolean;
  aceitaCienteMedico: boolean;
};

export type FunnelPersisted = {
  form: FunnelFormData;
  selecionada: Clinica | null;
  clinicas: Clinica[];
  currentStep?: number;
  solicitacaoId?: string | null;
  pixOrderId?: string | null;
  conviteSlug?: string | null;
};

function canUseStorage() {
  return typeof window !== "undefined";
}

export function loadFunnelState(): FunnelPersisted | null {
  if (!canUseStorage()) return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Omit<FunnelPersisted, "form"> & {
      form: FunnelFormData & { aceitaContatoRecuperacao?: boolean };
    };
    if (!parsed?.form) return null;
    delete parsed.form.aceitaContatoRecuperacao;
    const form = {
      ...parsed.form,
      hospitalId: parsed.form.hospitalId ?? "",
      orderBumpQr: parsed.form.orderBumpQr ?? false,
      orderBumpPacote3: parsed.form.orderBumpPacote3 ?? false,
      aceitaTermos: parsed.form.aceitaTermos ?? false,
      aceitaCienteMedico: true,
    };
    if (normalizarCid(form.cid) === "J00" && /resfriado comum/i.test(form.doenca)) {
      form.doenca = "Resfriado";
    }
    if (form.dataInicio) {
      const dias = Math.max(1, Math.floor(form.diasAfastamento || 1));
      form.dataFim = addDiasIso(form.dataInicio, dias - 1);
    }
    return {
      form,
      selecionada: parsed.selecionada ?? null,
      clinicas: parsed.clinicas ?? [],
      currentStep: parsed.currentStep,
      solicitacaoId: parsed.solicitacaoId ?? null,
      pixOrderId: parsed.pixOrderId ?? null,
      conviteSlug: parsed.conviteSlug ?? null,
    };
  } catch {
    return null;
  }
}

export function saveFunnelState(state: FunnelPersisted) {
  if (!canUseStorage()) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage can be unavailable in private browsing or when the quota is full.
  }
}

export function loadFunnelPreviewImage(): string | null {
  if (!canUseStorage()) return null;
  try {
    return sessionStorage.getItem(PREVIEW_IMG_KEY);
  } catch {
    return null;
  }
}

export function saveFunnelPreviewImage(imageDataUrl: string) {
  if (!canUseStorage()) return;
  try {
    sessionStorage.setItem(PREVIEW_IMG_KEY, imageDataUrl);
  } catch {
    // The preview can be regenerated if session storage is unavailable.
  }
}

export function clearFunnelState() {
  if (!canUseStorage()) return;
  try {
    localStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(PREVIEW_IMG_KEY);
  } catch {
    // Clearing is best-effort when browser storage is disabled.
  }
}
