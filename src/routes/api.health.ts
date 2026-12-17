import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import { readEnv } from "@/lib/env";
import { getFeatureFlags } from "@/lib/feature-flags";
import { hasDurableRedis } from "@/lib/redis";

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async () => {
        const body = {
          ok: true,
          service: "meuatestado-core",
          storage: {
            redisConfigured: hasDurableRedis(),
            postgresConfigured: Boolean(readEnv("DATABASE_URL")),
          },
          flags: getFeatureFlags(),
          timestamp: new Date().toISOString(),
        };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          },
        });
      },
    },
  },
});
