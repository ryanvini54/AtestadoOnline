import { readEnv } from "./env.ts";

const API_BASE = "https://app.sigilopay.com.br/api/v1";

export type SigiloCheckoutInput = {
  code: string;
  name: string;
  cpf: string;
  whatsapp: string;
  days: number;
  amount: number;
  uf: string;
};

export function buildSigiloCheckoutPayload(input: SigiloCheckoutInput) {
  const phone = input.whatsapp.replace(/\D/g, "");
  const phoneWithCountryCode =
    phone.length >= 10 && phone.length <= 11 && !phone.startsWith("55") ? `55${phone}` : phone;

  return {
    product: {
      externalId: `meuatestado-${input.code}`,
      name: "Avaliação médica online",
      offer: {
        name: `Atendimento para ${input.days} ${input.days === 1 ? "dia" : "dias"}`,
        price: input.amount,
        offerType: "NATIONAL",
        currency: "BRL",
        lang: "pt-BR",
      },
    },
    settings: {
      paymentMethods: ["PIX"],
      acceptedDocs: ["CPF"],
      askForAddress: false,
    },
    customer: {
      name: input.name,
      document: input.cpf.replace(/\D/g, ""),
      ...(phoneWithCountryCode ? { phone: phoneWithCountryCode } : {}),
    },
    trackProps: {
      admin_payment_link_id: input.code,
      days: input.days,
      uf: input.uf,
    },
  };
}

export function validateSigiloCheckoutUrl(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("A SigiloPay não retornou o endereço do checkout.");
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("A SigiloPay retornou um endereço de checkout inválido.");
  }

  const hostname = url.hostname.toLowerCase();
  const isSigiloHost = hostname === "sigilopay.com.br" || hostname.endsWith(".sigilopay.com.br");
  if (url.protocol !== "https:" || !isSigiloHost) {
    throw new Error("A SigiloPay retornou um endereço de checkout não confiável.");
  }

  return url.toString();
}

function providerError(status: number): Error {
  if (status === 401) {
    return new Error("As credenciais da SigiloPay foram recusadas. Confira as chaves da API.");
  }
  if (status === 403) {
    return new Error(
      "A SigiloPay precisa habilitar a criação de checkout via API para esta conta.",
    );
  }
  if (status === 400) {
    return new Error(
      "A SigiloPay recusou os dados ou o valor. Confira o limite de preço do produto/oferta e tente novamente.",
    );
  }
  return new Error("Não foi possível criar o checkout na SigiloPay. Tente novamente.");
}

export async function criarCheckoutSigilo(input: SigiloCheckoutInput): Promise<string> {
  const publicKey = readEnv("SIGILOPAY_PUBLIC_KEY");
  const secretKey = readEnv("SIGILOPAY_SECRET_KEY");
  if (!publicKey || !secretKey) {
    throw new Error("Configure SIGILOPAY_PUBLIC_KEY e SIGILOPAY_SECRET_KEY no ambiente.");
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}/gateway/checkout`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-public-key": publicKey,
        "x-secret-key": secretKey,
      },
      body: JSON.stringify(buildSigiloCheckoutPayload(input)),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    console.error(
      "[sigilopay] falha de conexão",
      error instanceof Error ? error.name : "erro desconhecido",
    );
    throw new Error("Não foi possível conectar à SigiloPay. Tente novamente.");
  }

  if (!response.ok) {
    console.error("[sigilopay] checkout recusado", { status: response.status });
    throw providerError(response.status);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("A SigiloPay retornou uma resposta inválida.");
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("A SigiloPay retornou uma resposta inválida.");
  }

  const root = payload as { data?: unknown; success?: unknown; checkoutUrl?: unknown };
  if (root.success === false) {
    throw providerError(400);
  }
  const data =
    root.data && typeof root.data === "object" && !Array.isArray(root.data)
      ? (root.data as { checkoutUrl?: unknown })
      : root;

  return validateSigiloCheckoutUrl(data.checkoutUrl);
}
