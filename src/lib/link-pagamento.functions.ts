import { createServerFn } from "@tanstack/react-start";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { marcarPagoPorCpf, registrarEventoOperacional } from "./admin-store.ts";
import { resolverAtorSessao } from "./admin-users-store.ts";
import { cpfValido, UFS } from "./funnel-utils.ts";
import {
  atualizarLinkPagamento,
  buscarLinkPagamento,
  hasActivePixCharge,
  listarLinksPagamento,
  marcarLinkPagamentoPago,
  salvarLinkPagamento,
  toPublicPixLink,
  type PixLinkRecord,
} from "./link-pagamento-store.ts";
import {
  acquirePagamentoConfirmationLock,
  atualizarPagamento,
  buscarPagamentoPorOrder,
  releasePagamentoConfirmationLock,
  salvarPagamento,
  type PagamentoRegistro,
} from "./pagamento-store.ts";
import { criarTransacaoPix, buscarTransacao } from "./payment-gateway.ts";
import { isVerifiedPaidTransaction } from "./payment-webhook-security.ts";
import { registrarNotificacaoPixAprovado } from "./payment-notification.ts";
import { labelDias, precoPorDias } from "./precos-atestado.ts";
import { hasDurableRedis } from "./redis.ts";
import { toUtmifyUtc } from "./utmify.ts";

export const PIX_LINK_CODE_REGEX = /^[A-Za-z0-9_-]{6,16}$/;

const createLinkSchema = z.object({
  session: z.string().min(1),
  nome: z.string().trim().min(2).max(120),
  cpf: z
    .string()
    .transform((value) => value.replace(/\D/g, ""))
    .refine(cpfValido, "CPF inválido."),
  whatsapp: z
    .string()
    .optional()
    .default("")
    .transform((value) => value.replace(/\D/g, ""))
    .refine((value) => !value || (value.length >= 10 && value.length <= 13), "WhatsApp inválido."),
  dias: z.number().int().min(1).max(365),
  valor: z.number().positive().max(1_000_000).optional(),
  uf: z.enum(UFS),
});

function clientSafeError(err: unknown): string {
  const msg = err instanceof Error ? err.message : "Não foi possível gerar o Pix.";
  if (
    /ryzehub|cyberhub|usecyberhub|sigilopay|utmify|gateway|api\.use|x-api-key|x-secret-key|x-public-key|sk_live|payment-gateway|redis/i.test(
      msg,
    )
  ) {
    return "Não foi possível gerar o pagamento. Tente novamente em instantes.";
  }
  return msg;
}

const EMPTY_TRACKING = {
  src: null,
  sck: null,
  utm_source: null,
  utm_campaign: null,
  utm_medium: null,
  utm_content: null,
  utm_term: null,
} as const;

export const adminCriarLinkPagamento = createServerFn({ method: "POST" })
  .validator((data: unknown) => createLinkSchema.parse(data))
  .handler(async ({ data }) => {
    const actor = await resolverAtorSessao(data.session);
    if (!actor) {
      return { success: false as const, message: "Sessão administrativa inválida ou expirada." };
    }
    if (process.env.NODE_ENV === "production" && !hasDurableRedis()) {
      return {
        success: false as const,
        message: "Configure o Redis em Production antes de criar links de pagamento.",
      };
    }

    const code = randomBytes(6).toString("base64url");
    const amount = Math.round((data.valor ?? precoPorDias(data.dias)) * 100) / 100;
    const record: PixLinkRecord = {
      code,
      createdAt: new Date().toISOString(),
      name: data.nome,
      cpf: data.cpf,
      ...(data.whatsapp ? { whatsapp: data.whatsapp } : {}),
      uf: data.uf,
      days: data.dias,
      amount,
      paymentStatus: "pending",
      criadoPorId: actor.role === "vendedor" ? actor.userId : "owner",
      criadoPorNome: actor.nome,
      criadoPorEmail: actor.email,
    };

    try {
      await salvarLinkPagamento(record);
      void registrarEventoOperacional({
        tipo: "payment_link.created",
        resumo: `Link de pagamento criado (${record.name}, ${record.days}d, R$ ${record.amount.toFixed(2)}) por ${actor.nome}`,
        referenciaId: record.code,
        actorId: actor.userId,
        actorNome: actor.nome,
        actorEmail: actor.email,
        actorRole: actor.role,
        status: "ok",
      }).catch(() => {});
      return {
        success: true as const,
        record: {
          code: record.code,
          createdAt: record.createdAt,
          name: record.name,
          days: record.days,
          amount: record.amount,
          uf: record.uf,
          ...(record.whatsapp ? { whatsapp: record.whatsapp } : {}),
          paymentStatus: record.paymentStatus,
        },
      };
    } catch (error) {
      console.error("[adminCriarLinkPagamento] falha ao salvar link", {
        error: error instanceof Error ? error.name : "erro desconhecido",
      });
      void registrarEventoOperacional({
        tipo: "payment_link.failed",
        resumo: `Erro ao criar link de pagamento por ${actor.nome}`,
        actorId: actor.userId,
        actorNome: actor.nome,
        actorEmail: actor.email,
        actorRole: actor.role,
        status: "erro",
        detalhes: error instanceof Error ? error.message : "Erro desconhecido",
      }).catch(() => {});
      return {
        success: false as const,
        message: error instanceof Error ? error.message : "Não foi possível criar o link.",
      };
    }
  });

