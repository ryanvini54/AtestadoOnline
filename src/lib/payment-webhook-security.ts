import { createHmac, timingSafeEqual } from "node:crypto";

const MIN_WEBHOOK_SECRET_BYTES = 16;

export function webhookSecretConfigured(secret: string | undefined): secret is string {
  return Boolean(secret && Buffer.byteLength(secret, "utf8") >= MIN_WEBHOOK_SECRET_BYTES);
}

export async function readBoundedWebhookBody(
  request: Request,
  maxBytes: number,
  logScope: string,
): Promise<Uint8Array | null> {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();

  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch (error) {
        console.error(
          `${logScope} cancelar corpo excedente falhou`,
          error instanceof Error ? error.name : "erro desconhecido",
        );
      }
      return null;
    }
    chunks.push(value);
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export function verifyPaymentWebhookSignature(
  rawBody: string | Uint8Array,
  signatureHeader: string | null,
  secret: string | undefined,
): boolean {
  if (!webhookSecretConfigured(secret) || !signatureHeader) return false;

  const signature = signatureHeader.trim().replace(/^sha256=/i, "");
  if (!/^[\da-f]{64}$/i.test(signature)) return false;

  const received = Buffer.from(signature, "hex");
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function isVerifiedPaidTransaction(
  expectedTransactionId: string,
  expectedAmountCents: number,
  remote: { id: string; status: string; amount: number },
): boolean {
  const paidStatus = ["APPROVED", "PAID", "COMPLETED"].includes(remote.status.trim().toUpperCase());
  return (
    remote.id === expectedTransactionId &&
    paidStatus &&
    Number.isFinite(remote.amount) &&
    Math.round(remote.amount * 100) === expectedAmountCents
  );
}
