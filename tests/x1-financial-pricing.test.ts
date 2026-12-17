import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { getCrmAnalytics } from "../crm/server/analytics.ts";
import { createInitialCrmStore, resetCrmStoreForTests } from "../crm/server/store.ts";
import {
  handleMetaWebhookPayload,
  markConversationRead,
  transferConversation,
  updateConversationLabels,
} from "../crm/server/whatsapp.ts";
import {
  generateFinancialCsv,
  getConsolidatedFinancialData,
  resetFinancialAuditForTests,
} from "../src/lib/financial-store.ts";
import { calcularTotalPedido, formatarPreco, precoPorDias } from "../src/lib/precos-atestado.ts";
import {
  cancelX1Sale,
  confirmX1SaleWithVerifiedEvidence,
  reconcileVerifiedPaymentToX1Sale,
  refundX1Sale,
  registerX1Sale,
  resetX1SalesStoreForTests,
} from "../src/lib/x1-sales-store.ts";

describe("X1 Sales, Centralized Financials, R$28.90 Pricing & 9-Stage CRM", () => {
  afterEach(() => {
    resetX1SalesStoreForTests();
    resetFinancialAuditForTests();
    resetCrmStoreForTests(null);
  });

  it("applies updated R$28.90 one-day price consistently using existing linear formula", () => {
    assert.equal(precoPorDias(1), 28.9);
    assert.equal(precoPorDias(2), 38.9);
    assert.equal(precoPorDias(3), 48.9);
    assert.equal(precoPorDias(4), 57.9);
    assert.equal(calcularTotalPedido(1, { orderBumpQr: false, orderBumpPacote3: false }), 28.9);
    assert.ok(formatarPreco(precoPorDias(1)).includes("28,90"));
  });

  it("never treats manual X1 registration as confirmed revenue and prevents duplicate transactions", async () => {
    resetX1SalesStoreForTests();

    const reg = await registerX1Sale(
      {
        customerName: "Juliana X1",
        customerPhone: "11999991111",
        assignedRepId: "usr_rep_1",
        assignedRepName: "Camila Vendas",
        planDays: 1,
        paymentMethod: "pix",
        paymentTransactionId: "txn_x1_unique_1",
        acquisitionSource: "whatsapp_x1",
      },
      "admin",
    );
    assert.equal(reg.success, true);
    if (!reg.success) return;

    assert.equal(reg.sale.originalPriceCents, 2890);
    assert.equal(reg.sale.paymentStatus, "pending");
    assert.equal(reg.sale.paymentProofVerified, false);

    // Duplicate paymentTransactionId must be rejected
    const dup = await registerX1Sale(
      {
        customerName: "Outro Cliente",
        assignedRepId: "usr_rep_1",
        assignedRepName: "Camila Vendas",
        planDays: 1,
        paymentMethod: "pix",
        paymentTransactionId: "txn_x1_unique_1",
      },
      "admin",
    );
    assert.equal(dup.success, false);

    // Pending X1 sale must NOT enter confirmed revenue
    const finBefore = await getConsolidatedFinancialData({ channel: "x1" });
    assert.equal(finBefore.summary.confirmedPayments, 0);
    assert.equal(finBefore.summary.pendingPayments, 1);
    assert.equal(finBefore.summary.grossRevenueCents, 0);

    // Webhook automatic reconciliation confirms the existing X1 sale without creating duplicate
    const rec = await reconcileVerifiedPaymentToX1Sale({
      orderId: "ord_auto_1",
      transactionId: "txn_x1_unique_1",
      amountCents: 2890,
      feeCents: 190,
      customerPhone: "+5511999991111",
    });
    assert.equal(rec.matched, true);
    assert.equal(rec.saleId, reg.sale.id);

    const finAfter = await getConsolidatedFinancialData({ channel: "x1" });
    assert.equal(finAfter.summary.confirmedPayments, 1);
    assert.equal(finAfter.summary.grossRevenueCents, 2890);
    assert.equal(finAfter.summary.deductionsCents, 190);
    assert.equal(finAfter.summary.netRevenueCents, 2700);
    assert.equal(finAfter.summary.avgOrderValueCents, 2890);

    // Refund reduces net revenue properly and CSV exports cleanly
    const refunded = await refundX1Sale(reg.sale.id, "Estorno teste", 2890, "admin");
    assert.equal(refunded.success, true);

    const finRefunded = await getConsolidatedFinancialData({ channel: "x1" });
    assert.equal(finRefunded.summary.refundedTransactions, 1);
    assert.equal(finRefunded.summary.netRevenueCents, 0);

    const csv = generateFinancialCsv(finRefunded.transactions);
    assert.ok(csv.includes("Juliana X1"));
    assert.ok(csv.includes("txn_x1_unique_1"));

    // Confirming with invalid transaction proof fails
    const badReg = await registerX1Sale(
      {
        customerName: "Pedro Pendente",
        assignedRepId: "usr_rep_1",
        assignedRepName: "Camila",
        planDays: 2,
        paymentMethod: "pix_link",
      },
      "admin",
    );
    assert.equal(badReg.success, true);
    if (badReg.success) {
      const badConfirm = await confirmX1SaleWithVerifiedEvidence(badReg.sale.id, {
        verifiedTransactionId: "12",
      });
      assert.equal(badConfirm.success, false);
      const cancel = await cancelX1Sale(badReg.sale.id, "Não concluiu");
      assert.equal(cancel.success, true);
    }
  });

  it("supports WhatsApp transfer, labels, unread count, 9 pipeline stages, and all 6 CRM date filters", async () => {
    const store = createInitialCrmStore();
    assert.equal(store.pipelineStages.length, 9);
    resetCrmStoreForTests(store);

    const waIn = await handleMetaWebhookPayload({
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              value: {
                contacts: [{ wa_id: "5511977771234", profile: { name: "Lucas X1" } }],
                messages: [
                  {
                    id: "wamid.test_3col_1",
                    from: "5511977771234",
                    type: "text",
                    text: { body: "Quero saber sobre o plano de 1 dia" },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const convId = waIn.newInboundEvents[0]!.conversationId;

    const lblRes = await updateConversationLabels({
      conversationId: convId,
      labels: ["x1_quente", "plano_1d"],
      actorUserId: "usr_dev_super_admin",
    });
    assert.equal(lblRes.success, true);
    if (lblRes.success) {
      assert.deepEqual(lblRes.conversation.labels, ["x1_quente", "plano_1d"]);
    }

    const trRes = await transferConversation({
      conversationId: convId,
      toUserId: "usr_dev_super_admin",
      actorUserId: "usr_dev_super_admin",
    });
    assert.equal(trRes.success, true);
    if (trRes.success) {
      assert.equal(trRes.conversation.aiPaused, true);
      assert.equal(trRes.conversation.status, "waiting_human");
    }

    const readOk = await markConversationRead(convId);
    assert.equal(readOk, true);

    for (const preset of ["today", "yesterday", "last_7d", "last_30d", "current_month", "custom"] as const) {
      const a = await getCrmAnalytics({
        range: preset,
        from: preset === "custom" ? new Date(Date.now() - 86_400_000).toISOString() : undefined,
        to: preset === "custom" ? new Date().toISOString() : undefined,
      });
      assert.equal(a.range, preset);
    }
  });

  it("ensures SQL migration 0002 has reversible up/down tables", async () => {
    const up = await readFile(
      join(process.cwd(), "migrations", "0002_x1_sales_and_financial.up.sql"),
      "utf8",
    );
    const down = await readFile(
      join(process.cwd(), "migrations", "0002_x1_sales_and_financial.down.sql"),
      "utf8",
    );
    for (const tbl of ["ma_x1_sales", "ma_financial_refunds", "ma_financial_audit_logs"]) {
      assert.ok(up.includes(tbl));
      assert.ok(down.includes(tbl));
    }
  });
});
