import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { calcularResumoGatewayEquipe } from "./admin-gateway-calc.ts";
import { dateKeyBrazil, getAdminPeriodBounds, type AdminPeriodKey } from "./admin-period.ts";
import { getRedis, REDIS_KEYS } from "./redis.ts";

export type CashExpenseCategory =
  | "trafego"
  | "gateway_taxa"
  | "sistema"
  | "comissao_extra"
  | "operacional"
  | "outros";

export const CASH_EXPENSE_CATEGORY_LABELS: Record<CashExpenseCategory, string> = {
  trafego: "Tráfego / Anúncios",
  gateway_taxa: "Taxas / Gateway",
  sistema: "Sistema / Ferramentas",
  comissao_extra: "Comissão / Bônus Extra",
  operacional: "Operacional",
  outros: "Outros",
};

export type CashScope = "geral" | "direto" | "vendedor";

export type CashExpenseRecord = {
  id: string;
  dataCaixa: string; // YYYY-MM-DD (America/Sao_Paulo)
  categoria: CashExpenseCategory;
  descricao: string;
  valor: number;
  escopo: CashScope;
  vendedorId?: string;
  vendedorNome?: string;
  criadoEm: string;
};

export type CashClosingSnapshot = {
  id: string;
  dataCaixa: string;
  escopo: CashScope;
  vendedorId?: string;
  vendedorNome?: string;
  vendasQtd: number;
  faturamentoBruto: number;
  taxasGateway: number;
  comissoes: number;
  totalGastos: number;
  lucroLiquido: number;
  observacao?: string;
  fechadoEm: string;
};

type StoreShape = {
  expenses: CashExpenseRecord[];
  closings: CashClosingSnapshot[];
};

const g = globalThis as typeof globalThis & {
  __meuatestadoCashClosing?: StoreShape;
  __meuatestadoCashClosingIsolated?: boolean;
};

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function isTestRuntime() {
  return Boolean(
    g.__meuatestadoCashClosingIsolated ||
      process.env.NODE_TEST_CONTEXT ||
      process.argv.includes("--test"),
  );
}

export function resetCashClosingForTests() {
  g.__meuatestadoCashClosingIsolated = true;
  g.__meuatestadoCashClosing = { expenses: [], closings: [] };
}

function storePath() {
  const base = process.env.VERCEL ? "/tmp" : join(process.cwd(), "data", "admin");
  return { dir: base, file: join(base, "cash-closing.json") };
}

async function hydrate(): Promise<StoreShape> {
  if (isTestRuntime()) {
    if (!g.__meuatestadoCashClosing) g.__meuatestadoCashClosing = { expenses: [], closings: [] };
    return g.__meuatestadoCashClosing;
  }

  const redis = getRedis();
  if (redis) {
    try {
      const remote = await redis.get<StoreShape>(REDIS_KEYS.cashClosing);
      if (remote && Array.isArray(remote.expenses) && Array.isArray(remote.closings)) {
        g.__meuatestadoCashClosing = remote;
        return remote;
      }
    } catch (err) {
      console.error("[cash-closing] erro ao ler Redis", err);
    }
  }

  try {
    const { file } = storePath();
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as Partial<StoreShape>;
    const shape: StoreShape = {
      expenses: Array.isArray(parsed?.expenses) ? parsed.expenses : [],
      closings: Array.isArray(parsed?.closings) ? parsed.closings : [],
    };
    g.__meuatestadoCashClosing = shape;
    return shape;
  } catch {
    if (!g.__meuatestadoCashClosing) g.__meuatestadoCashClosing = { expenses: [], closings: [] };
    return g.__meuatestadoCashClosing;
  }
}

async function persist(store: StoreShape) {
  const trimmed: StoreShape = {
    expenses: store.expenses.slice(0, 2000),
    closings: store.closings.slice(0, 500),
  };
  g.__meuatestadoCashClosing = trimmed;
  if (isTestRuntime()) return;

  const redis = getRedis();
  if (redis) {
    try {
      await redis.set(REDIS_KEYS.cashClosing, trimmed);
      return;
    } catch (err) {
      console.error("[cash-closing] erro ao salvar Redis", err);
    }
  }

  try {
    const { dir, file } = storePath();
    await mkdir(dir, { recursive: true });
    await writeFile(file, JSON.stringify(trimmed), "utf8");
  } catch {
    /* ignore */
  }
}

