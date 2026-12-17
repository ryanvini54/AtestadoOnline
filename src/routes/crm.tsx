import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState } from "react";

const LazyCrmApp = lazy(() => import("../../crm/src/CrmRouteView"));

export const Route = createFileRoute("/crm")({
  head: () => ({
    meta: [
      { title: "CRM — Meu Atestado" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: CrmStandalonePage,
});

function CrmLoadingShell() {
  return (
    <div
      style={{
        minHeight: "100vh",
        background: "#050814",
        color: "#e2e8f0",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: "Inter, system-ui, sans-serif",
        fontSize: 14,
      }}
    >
      Carregando Meu Atestado CRM…
    </div>
  );
}

function CrmStandalonePage() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return <CrmLoadingShell />;
  }

  return (
    <Suspense fallback={<CrmLoadingShell />}>
      <LazyCrmApp />
    </Suspense>
  );
}
