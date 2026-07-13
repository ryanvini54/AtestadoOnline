import { createFileRoute, redirect } from "@tanstack/react-router";

/** Domínio raiz não serve landing — redireciona para o Google. */
export const Route = createFileRoute("/")({
  beforeLoad: () => {
    throw redirect({ href: "https://www.google.com/" });
  },
  component: () => null,
});