export async function adicionarGastoCaixa(input: {
  dataCaixa: string;
  categoria: CashExpenseCategory;
  descricao: string;
  valor: number;
  escopo: CashScope;
  vendedorId?: string;
  vendedorNome?: string;
}): Promise<CashExpenseRecord> {
  const store = await hydrate();
  const item: CashExpenseRecord = {
    id: `gasto_${randomBytes(6).toString("hex")}`,
    dataCaixa: /^\d{4}-\d{2}-\d{2}$/.test(input.dataCaixa)
      ? input.dataCaixa
      : dateKeyBrazil(new Date()),
    categoria: input.categoria,
    descricao: input.descricao.trim().slice(0, 180),
    valor: round2(Math.max(0, input.valor)),
    escopo: input.escopo,
    ...(input.escopo === "vendedor" && input.vendedorId
      ? {
          vendedorId: input.vendedorId,
          vendedorNome: input.vendedorNome?.trim() || input.vendedorId,
        }
      : input.escopo === "direto"
        ? { vendedorId: "owner", vendedorNome: "Site / Admin direto" }
        : {}),
    criadoEm: new Date().toISOString(),
  };
  store.expenses.unshift(item);
  await persist(store);
  return item;
}

export async function excluirGastoCaixa(id: string): Promise<boolean> {
  const store = await hydrate();
  const prevLen = store.expenses.length;
  store.expenses = store.expenses.filter((e) => e.id !== id);
  if (store.expenses.length === prevLen) return false;
  await persist(store);
  return true;
}

export async function excluirFechamentoCaixa(id: string): Promise<boolean> {
  const store = await hydrate();
  const prevLen = store.closings.length;
  store.closings = store.closings.filter((c) => c.id !== id);
  if (store.closings.length === prevLen) return false;
  await persist(store);
  return true;
}

function expenseMatchesPeriod(
  dataCaixa: string,
  periodo: AdminPeriodKey,
  customDateKey?: string,
  now = new Date(),
): boolean {
  if (customDateKey && /^\d{4}-\d{2}-\d{2}$/.test(customDateKey)) {
    return dataCaixa === customDateKey;
  }
  if (periodo === "all") return true;
  const { startKey, endKey } = getAdminPeriodBounds(periodo, now);
  if (startKey && dataCaixa < startKey) return false;
  if (endKey && dataCaixa > endKey) return false;
  return true;
}

export type CashClosingMemberBreakdown = {
  id: string;
  nome: string;
  escopo: CashScope;
  vendasQtd: number;
  faturamentoBruto: number;
  taxasGateway: number;
  comissaoValor: number;
  comissaoRegra: string;
  gastosAtribuidos: number;
  lucroLiquido: number;
};

export async function calcularFechamentoCaixa(input: {
  periodo?: AdminPeriodKey;
  dataEspecifica?: string;
} = {}) {
  const periodo = input.periodo ?? "today";
  const customDateKey =
    input.dataEspecifica && /^\d{4}-\d{2}-\d{2}$/.test(input.dataEspecifica)
      ? input.dataEspecifica
      : undefined;

  const [resumo, store] = await Promise.all([
    calcularResumoGatewayEquipe(periodo, customDateKey),
    hydrate(),
  ]);

  const now = new Date();
  const gastosPeriodo = store.expenses.filter((e) =>
    expenseMatchesPeriod(e.dataCaixa, periodo, customDateKey, now),
  );

  let gastosGerais = 0;
  let gastosDireto = 0;
  const gastosPorVendedor = new Map<string, number>();

  for (const gItem of gastosPeriodo) {
    if (gItem.escopo === "geral") {
      gastosGerais += gItem.valor;
    } else if (gItem.escopo === "direto") {
      gastosDireto += gItem.valor;
    } else if (gItem.escopo === "vendedor" && gItem.vendedorId) {
      gastosPorVendedor.set(
        gItem.vendedorId,
        (gastosPorVendedor.get(gItem.vendedorId) || 0) + gItem.valor,
      );
    }
  }

  gastosGerais = round2(gastosGerais);
  gastosDireto = round2(gastosDireto);

  const porVendedor: CashClosingMemberBreakdown[] = resumo.membros.map((m) => {
    const taxas = round2(Math.max(0, m.vendasPagasTotal - m.receitaLiquidaPix));
    const gastosAttr = round2(gastosPorVendedor.get(m.id) || 0);
    const lucro = round2(m.vendasPagasTotal - taxas - m.comissaoValor - gastosAttr);
    const regra =
      m.comissaoTipo === "fixo_por_venda"
        ? `R$ ${m.comissaoFixaPorVenda.toFixed(2).replace(".", ",")} / venda`
        : m.comissaoTipo === "percentual_liquido"
          ? `${m.comissaoPct}% líquido`
          : `${m.comissaoPct}% bruto`;
    return {
      id: m.id,
      nome: m.nome,
      escopo: "vendedor",
      vendasQtd: m.vendasPagasQtd,
      faturamentoBruto: m.vendasPagasTotal,
      taxasGateway: taxas,
      comissaoValor: m.comissaoValor,
      comissaoRegra: regra,
      gastosAtribuidos: gastosAttr,
      lucroLiquido: lucro,
    };
  });

  const taxasDireto = round2(
    Math.max(0, resumo.direto.vendasPagasTotal - resumo.direto.receitaLiquidaPix),
  );
  const diretoRow: CashClosingMemberBreakdown = {
    id: "owner",
    nome: "Site / Admin direto",
    escopo: "direto",
    vendasQtd: resumo.direto.vendasPagasQtd,
    faturamentoBruto: resumo.direto.vendasPagasTotal,
    taxasGateway: taxasDireto,
    comissaoValor: 0,
    comissaoRegra: "Direto",
    gastosAtribuidos: gastosDireto,
    lucroLiquido: round2(resumo.direto.vendasPagasTotal - taxasDireto - gastosDireto),
  };

  const todasLinhas = [diretoRow, ...porVendedor];
  const faturamentoBruto = round2(todasLinhas.reduce((s, r) => s + r.faturamentoBruto, 0));
  const taxasGateway = round2(todasLinhas.reduce((s, r) => s + r.taxasGateway, 0));
  const comissoesEquipe = round2(todasLinhas.reduce((s, r) => s + r.comissaoValor, 0));
  const gastosAtribuidos = round2(todasLinhas.reduce((s, r) => s + r.gastosAtribuidos, 0));
  const totalGastos = round2(gastosGerais + gastosAtribuidos);
  const vendasQtd = todasLinhas.reduce((s, r) => s + r.vendasQtd, 0);
  const lucroLiquido = round2(faturamentoBruto - taxasGateway - comissoesEquipe - totalGastos);

  return {
    periodo,
    dataEspecifica: customDateKey ?? null,
    hojeKey: dateKeyBrazil(now),
    totais: {
      vendasQtd,
      faturamentoBruto,
      taxasGateway,
      comissoesEquipe,
      gastosGerais,
      gastosAtribuidos,
      totalGastos,
      lucroLiquido,
    },
    direto: diretoRow,
    porVendedor,
    gastos: gastosPeriodo,
    fechamentos: store.closings.slice(0, 60),
  };
}

