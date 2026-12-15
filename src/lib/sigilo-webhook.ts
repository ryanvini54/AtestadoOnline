import { timingSafeEqual } from "node:crypto";

const MIN_SIGILO_WEBHOOK_TOKEN_BYTES = 16;

export type SigiloWebhookTransaction = {
  id: string;
  status: string;
  originalAmount: number;
  originalCurrency: string;
  currency: string;
  payedAt?: string | null;
};

export function sigiloWebhookTokenConfigured(token: string | undefined): token is string {
  return Boolean(token && Buffer.byteLength(token, "utf8") >= MIN_SIGILO_WEBHOOK_TOKEN_BYTES);
}

export function verifySigiloWebhookToken(
  receivedToken: unknown,
  expectedToken: string | undefined,
): boolean {
  if (typeof receivedToken !== "string" || !sigiloWebhookTokenConfigured(expectedToken)) {
    return false;
  }

  const received = Buffer.from(receivedToken, "utf8");
  const expected = Buffer.from(expectedToken, "utf8");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function isVerifiedSigiloPaidTransaction(
  expectedTransactionId: string,
  expectedAmountCents: number,
  transaction: SigiloWebhookTransaction,
): boolean {
  return (
    transaction.id === expectedTransactionId &&
    transaction.status.trim().toUpperCase() === "COMPLETED" &&
    transaction.originalCurrency.trim().toUpperCase() === "BRL" &&
    transaction.currency.trim().toUpperCase() === "BRL" &&
    Number.isFinite(transaction.originalAmount) &&
    Math.round(transaction.originalAmount * 100) === expectedAmountCents
  );
}