export const adminListarLinksPagamento = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ session: z.string().min(1) }).parse(data))
  .handler(async ({ data }) => {
    const actor = await resolverAtorSessao(data.session);
    if (!actor) {
      return { success: false as const, message: "Sessão administrativa inválida ou expirada." };
    }

    try {
      const items = await listarLinksPagamento(200);
      const filtrados =
        actor.role === "vendedor"
          ? items.filter((item) => item.criadoPorId === actor.userId)
          : items;
      return {
        success: true as const,
        items: filtrados
          .slice(0, 80)
          .map(
            ({
              code,
              createdAt,
              name,
              days,
              amount,
              uf,
              paymentStatus,
              paidAt,
              criadoPorNome,
            }) => ({
              code,
              createdAt,
              name,
              days,
              amount,
              uf,
              paymentStatus,
              paidAt,
              criadoPorNome: criadoPorNome || (actor.role === "owner" ? "Admin" : actor.nome),
            }),
          ),
      };
    } catch (error) {
      console.error("[adminListarLinksPagamento] falha ao listar links", {
        error: error instanceof Error ? error.name : "erro desconhecido",
      });
      return { success: false as const, message: "Não foi possível carregar os links recentes." };
    }
  });

export const obterLinkPagamentoPublico = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    z.object({ code: z.string().regex(PIX_LINK_CODE_REGEX) }).parse(data),
  )
  .handler(async ({ data }) => {
    try {
      let record = await buscarLinkPagamento(data.code);
      if (!record) {
        return {
          success: false as const,
          message: "Link de pagamento não encontrado ou expirado.",
        };
      }

      if (record.paymentStatus !== "paid" && record.orderId) {
        const order = await buscarPagamentoPorOrder(record.orderId);
        if (order?.status === "paid") {
          record =
            (await marcarLinkPagamentoPago(
              record.code,
              order.transactionId,
              order.paidAt || new Date().toISOString(),
            )) || record;
        }
      }

      return { success: true as const, link: toPublicPixLink(record) };
    } catch (error) {
      console.error("[obterLinkPagamentoPublico] falha", {
        error: error instanceof Error ? error.name : "erro desconhecido",
      });
      return {
        success: false as const,
        message: "Não foi possível abrir este link de pagamento.",
      };
    }
  });

export const gerarPixDoLink = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z.object({ code: z.string().regex(PIX_LINK_CODE_REGEX) }).parse(data),
  )
  .handler(async ({ data }) => {
    const lockId = `pix-link-gen-${data.code}`;
    let lockToken: string | null = null;
    try {
      lockToken = await acquirePagamentoConfirmationLock(lockId);
      if (!lockToken) {
        const latest = await buscarLinkPagamento(data.code);
        if (latest && (latest.paymentStatus === "paid" || hasActivePixCharge(latest))) {
          return { success: true as const, link: toPublicPixLink(latest) };
        }
        return {
          success: false as const,
          message: "Gerando seu Pix, aguarde alguns segundos e tente novamente.",
        };
      }

      const record = await buscarLinkPagamento(data.code);
      if (!record) {
        return { success: false as const, message: "Link de pagamento não encontrado." };
      }

      if (record.paymentStatus === "paid" || hasActivePixCharge(record)) {
        return { success: true as const, link: toPublicPixLink(record) };
      }

      const orderId = `ord_${randomBytes(12).toString("hex")}`;
      const amount = Math.round(record.amount * 100) / 100;
      const amountCents = Math.round(amount * 100);
      const pix = await criarTransacaoPix({
        amount,
        customerName: record.name,
        customerEmail: `atendimento+${record.code.toLowerCase()}@meuatestado.co`,
        customerDocument: record.cpf,
        customerPhone: record.whatsapp || "5511999999999",
        description: `Meu Atestado - ${labelDias(record.days)}`,
        metadata: {
          order_id: orderId,
          pix_link_code: record.code,
          uf: record.uf,
          dias: record.days,
          source: "admin_x1",
        },
      });

      const pixGeneratedAt = pix.createdAt || new Date().toISOString();
      const pagamento: PagamentoRegistro = {
        orderId,
        transactionId: pix.id,
        externalId: pix.externalId,
        referenceCode: pix.referenceCode,
        status: "pending",
        amount,
        amountCents,
        feeAmount: pix.feeAmount || 0,
        netAmount: pix.netAmount || amount,
        emv: pix.emv,
        qrImage: pix.qrImage,
        createdAt: pixGeneratedAt,
        createdAtUtc: toUtmifyUtc(pixGeneratedAt),
        customer: {
          name: record.name.trim(),
          email: `atendimento+${record.code.toLowerCase()}@meuatestado.co`,
          phone: (record.whatsapp || "5511999999999").replace(/\D/g, ""),
          document: record.cpf.replace(/\D/g, ""),
        },
        tracking: { ...EMPTY_TRACKING },
        products: [
          {
            id: `atestado-${record.days}d`,
            name: "Atestado Médico",
            quantity: 1,
            priceInCents: amountCents,
          },
        ],
        diasAfastamento: record.days,
        pixLinkCode: record.code,
        analyticsConsent: false,
        ...(record.criadoPorId ? { criadoPorId: record.criadoPorId } : {}),
        ...(record.criadoPorNome ? { criadoPorNome: record.criadoPorNome } : {}),
        ...(record.criadoPorEmail ? { criadoPorEmail: record.criadoPorEmail } : {}),
      };

      await salvarPagamento(pagamento);

      const updated = (await atualizarLinkPagamento(record.code, {
        orderId,
        transactionId: pix.id,
        emv: pix.emv,
        qrImage: pix.qrImage ?? null,
        pixGeneratedAt,
      })) || {
        ...record,
        orderId,
        transactionId: pix.id,
        emv: pix.emv,
        qrImage: pix.qrImage ?? null,
        pixGeneratedAt,
      };

      return { success: true as const, link: toPublicPixLink(updated) };
    } catch (error) {
      console.error("[gerarPixDoLink] falha", error);
      return { success: false as const, message: clientSafeError(error) };
    } finally {
      if (lockToken) {
        try {
          await releasePagamentoConfirmationLock(lockId, lockToken);
        } catch (error) {
          console.error("[gerarPixDoLink] liberar lock falhou", error);
        }
      }
    }
  });

