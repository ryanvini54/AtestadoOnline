import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig, loadEnv, type ConfigEnv, type PluginOption } from "vite";

export default defineConfig((env: ConfigEnv) => {
  const envFromFiles = loadEnv(env.mode, process.cwd(), "");
  for (const [key, value] of Object.entries(envFromFiles)) {
    if (!process.env[key]?.trim()) process.env[key] = value;
  }

  const plugins: PluginOption[] = [
    tailwindcss(),
    tanstackStart({
      importProtection: {
        behavior: "error",
        client: {
          files: ["**/server/**"],
          specifiers: ["server-only"],
        },
      },
      server: { entry: "server" },
    }),
  ];

  if (env.command === "build") {
    plugins.push(nitro({ preset: "vercel" }));
  }
  plugins.push(react());

  return {
    plugins,
    css: { transformer: "lightningcss" as const },
    resolve: {
      alias: { "@": `${process.cwd()}/src` },
      tsconfigPaths: true,
      dedupe: [
        "react",
        "react-dom",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "@tanstack/react-query",
        "@tanstack/query-core",
      ],
    },
    optimizeDeps: {
      include: [
        "react",
        "react-dom",
        "react-dom/client",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
      ],
      ignoreOutdatedRequests: true,
    },
    server: {
      host: "::",
      port: 8081,
      strictPort: true,
    },
  };
});
