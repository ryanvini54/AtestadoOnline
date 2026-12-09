import { createFileRoute, redirect } from "@tanstack/react-router";

/** Envia a página inicial para a página pública da oferta. */
export const Route = createFileRoute("/")({
  beforeLoad: () => {
    throw redirect({ to: "/solicitar-atestado/$step", params: { step: "1" } });
  },
  component: () => null,
});