export async function salvarFechamentoCaixa(input: {
  dataCaixa: string;
  escopo: CashScope;
  vendedorId?: string;
  observacao?: string;
}): Promise<CashClosingSnapshot> {
  const dataCaixa = /^\d{4}-\d{2}-\d{2}$/.test(input.dataCaixa)
    ? input.dataCaixa
    : dateKeyBrazil(new Date());

  const calc = await calcularFechamentoCaixa({ dataEspecifica: dataCaixa });
  const store = await hydrate();

  let vendasQtd = calc.totais.vendasQtd;
  let faturamentoBruto = calc.totais.faturamentoBruto;
  let taxasGateway = calc.totais.taxasGateway;
  let comissoes = calc.totais.comissoesEquipe;
  let totalGastos = calc.totais.totalGastos;
  let lucroLiquido = calc.totais.lucroLiquido;
  let vendedorId: string | undefined;
  let vendedorNome: string | undefined;

  if (input.escopo === "direto") {
    vendasQtd = calc.direto.vendasQtd;
    faturamentoBruto = calc.direto.faturamentoBruto;
    taxasGateway = calc.direto.taxasGateway;
    comissoes = 0;
    totalGastos = calc.direto.gastosAtribuidos;
    lucroLiquido = calc.direto.lucroLiquido;
    vendedorId = "owner";
    vendedorNome = "Site / Admin direto";
  } else if (input.escopo === "vendedor" && input.vendedorId) {
    const row = calc.porVendedor.find((v) => v.id === input.vendedorId);
    if (row) {
      vendasQtd = row.vendasQtd;
      faturamentoBruto = row.faturamentoBruto;
      taxasGateway = row.taxasGateway;
      comissoes = row.comissaoValor;
      totalGastos = row.gastosAtribuidos;
      lucroLiquido = row.lucroLiquido;
      vendedorId = row.id;
      vendedorNome = row.nome;
    }
  }

  const snapshot: CashClosingSnapshot = {
    id: `cx_${randomBytes(6).toString("hex")}`,
    dataCaixa,
    escopo: input.escopo,
    ...(vendedorId ? { vendedorId, vendedorNome } : {}),
    vendasQtd,
    faturamentoBruto,
    taxasGateway,
    comissoes,
    totalGastos,
    lucroLiquido,
    ...(input.observacao?.trim() ? { observacao: input.observacao.trim().slice(0, 240) } : {}),
    fechadoEm: new Date().toISOString(),
  };

  store.closings.unshift(snapshot);
  await persist(store);
  return snapshot;
}
