import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/solicitar-atestado/")({
  beforeLoad: () => {
    throw redirect({ to: "/solicitar-atestado/$step", params: { step: "1" } });
  },
});
