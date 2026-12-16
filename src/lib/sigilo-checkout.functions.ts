import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const DISABLED_MESSAGE = "Integração SigiloPay desativada.";

export const adminCriarLinkSigilo = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.unknown().parse(data))
  .handler(async () => ({
    success: false as const,
    message: DISABLED_MESSAGE,
  }));

export const adminListarLinksSigilo = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.unknown().parse(data))
  .handler(async () => ({
    success: false as const,
    message: DISABLED_MESSAGE,
  }));

export const resolverLinkSigilo = createServerFn({ method: "GET" })
  .validator((data: unknown) => z.unknown().parse(data))
  .handler(async () => ({
    success: false as const,
    message: DISABLED_MESSAGE,
  }));
