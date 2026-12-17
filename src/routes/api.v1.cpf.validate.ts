import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import { handleCpfValidationRequest } from "@/lib/cpf-validation";

export const Route = createFileRoute("/api/v1/cpf/validate")({
  server: {
    handlers: {
      POST: async ({ request }) => handleCpfValidationRequest(request),
    },
  },
});