export const consultarStatusLinkPagamento = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z.object({ code: z.string().regex(PIX_LINK_CODE_REGEX) }).parse(data),
  )
  .handler(async ({ data }) => {
    try {
      let current = await buscarLinkPagamento(data.code);
      if (!current) {
        return { success: false as const, message: "Link de pagamento não encontrado." };
      }

      if (current.paymentStatus === "paid") {
        return { success: true as const, link: toPublicPixLink(current) };
      }

      if (current.orderId && current.transactionId) {
        const order = await buscarPagamentoPorOrder(current.orderId);
        if (order?.status === "paid") {
          current =
            (await marcarLinkPagamentoPago(
              current.code,
              order.transactionId,
              order.paidAt || new Date().toISOString(),
            )) || current;
          return { success: true as const, link: toPublicPixLink(current) };
        }

        const lockedOrderId = current.orderId;
        const lockToken = await acquirePagamentoConfirmationLock(lockedOrderId);
        if (lockToken) {
          try {
            const latestLink = await buscarLinkPagamento(current.code);
            if (!latestLink) {
              return { success: false as const, message: "Link de pagamento não encontrado." };
            }
            current = latestLink;
            if (current.paymentStatus === "paid") {
              return { success: true as const, link: toPublicPixLink(current) };
            }

            if (current.orderId && current.transactionId) {
              const remote = await buscarTransacao(current.transactionId);
              const expectedAmountCents = Math.round(current.amount * 100);
              if (isVerifiedPaidTransaction(current.transactionId, expectedAmountCents, remote)) {
                const paidAt = remote.paidAt || new Date().toISOString();
                const fee = remote.feeAmount ?? 0;
                const net = remote.netAmount ?? Math.max(0, current.amount - fee);
                await atualizarPagamento(current.orderId, {
                  status: "paid",
                  paidAt,
                  paidAtUtc: toUtmifyUtc(paidAt),
                  feeAmount: fee,
                  netAmount: net,
                });
                current =
                  (await marcarLinkPagamentoPago(current.code, current.transactionId, paidAt)) ||
                  current;
                await registrarNotificacaoPixAprovado({
                  orderId: current.orderId || current.code,
                  amount: current.amount,
                  vendedorId: current.criadoPorId,
                  vendedorNome: current.criadoPorNome,
                  clienteNome: current.name,
                });
                try {
                  const doc = current.cpf.replace(/\D/g, "");
                  if (doc.length === 11) await marcarPagoPorCpf(doc);
                } catch (error) {
                  console.error("[consultarStatusLinkPagamento] marcar admin falhou", error);
                }
              }
            }
          } finally {
            try {
              await releasePagamentoConfirmationLock(lockedOrderId, lockToken);
            } catch (error) {
              console.error("[consultarStatusLinkPagamento] liberar lock falhou", error);
            }
          }
        }
      }

      return { success: true as const, link: toPublicPixLink(current) };
    } catch (error) {
      console.error("[consultarStatusLinkPagamento] falha", error);
      return { success: false as const, message: clientSafeError(error) };
    }
  });
