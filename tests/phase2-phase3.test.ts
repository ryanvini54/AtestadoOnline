import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { mascararCpfAdmin } from "../src/lib/admin-store.ts";
import { buildAtestadoPdfBytes } from "../src/lib/atestado-pdf.ts";
import { CID_GRUPOS_ADMIN } from "../src/lib/cid-catalog-official.ts";
import {
  alternarStatusCid,
  criarCid,
  listarCids,
  listarHistoricoCid,
  obterMetadadosDatasetCid,
} from "../src/lib/cid-store.ts";
import { getFeatureFlags } from "../src/lib/feature-flags.ts";
import { loadFunnelState, saveFunnelState, type FunnelFormData } from "../src/lib/funnel-persist.ts";
import { trackMetaEvent } from "../src/lib/tracking-events.ts";

const flagKeys = [
  "FF_POSTGRES_DUAL_WRITE",
  "FF_POSTGRES_PRIMARY",
  "FF_VERIFICATION_V2",
  "FF_CRM_EVENTS",
  "FF_WHATSAPP_CLOUD",
  "FF_AI_SUPPORT",
  "FF_REMARKETING_ENGINE",
] as const;

const savedFlagEnv = new Map<string, string | undefined>();

afterEach(() => {
  for (const [key, val] of savedFlagEnv) {
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }
  savedFlagEnv.clear();
});

test("Meta Pixel is not injected unconditionally in __root.tsx and trackMetaEvent requires consent", async () => {
  const rootPath = join(process.cwd(), "src", "routes", "__root.tsx");
  const rootSource = await readFile(rootPath, "utf8");
  assert.equal(rootSource.includes("META_PIXEL_INIT_SCRIPT"), false);
  assert.equal(rootSource.includes("facebook.com/tr"), false);

  const descriptors = {
    window: Object.getOwnPropertyDescriptor(globalThis, "window"),
    localStorage: Object.getOwnPropertyDescriptor(globalThis, "localStorage"),
  };
  const calls: unknown[][] = [];

  try {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      } as unknown as Storage,
    });
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { pathname: "/solicitar-atestado", protocol: "https:", search: "" },
        fbq: (...args: unknown[]) => calls.push(args),
      } as unknown as Window,
    });

    trackMetaEvent("InitiateCheckout", { value: 19.9 });
    assert.equal(calls.length, 0);
  } finally {
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Record<string, unknown>)[key];
    }
  }
});

test("funnel persistence preserves solicitacaoId and pixOrderId across reloads", () => {
  const descriptors = {
    window: Object.getOwnPropertyDescriptor(globalThis, "window"),
    localStorage: Object.getOwnPropertyDescriptor(globalThis, "localStorage"),
  };
  const store = new Map<string, string>();
  try {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {} as Window,
    });
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      } as unknown as Storage,
    });

    const form = {
      hospitalId: "0ae395bb-2355-4f97-9c9b-4bb0727c2e17",
      tipoAtestado: "Atestado para Trabalho",
      cid: "J00",
      doenca: "Resfriado",
      dataInicio: "2026-12-17",
      dataFim: "2026-12-17",
      horaChegada: "09:00",
      diasAfastamento: 1,
      cpf: "123.456.789-00",
      nome: "Paciente Teste",
      dataNascimento: "01/01/1990",
      email: "teste@exemplo.com",
      telefone: "(11) 99999-9999",
      cep: "01001-000",
      uf: "SP",
      cidade: "São Paulo",
      rua: "Praça da Sé",
      numero: "1",
      bairro: "Sé",
      complemento: "",
      orderBumpQr: false,
      orderBumpPacote3: false,
      aceitaTermos: true,
      aceitaCienteMedico: true,
    } satisfies FunnelFormData;

    saveFunnelState({
      form,
      selecionada: null,
      clinicas: [],
      currentStep: 9,
      solicitacaoId: "sol_abc123",
      pixOrderId: "ord_xyz789",
    });

    const loaded = loadFunnelState();
    assert.ok(loaded);
    assert.equal(loaded.solicitacaoId, "sol_abc123");
    assert.equal(loaded.pixOrderId, "ord_xyz789");
    assert.equal(loaded.currentStep, 9);
  } finally {
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Record<string, unknown>)[key];
    }
  }
});

test("mascararCpfAdmin masks sensitive digits for overview displays", () => {
  assert.equal(mascararCpfAdmin("123.456.789-00"), "***.456.789-**");
  assert.equal(mascararCpfAdmin("12345678900"), "***.456.789-**");
  assert.equal(mascararCpfAdmin("123"), "—");
});

