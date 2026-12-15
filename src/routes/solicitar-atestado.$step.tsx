import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/solicitar-atestado/$step")({
  validateSearch: (search: Record<string, unknown>): { i?: string } => {
    const raw = search.i;
    return typeof raw === "string" && raw.trim() ? { i: raw.trim() } : {};
  },
  beforeLoad: ({ search, params }) => {
    throw redirect({
      to: "/solicitar-atestado",
      search: {
        ...(search.i ? { i: search.i } : {}),
        stage: Number(params.step),
      },
    });
  },
});
