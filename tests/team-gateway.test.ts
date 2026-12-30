import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { loginAdmin } from "../src/lib/admin-auth.ts";
import {
  calcularResumoGatewayEquipe,
  sanitizarRankingVendedores,
} from "../src/lib/admin-gateway-calc.ts";
import {
  dateKeyBrazil,
  isInAdminPeriod,
  isTodayBrazil,
  shiftDateKey,
} from "../src/lib/admin-period.ts";
import {
  atualizarSolicitacao,
  listarEventosOperacionais,
  listarSolicitacoes,
  registrarEventoOperacional,
  salvarSolicitacao,
  validarSessaoAdmin,
} from "../src/lib/admin-store.ts";
import {
  atualizarAdminUser,
  criarAdminUser,
  resetAdminUsersForTests,
  resolverAtorSessao,
} from "../src/lib/admin-users-store.ts";
import { salvarLinkPagamento } from "../src/lib/link-pagamento-store.ts";
import { salvarPagamento } from "../src/lib/pagamento-store.ts";
import { codificarConvite, decodificarConvite } from "../src/lib/funnel-invite.ts";
import {
  getOrCreateVapidKeys,
  listarAdminPushSubscriptions,
  removerAdminPushSubscription,
  salvarAdminPushSubscription,
} from "../src/lib/admin-push-store.ts";
import {
  adicionarGastoCaixa,
  calcularFechamentoCaixa,
  excluirGastoCaixa,
  resetCashClosingForTests,
  salvarFechamentoCaixa,
} from "../src/lib/cash-closing-store.ts";