test("feature flags default to false and honor truthy env vars", () => {
  for (const key of flagKeys) {
    savedFlagEnv.set(key, process.env[key]);
    delete process.env[key];
  }
  const defaults = getFeatureFlags();
  assert.equal(defaults.FF_POSTGRES_DUAL_WRITE, false);
  assert.equal(defaults.FF_CRM_EVENTS, false);
  assert.equal(defaults.FF_VERIFICATION_V2, false);

  process.env.FF_VERIFICATION_V2 = "true";
  process.env.FF_CRM_EVENTS = "1";
  const updated = getFeatureFlags();
  assert.equal(updated.FF_VERIFICATION_V2, true);
  assert.equal(updated.FF_CRM_EVENTS, true);
  assert.equal(updated.FF_REMARKETING_ENGINE, false);
});

test("CID-10 store provides dataset provenance, search, filtering, creation, status toggle, and audit trail", async () => {
  const meta = obterMetadadosDatasetCid();
  assert.ok(meta.source.includes("CID-10"));
  assert.ok(meta.version.length > 0);

  const byCode = await listarCids({ busca: "M54.5" });
  assert.ok(byCode.some((c) => c.codigo === "M54.5"));

  const byDesc = await listarCids({ busca: "lombalgia" });
  assert.ok(byDesc.some((c) => c.codigo === "M54.5"));

  const invalid = await criarCid(
    {
      codigo: "INVALIDO",
      categoria: "Cat",
      subcategoria: "Sub",
      descricaoOficial: "Desc",
    },
    "test",
  );
  assert.equal(invalid.success, false);

  const uniqueCode = "Z99.9";
  const created = await criarCid(
    {
      codigo: uniqueCode,
      categoria: "Fatores que influenciam o estado de saúde e o contato com serviços (Z00–Z99)",
      subcategoria: "Dependência de máquinas",
      descricaoOficial: "Dependência de máquina e aparelho capacitante não especificado",
      ativo: true,
    },
    "test-runner",
  );
  if (created.success) {
    assert.equal(created.record.codigo, uniqueCode);
  }

  const toggled = await alternarStatusCid(uniqueCode, false, "test-runner");
  assert.equal(toggled.success, true);
  if (toggled.success) {
    assert.equal(toggled.record.ativo, false);
  }

  const activeOnly = await listarCids({ busca: uniqueCode, status: "ativos" });
  assert.equal(activeOnly.length, 0);

  const historico = await listarHistoricoCid(20);
  assert.ok(historico.some((h) => h.codigo === uniqueCode && h.acao === "desativacao"));
});

test("CID catalog is organized by admin groups and PDF generation supports omitirQrCode and marcaDagua", async () => {
  const todos = await listarCids({ status: "ativos" });
  const gruposPresentes = new Set(todos.map((c) => c.grupoAdmin));
  for (const grupo of [
    "Principais",
    "Vias aéreas e infecções",
    "Gastrointestinal",
    "Neurológico e geral",
    "Saúde mental",
  ]) {
    assert.ok(gruposPresentes.has(grupo), `Grupo ausente: ${grupo}`);
  }
  assert.equal(CID_GRUPOS_ADMIN[0], "Principais");
  for (const code of ["J00", "J11", "K29.7", "R07.4", "F41.9", "K80.2", "A08.4", "S06.0", "F41.0"]) {
    assert.ok(todos.some((c) => c.codigo === code), `CID esperado ausente: ${code}`);
  }

  const baseInput = {
    tipoAtestado: "Atestado para Trabalho",
    cid: "R07.4",
    doenca: "Dor torácica, não especificada",
    dataInicio: "2026-12-17",
    dataFim: "2026-12-17",
    horaChegada: "09:00",
    diasAfastamento: 1,
    nome: "Paciente Teste Admin",
    cpf: "12345678900",
    cidadePaciente: "São Paulo",
    ufPaciente: "SP",
    unidadeSelecionada: {
      nome: "Unimed São Paulo",
      endereco: "Av. Paulista, 1000",
      bairro: "Bela Vista",
      cidade: "São Paulo",
      uf: "SP",
      cep: "01310-100",
      telefone: "(11) 3000-0000",
    },
  };

  const pdfComQrSemMarca = await buildAtestadoPdfBytes({
    ...baseInput,
    validacaoUrl: "https://www.meuatestado.co/validar/test123",
    omitirQrCode: false,
    marcaDagua: false,
  });
  assert.ok(pdfComQrSemMarca.length > 1000);
  assert.equal(Buffer.from(pdfComQrSemMarca.slice(0, 4)).toString("utf8"), "%PDF");

  const pdfSemQrComMarca = await buildAtestadoPdfBytes({
    ...baseInput,
    omitirQrCode: true,
    marcaDagua: true,
  });
  assert.ok(pdfSemQrComMarca.length > 1000);
  assert.equal(Buffer.from(pdfSemQrComMarca.slice(0, 4)).toString("utf8"), "%PDF");
});