describe("Admin Team / Sub-admin Gateway", () => {
  const prevEnv = {
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
    ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET,
    NODE_ENV: process.env.NODE_ENV,
  };

  after(() => {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetAdminUsersForTests([]);
  });

  it("cria vendedor com scrypt, bloqueia e-mail duplicado e nunca expõe passwordHash", async () => {
    resetAdminUsersForTests([]);
    const created = await criarAdminUser({
      nome: "Maria Vendedora",
      email: "Maria@Exemplo.com",
      senha: "SenhaSegura123",
      comissaoPct: 20,
    });
    assert.equal(created.success, true);
    if (!created.success) throw new Error("Falhou criação");
    assert.equal(created.user.email, "maria@exemplo.com");
    assert.equal(created.user.comissaoPct, 20);
    assert.equal("passwordHash" in created.user, false);

    const dup = await criarAdminUser({
      nome: "Outra",
      email: "maria@exemplo.com",
      senha: "OutraSenha123",
    });
    assert.equal(dup.success, false);
  });

  it("separa sessão de owner vs vendedor e revoga sessão ao pausar ou trocar senha", async () => {
    process.env.ADMIN_PASSWORD = "OwnerMasterPassword2026!";
    process.env.ADMIN_SESSION_SECRET = "gateway_test_session_secret_at_least_32_bytes_long";
    process.env.NODE_ENV = "development";

    resetAdminUsersForTests([]);
    const created = await criarAdminUser({
      nome: "João Seller",
      email: "joao@teste.com",
      senha: "JoaoPass2026",
      comissaoPct: 15,
    });
    assert.equal(created.success, true);
    if (!created.success) throw new Error("Falhou criação");

    // Owner login (email vazio)
    const ownerLogin = await loginAdmin("OwnerMasterPassword2026!", "127.0.0.10");
    assert.equal(ownerLogin.success, true);
    if (!ownerLogin.success) throw new Error("Falhou owner login");
    assert.equal(ownerLogin.role, "owner");
    assert.equal(validarSessaoAdmin(ownerLogin.session), true);

    // Seller login (email + senha)
    const sellerLogin = await loginAdmin("JoaoPass2026", "127.0.0.11", "joao@teste.com");
    assert.equal(sellerLogin.success, true);
    if (!sellerLogin.success) throw new Error("Falhou seller login");
    assert.equal(sellerLogin.role, "vendedor");
    // Vendedor NUNCA pode passar na validação de owner
    assert.equal(validarSessaoAdmin(sellerLogin.session), false);

    const actor = await resolverAtorSessao(sellerLogin.session);
    assert.ok(actor);
    assert.equal(actor.role, "vendedor");
    assert.equal(actor.userId, created.user.id);
    assert.equal(actor.comissaoPct, 15);

    // Senha errada falha
    const wrong = await loginAdmin("Errada123", "127.0.0.12", "joao@teste.com");
    assert.equal(wrong.success, false);

    // Pausar vendedor revoga sessão imediatamente
    await atualizarAdminUser(created.user.id, { ativo: false });
    const afterPause = await resolverAtorSessao(sellerLogin.session);
    assert.equal(afterPause, null);

    // Reativar e trocar senha revoga token antigo
    await atualizarAdminUser(created.user.id, { ativo: true });
    const login2 = await loginAdmin("JoaoPass2026", "127.0.0.13", "joao@teste.com");
    assert.equal(login2.success, true);
    if (!login2.success) throw new Error("Falhou relogin");

    await atualizarAdminUser(created.user.id, { novaSenha: "NovaSenha2026" });
    assert.equal(await resolverAtorSessao(login2.session), null);

    const login3 = await loginAdmin("NovaSenha2026", "127.0.0.14", "joao@teste.com");
    assert.equal(login3.success, true);
  });

  it("filtra períodos corretamente no fuso de Brasília (America/Sao_Paulo)", () => {
    // 2026-12-28T01:30:00Z = 2026-12-27 22:30 BRT (ainda ontem em Brasília)
    const now = new Date("2026-12-28T15:00:00Z"); // 12:00 BRT de 2026-12-28
    assert.equal(dateKeyBrazil(now), "2026-12-28");
    assert.equal(dateKeyBrazil("2026-12-28T01:30:00Z"), "2026-12-27");
    assert.equal(shiftDateKey("2026-12-28", -6), "2026-12-22");

    assert.equal(isTodayBrazil("2026-12-28T03:00:00Z", now), true); // 00:00 BRT hoje
    assert.equal(isTodayBrazil("2026-12-28T02:59:59Z", now), false); // 23:59 BRT ontem

    assert.equal(isInAdminPeriod("2026-12-28T01:30:00Z", "today", now), false);
    assert.equal(isInAdminPeriod("2026-12-28T01:30:00Z", "yesterday", now), true);
    assert.equal(isInAdminPeriod("2026-12-22T12:00:00Z", "7d", now), true);
    assert.equal(isInAdminPeriod("2026-12-21T12:00:00Z", "7d", now), false);
    assert.equal(isInAdminPeriod("2026-11-29T12:00:00Z", "30d", now), true);
    assert.equal(isInAdminPeriod("2026-11-28T12:00:00Z", "30d", now), false);
    assert.equal(isInAdminPeriod("2020-01-01T00:00:00Z", "all", now), true);
  });

  it("contabiliza apenas Pix confirmado (sem duplicar links e sem somar manuais) e calcula ranking/comissão", async () => {
    const origCwd = process.cwd();
    const tmpDir = mkdtempSync(join(tmpdir(), "meuatestado-gateway-test-"));
    const g = globalThis as Record<string, unknown>;
    const prevPag = g.__meuatestadoPagamentos;
    const prevAdmin = g.__meuatestadoAdmin;

    try {
      process.chdir(tmpDir);
      delete g.__meuatestadoPagamentos;
      delete g.__meuatestadoAdmin;
      resetAdminUsersForTests([]);

      const anaRes = await criarAdminUser({
        nome: "Ana Top",
        email: "ana@teste.com",
        senha: "SenhaAna123",
        comissaoPct: 20,
      });
      const brunoRes = await criarAdminUser({
        nome: "Bruno Seller",
        email: "bruno@teste.com",
        senha: "SenhaBruno123",
        comissaoPct: 10,
      });
      assert.equal(anaRes.success && brunoRes.success, true);
      if (!anaRes.success || !brunoRes.success) throw new Error("Falhou setup vendedores");

      const nowIso = new Date().toISOString();

      // 1) Ana: 1 Pix pago HOJE via link compartilhado (R$ 50,00) — NÃO pode contar 2x
      await salvarLinkPagamento({
        code: "LINKANA1",
        createdAt: nowIso,
        name: "Cliente Ana",
        cpf: "11111111111",
        uf: "SP",
        days: 2,
        amount: 50,
        paymentStatus: "paid",
        orderId: "ord_ana_1",
        transactionId: "txn_ana_1",
        paidAt: nowIso,
        criadoPorId: anaRes.user.id,
        criadoPorNome: anaRes.user.nome,
        criadoPorEmail: anaRes.user.email,
      });
      await salvarPagamento({
        orderId: "ord_ana_1",
        transactionId: "txn_ana_1",
        status: "paid",
        amount: 50,
        amountCents: 5000,
        feeAmount: 0,
        netAmount: 50,
        emv: "000201",
        createdAt: nowIso,
        createdAtUtc: "2026-12-28 12:00:00",
        paidAt: nowIso,
        paidAtUtc: "2026-12-28 12:00:00",
        customer: {
          name: "Cliente Ana",
          email: "cli@teste.com",
          phone: "11999999999",
          document: "11111111111",
        },
        tracking: {
          src: null,
          sck: null,
          utm_source: null,
          utm_campaign: null,
          utm_medium: null,
          utm_content: null,
          utm_term: null,
        },
        products: [],
        pixLinkCode: "LINKANA1",
        criadoPorId: anaRes.user.id,
        criadoPorNome: anaRes.user.nome,
        criadoPorEmail: anaRes.user.email,
      });

      // 2) Ana: 1 manual "preview" AND 1 manual legado "pago" — NENHUM pode somar no faturamento confirmado
      await salvarSolicitacao({
        paciente: "Manual Pendente",
        cpf: "22222222222",
        telefone: "11988888888",
        email: "",
        hospitalId: "unimed",
        cid: "J00",
        doenca: "Resfriado",
        dataInicio: "2026-12-28",
        dataFim: "2026-12-28",
        diasAfastamento: 1,
        tokenValidacao: "",
        validacaoUrl: "",
        status: "preview",
        criadoPorId: anaRes.user.id,
        criadoPorNome: anaRes.user.nome,
        input: {
          tipoAtestado: "Atestado para Trabalho",
          cid: "J00",
          doenca: "Resfriado",
          dataInicio: "2026-12-28",
          dataFim: "2026-12-28",
          diasAfastamento: 1,
          nome: "Manual Pendente",
          cpf: "22222222222",
          unidadeSelecionada: {
            nome: "Unimed",
            endereco: "Centro",
            bairro: "Centro",
            cidade: "SP",
            uf: "SP",
            cep: "01000000",
            telefone: "",
          },
        },
      });
      await salvarSolicitacao({
        paciente: "Manual Legado Pago",
        cpf: "33333333333",
        telefone: "11977777777",
        email: "",
        hospitalId: "unimed",
        cid: "J00",
        doenca: "Resfriado",
        dataInicio: "2026-12-28",
        dataFim: "2026-12-28",
        diasAfastamento: 1,
        tokenValidacao: "",
        validacaoUrl: "",
        status: "pago",
        criadoPorId: anaRes.user.id,
        criadoPorNome: anaRes.user.nome,
        input: {
          tipoAtestado: "Atestado para Trabalho",
          cid: "J00",
          doenca: "Resfriado",
          dataInicio: "2026-12-28",
          dataFim: "2026-12-28",
          diasAfastamento: 1,
          nome: "Manual Legado Pago",
          cpf: "33333333333",
          unidadeSelecionada: {
            nome: "Unimed",
            endereco: "Centro",
            bairro: "Centro",
            cidade: "SP",
            uf: "SP",
            cep: "01000000",
            telefone: "",
          },
        },
      });

      // 3) Bruno: 1 Pix pago hoje (R$ 28,90)
      await salvarPagamento({
        orderId: "ord_bruno_1",
        transactionId: "txn_bruno_1",
        status: "paid",
        amount: 28.9,
        amountCents: 2890,
        feeAmount: 0,
        netAmount: 28.9,
        emv: "000201",
        createdAt: nowIso,
        createdAtUtc: "2026-12-28 12:00:00",
        paidAt: nowIso,
        paidAtUtc: "2026-12-28 12:00:00",
        customer: {
          name: "Cliente Bruno",
          email: "b@teste.com",
          phone: "11966666666",
          document: "44444444444",
        },
        tracking: {
          src: null,
          sck: null,
          utm_source: null,
          utm_campaign: null,
          utm_medium: null,
          utm_content: null,
          utm_term: null,
        },
        products: [],
        criadoPorId: brunoRes.user.id,
        criadoPorNome: brunoRes.user.nome,
        criadoPorEmail: brunoRes.user.email,
      });

      const resumo = await calcularResumoGatewayEquipe("today");
      assert.equal(resumo.membros.length, 2);

      // Rank #1: Ana (R$ 50,00 — sem duplicar link e sem somar manuais!)
      const ana = resumo.membros[0]!;
      assert.equal(ana.posicao, 1);
      assert.equal(ana.id, anaRes.user.id);
      assert.equal(ana.vendasPagasQtd, 1);
      assert.equal(ana.vendasPagasTotal, 50);
      assert.equal(ana.vendidoBrutoHoje, 50);
      assert.equal(ana.receitaManual, 0);
      assert.equal(ana.comissaoValor, 10); // 20% de 50
      assert.equal(ana.comissaoHojeValor, 10);
      assert.equal(ana.liquidoPlataforma, 40);
      assert.equal(ana.manuaisCriadosQtd, 2);
      assert.equal(ana.pendentesQtd, 1); // apenas o manual preview

      // Rank #2: Bruno (R$ 28,90)
      const bruno = resumo.membros[1]!;
      assert.equal(bruno.posicao, 2);
      assert.equal(bruno.id, brunoRes.user.id);
      assert.equal(bruno.vendasPagasTotal, 28.9);
      assert.equal(bruno.comissaoValor, 2.89); // 10% de 28.90
      assert.equal(bruno.liquidoPlataforma, 26.01);

      // Totais gerais
      assert.equal(resumo.totais.totalEquipeVendido, 78.9);
      assert.equal(resumo.totais.totalEquipeVendidoHoje, 78.9);
      assert.equal(resumo.totais.totalEquipeComissoes, 12.89);
      assert.equal(resumo.totais.totalGeralVendido, 78.9);
      assert.equal(resumo.totais.totalGeralLiquido, 66.01);

      // Ranking sanitizado não expõe e-mail nem PII
      const ranking = sanitizarRankingVendedores(resumo.membros, brunoRes.user.id);
      assert.equal("email" in ranking[0]!, false);
      assert.equal(ranking[0]!.isCurrentUser, false);
      assert.equal(ranking[1]!.isCurrentUser, true);
    } finally {
      process.chdir(origCwd);
      if (prevPag === undefined) delete g.__meuatestadoPagamentos;
      else g.__meuatestadoPagamentos = prevPag;
      if (prevAdmin === undefined) delete g.__meuatestadoAdmin;
      else g.__meuatestadoAdmin = prevAdmin;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("calcula comissão fixa por venda (R$ 15) e percentual sobre líquido (pós-taxa Pix)", async () => {
    const origCwd = process.cwd();
    const tmpDir = mkdtempSync(join(tmpdir(), "meuatestado-comm-modes-"));
    const g = globalThis as Record<string, unknown>;
    const prevPag = g.__meuatestadoPagamentos;
    const prevAdmin = g.__meuatestadoAdmin;

    try {
      process.chdir(tmpDir);
      delete g.__meuatestadoPagamentos;
      delete g.__meuatestadoAdmin;
      resetAdminUsersForTests([]);

      const fixoRes = await criarAdminUser({
        nome: "Carla Fixo",
        email: "carla@teste.com",
        senha: "SenhaCarla123",
        comissaoTipo: "fixo_por_venda",
        comissaoFixaPorVenda: 15,
      });
      const liqRes = await criarAdminUser({
        nome: "Diego Liquido",
        email: "diego@teste.com",
        senha: "SenhaDiego123",
        comissaoTipo: "percentual_liquido",
        comissaoPct: 50,
      });
      assert.equal(fixoRes.success && liqRes.success, true);
      if (!fixoRes.success || !liqRes.success) throw new Error("Falhou setup");

      const nowIso = new Date().toISOString();

      // Carla: 2 vendas Pix pagas hoje -> 2 * R$ 15,00 = R$ 30,00 comissão
      for (const idx of [1, 2]) {
        await salvarPagamento({
          orderId: `ord_carla_${idx}`,
          transactionId: `txn_carla_${idx}`,
          status: "paid",
          amount: 28.9,
          amountCents: 2890,
          feeAmount: 1,
          netAmount: 27.9,
          emv: "000201",
          createdAt: nowIso,
          createdAtUtc: "2026-12-28 12:00:00",
          paidAt: nowIso,
          paidAtUtc: "2026-12-28 12:00:00",
          customer: {
            name: `Cli ${idx}`,
            email: "c@teste.com",
            phone: "11999999999",
            document: "11111111111",
          },
          tracking: {
            src: null,
            sck: null,
            utm_source: null,
            utm_campaign: null,
            utm_medium: null,
            utm_content: null,
            utm_term: null,
          },
          products: [],
          criadoPorId: fixoRes.user.id,
          criadoPorNome: fixoRes.user.nome,
        });
      }

      // Diego: 1 venda Pix paga hoje bruto R$ 40,00, líquido R$ 36,00 -> 50% de 36 = R$ 18,00
      await salvarPagamento({
        orderId: "ord_diego_1",
        transactionId: "txn_diego_1",
        status: "paid",
        amount: 40,
        amountCents: 4000,
        feeAmount: 4,
        netAmount: 36,
        emv: "000201",
        createdAt: nowIso,
        createdAtUtc: "2026-12-28 12:00:00",
        paidAt: nowIso,
        paidAtUtc: "2026-12-28 12:00:00",
        customer: {
          name: "Cli Diego",
          email: "d@teste.com",
          phone: "11988888888",
          document: "22222222222",
        },
        tracking: {
          src: null,
          sck: null,
          utm_source: null,
          utm_campaign: null,
          utm_medium: null,
          utm_content: null,
          utm_term: null,
        },
        products: [],
        criadoPorId: liqRes.user.id,
        criadoPorNome: liqRes.user.nome,
      });

      const resumo = await calcularResumoGatewayEquipe("today");
      const carla = resumo.membros.find((m) => m.id === fixoRes.user.id)!;
      const diego = resumo.membros.find((m) => m.id === liqRes.user.id)!;

      assert.equal(carla.comissaoTipo, "fixo_por_venda");
      assert.equal(carla.comissaoFixaPorVenda, 15);
      assert.equal(carla.comissaoValor, 30);
      assert.equal(carla.comissaoHojeValor, 30);

      assert.equal(diego.comissaoTipo, "percentual_liquido");
      assert.equal(diego.receitaLiquidaPix, 36);
      assert.equal(diego.comissaoValor, 18);
      assert.equal(diego.comissaoHojeValor, 18);
    } finally {
      process.chdir(origCwd);
      if (prevPag === undefined) delete g.__meuatestadoPagamentos;
      else g.__meuatestadoPagamentos = prevPag;
      if (prevAdmin === undefined) delete g.__meuatestadoAdmin;
      else g.__meuatestadoAdmin = prevAdmin;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("gera chaves VAPID e registra/remove inscrições Web Push do admin", async () => {
    const origCwd = process.cwd();
    const tmpDir = mkdtempSync(join(tmpdir(), "meuatestado-push-test-"));
    const g = globalThis as Record<string, unknown>;
    const prevVapid = g.__meuatestadoPushVapid;
    const prevSubs = g.__meuatestadoPushSubs;

    try {
      process.chdir(tmpDir);
      delete g.__meuatestadoPushVapid;
      delete g.__meuatestadoPushSubs;

      const v1 = await getOrCreateVapidKeys();
      const v2 = await getOrCreateVapidKeys();
      assert.ok(v1.publicKey.length > 20);
      assert.ok(v1.privateKey.length > 20);
      assert.equal(v1.publicKey, v2.publicKey);

      await salvarAdminPushSubscription({
        endpoint: "https://web.push.apple.com/test-sub-1",
        keys: { p256dh: "p256dh_key", auth: "auth_key" },
        userAgent: "iPhone Safari PWA",
      });
      const list1 = await listarAdminPushSubscriptions();
      assert.equal(list1.length, 1);
      assert.equal(list1[0]!.endpoint, "https://web.push.apple.com/test-sub-1");

      const remaining = await removerAdminPushSubscription(
        "https://web.push.apple.com/test-sub-1",
      );
      assert.equal(remaining, 0);
    } finally {
      process.chdir(origCwd);
      if (prevVapid === undefined) delete g.__meuatestadoPushVapid;
      else g.__meuatestadoPushVapid = prevVapid;
      if (prevSubs === undefined) delete g.__meuatestadoPushSubs;
      else g.__meuatestadoPushSubs = prevSubs;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("calcula fechamento de caixa total e separado por vendedor descontando taxas, comissões e gastos", async () => {
    const origCwd = process.cwd();
    const tmpDir = mkdtempSync(join(tmpdir(), "meuatestado-cash-test-"));
    const g = globalThis as Record<string, unknown>;
    const prevPag = g.__meuatestadoPagamentos;
    const prevAdmin = g.__meuatestadoAdmin;

    try {
      process.chdir(tmpDir);
      delete g.__meuatestadoPagamentos;
      delete g.__meuatestadoAdmin;
      resetAdminUsersForTests([]);
      resetCashClosingForTests();

      const sellerRes = await criarAdminUser({
        nome: "Lucas Caixa",
        email: "lucas@teste.com",
        senha: "SenhaLucas123",
        comissaoTipo: "fixo_por_venda",
        comissaoFixaPorVenda: 15,
      });
      assert.equal(sellerRes.success, true);
      if (!sellerRes.success) throw new Error("Falhou setup");

      const nowIso = new Date().toISOString();
      const hojeBr = dateKeyBrazil(nowIso);

      // 1 venda do vendedor: R$ 50 bruto, R$ 2 taxa -> R$ 48 líquido gateway; comissão fixa R$ 15
      await salvarPagamento({
        orderId: "ord_cx_1",
        transactionId: "txn_cx_1",
        status: "paid",
        amount: 50,
        amountCents: 5000,
        feeAmount: 2,
        netAmount: 48,
        emv: "000201",
        createdAt: nowIso,
        createdAtUtc: "2026-12-28 12:00:00",
        paidAt: nowIso,
        paidAtUtc: "2026-12-28 12:00:00",
        customer: { name: "Cli 1", email: "c@t.com", phone: "11999999999", document: "11111111111" },
        tracking: {
          src: null, sck: null, utm_source: null, utm_campaign: null,
          utm_medium: null, utm_content: null, utm_term: null,
        },
        products: [],
        criadoPorId: sellerRes.user.id,
        criadoPorNome: sellerRes.user.nome,
      });

      // 1 venda direta no site: R$ 30 bruto, R$ 1 taxa -> R$ 29 líquido gateway
      await salvarPagamento({
        orderId: "ord_cx_2",
        transactionId: "txn_cx_2",
        status: "paid",
        amount: 30,
        amountCents: 3000,
        feeAmount: 1,
        netAmount: 29,
        emv: "000201",
        createdAt: nowIso,
        createdAtUtc: "2026-12-28 12:00:00",
        paidAt: nowIso,
        paidAtUtc: "2026-12-28 12:00:00",
        customer: { name: "Cli 2", email: "d@t.com", phone: "11988888888", document: "22222222222" },
        tracking: {
          src: null, sck: null, utm_source: null, utm_campaign: null,
          utm_medium: null, utm_content: null, utm_term: null,
        },
        products: [],
      });

      // Gasto atribuído ao vendedor: R$ 10,00
      const gVend = await adicionarGastoCaixa({
        dataCaixa: hojeBr,
        categoria: "trafego",
        descricao: "Criativo vendedor",
        valor: 10,
        escopo: "vendedor",
        vendedorId: sellerRes.user.id,
        vendedorNome: sellerRes.user.nome,
      });

      // Gasto geral do dia: R$ 20,00
      await adicionarGastoCaixa({
        dataCaixa: hojeBr,
        categoria: "sistema",
        descricao: "Meta Ads Geral",
        valor: 20,
        escopo: "geral",
      });

      const calc = await calcularFechamentoCaixa({ dataEspecifica: hojeBr });

      // Vendedor: 50 bruto - 2 taxa - 15 comissão - 10 gasto = R$ 23,00 lucro
      const rowVend = calc.porVendedor.find((v) => v.id === sellerRes.user.id)!;
      assert.equal(rowVend.faturamentoBruto, 50);
      assert.equal(rowVend.taxasGateway, 2);
      assert.equal(rowVend.comissaoValor, 15);
      assert.equal(rowVend.gastosAtribuidos, 10);
      assert.equal(rowVend.lucroLiquido, 23);

      // Direto: 30 bruto - 1 taxa = R$ 29,00 lucro
      assert.equal(calc.direto.lucroLiquido, 29);

      // Total consolidado: 80 bruto - 3 taxas - 15 comissões - 30 gastos (10+20) = R$ 32,00 lucro
      assert.equal(calc.totais.faturamentoBruto, 80);
      assert.equal(calc.totais.taxasGateway, 3);
      assert.equal(calc.totais.comissoesEquipe, 15);
      assert.equal(calc.totais.gastosGerais, 20);
      assert.equal(calc.totais.totalGastos, 30);
      assert.equal(calc.totais.lucroLiquido, 32);

      // Salva fechamento e remove gasto
      const snap = await salvarFechamentoCaixa({
        dataCaixa: hojeBr,
        escopo: "vendedor",
        vendedorId: sellerRes.user.id,
        observacao: "Fechado ok",
      });
      assert.equal(snap.lucroLiquido, 23);
      assert.equal(await excluirGastoCaixa(gVend.id), true);
    } finally {
      process.chdir(origCwd);
      if (prevPag === undefined) delete g.__meuatestadoPagamentos;
      else g.__meuatestadoPagamentos = prevPag;
      if (prevAdmin === undefined) delete g.__meuatestadoAdmin;
      else g.__meuatestadoAdmin = prevAdmin;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("preserva conviteSlug no token de convite para atribuição do vendedor no funil", () => {
    const token = codificarConvite({
      nome: "Ana Paula Avelino",
      cpf: "12345678909",
      step: 1,
      conviteSlug: "ana-paula-natalia",
    });
    const decoded = decodificarConvite(token);
    assert.ok(decoded);
    assert.equal(decoded.conviteSlug, "ana-paula-natalia");
    assert.equal(decoded.nome, "Ana Paula Avelino");
  });

  it("permite reatribuir vendedor em um lead e preserva atribuição por e-mail", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "atestado-assign-"));
    const origCwd = process.cwd();
    const g = globalThis as Record<string, unknown>;
    const prevAdmin = g.__meuatestadoAdmin;
    const prevPag = g.__meuatestadoPagamentos;
    delete g.__meuatestadoAdmin;
    delete g.__meuatestadoPagamentos;
    process.chdir(tmpDir);

    try {
      await resetAdminUsersForTests();
      const natalia = await criarAdminUser({
        nome: "Natália",
        email: "natalia@meuatestado.co",
        senha: "SenhaForte123",
        comissaoPct: 20,
        comissaoTipo: "percentual_bruto",
      });
      assert.equal(natalia.success, true);
      if (!natalia.success) return;

      const lead = await salvarSolicitacao({
        paciente: "Cliente Teste Atribuição",
        cpf: "11122233344",
        cpfMascarado: "***.222.333-**",
        email: "cliente@teste.com",
        whatsapp: "11999998888",
        tipoDocumento: "atestado",
        dias: 1,
        cid: "J00",
        cidDescricao: "Resfriado",
        cidade: "São Paulo",
        uf: "SP",
        hospital: "UPA",
        medico: "Dra. Teste",
        valor: 28.9,
        status: "preview",
        criadoPorId: "owner",
        criadoPorNome: "Admin",
      });

      await atualizarSolicitacao(lead.id, {
        criadoPorId: natalia.user.id,
        criadoPorNome: natalia.user.nome,
        criadoPorEmail: natalia.user.email,
      });

      const lista = await listarSolicitacoes();
      const atualizado = lista.find((s) => s.id === lead.id);
      assert.ok(atualizado);
      assert.equal(atualizado.criadoPorId, natalia.user.id);
      assert.equal(atualizado.criadoPorNome, "Natália");
      assert.equal(atualizado.criadoPorEmail, "natalia@meuatestado.co");
    } finally {
      process.chdir(origCwd);
      if (prevPag === undefined) delete g.__meuatestadoPagamentos;
      else g.__meuatestadoPagamentos = prevPag;
      if (prevAdmin === undefined) delete g.__meuatestadoAdmin;
      else g.__meuatestadoAdmin = prevAdmin;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("registra logs operacionais com ator, status e detalhes de erro", async () => {
    await registrarEventoOperacional({
      tipo: "request.manual_failed",
      resumo: "Falha ao gerar atestado manual por Natália: CPF inválido",
      actorId: "vnd_natalia_test",
      actorNome: "Natália",
      actorEmail: "natalia@meuatestado.co",
      actorRole: "vendedor",
      status: "erro",
      detalhes: "Erro de validação: cpf: CPF inválido",
      ip: "127.0.0.1",
    });

    const logs = await listarEventosOperacionais(10);
    const encontrado = logs.find(
      (l) => l.tipo === "request.manual_failed" && l.actorEmail === "natalia@meuatestado.co",
    );
    assert.ok(encontrado);
    assert.equal(encontrado.status, "erro");
    assert.equal(encontrado.actorNome, "Natália");
    assert.equal(encontrado.actorRole, "vendedor");
    assert.match(encontrado.detalhes || "", /CPF inválido/);
  });
});
