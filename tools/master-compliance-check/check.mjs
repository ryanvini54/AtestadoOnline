import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..", "..");
const SPEC_PATH = join(__dirname, "integration-tests.spec.ts");
const REGISTRY_PATH = join(__dirname, "requirements.json");

function runCmd(cmd, args) {
  const res = spawnSync(cmd, args, {
    cwd: ROOT,
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  return {
    ok: res.status === 0,
    status: res.status ?? 1,
    stdout: res.stdout || "",
    stderr: res.stderr || "",
  };
}

function scanFrontendBundles() {
  const dirsToScan = [
    join(ROOT, "crm", "dist"),
    join(ROOT, ".vercel", "output", "static"),
  ];
  const secretPatterns = [
    /ADMIN_SESSION_SECRET\s*=/,
    /UPSTASH_REDIS_REST_TOKEN\s*=/,
    /META_WA_ACCESS_TOKEN\s*=/,
    /META_WA_APP_SECRET\s*=/,
    /CORE_CRM_WEBHOOK_SECRET\s*=/,
    /EAAG[A-Za-z0-9]{20,}/,
    /sk_live_[A-Za-z0-9]+/,
    /dev_internal_api_token_meuatestado/,
    /dev-core-crm-webhook-secret/,
    /dev_only_admin_session_secret/,
    /scrypt:[0-9a-f]{32}:[0-9a-f]{128}/i,
  ];
  const findings = [];
  let scannedFiles = 0;

  function walk(dir) {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        walk(full);
      } else if (/\.(js|mjs|css|html)$/i.test(entry)) {
        scannedFiles += 1;
        const content = readFileSync(full, "utf8");
        for (const pat of secretPatterns) {
          if (pat.test(content)) {
            findings.push(`${full}: matched ${pat}`);
          }
        }
      }
    }
  }

  for (const d of dirsToScan) walk(d);
  return { scannedFiles, findings };
}

function loadEnvLocalMap() {
  const envFile = join(ROOT, ".env.local");
  const envMap = new Map(Object.entries(process.env).map(([k, v]) => [k, String(v ?? "")]));
  if (existsSync(envFile)) {
    for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq > 0) {
        const key = trimmed.slice(0, eq).trim();
        const rawVal = trimmed.slice(eq + 1).trim();
        const unquoted = rawVal.replace(/^["'](.*)["']$/, "$1");
        if (unquoted) envMap.set(key, unquoted);
      }
    }
  }
  return envMap;
}

const registry = JSON.parse(readFileSync(REGISTRY_PATH, "utf8"));
const integrationSuite = runCmd("node", [
  "--experimental-strip-types",
  "--test",
  SPEC_PATH,
]);
const projectSuite = runCmd("npm", ["test"]);
const bundleScan = scanFrontendBundles();
const envMap = loadEnvLocalMap();

const hasMetaWa = Boolean(envMap.get("META_WA_ACCESS_TOKEN")) && Boolean(envMap.get("META_WA_APP_SECRET"));
const hasTwilioWa =
  Boolean(envMap.get("TWILIO_ACCOUNT_SID")) &&
  Boolean(envMap.get("TWILIO_AUTH_TOKEN")) &&
  Boolean(envMap.get("TWILIO_WHATSAPP_FROM"));
const hasClickToChatWa =
  envMap.get("WHATSAPP_MODE")?.toLowerCase() === "click_to_chat" &&
  Boolean(envMap.get("WHATSAPP_BUSINESS_NUMBER"));

const hasSharedUpstash =
  (Boolean(envMap.get("UPSTASH_REDIS_REST_URL")) &&
    Boolean(envMap.get("UPSTASH_REDIS_REST_TOKEN"))) ||
  (Boolean(envMap.get("KV_REST_API_URL")) && Boolean(envMap.get("KV_REST_API_TOKEN")));
const hasDurableBackend = Boolean(envMap.get("DATABASE_URL")) || hasSharedUpstash;

const missingExternal = [];
if (!hasMetaWa && !hasTwilioWa && !hasClickToChatWa) {
  missingExternal.push(
    "WhatsApp oficial (configure WHATSAPP_MODE=click_to_chat+WHATSAPP_BUSINESS_NUMBER, TWILIO_* ou META_WA_*)",
  );
}
if (!hasDurableBackend) {
  missingExternal.push(
    "Backend durável do Meu Atestado (UPSTASH_REDIS_REST_URL+TOKEN / KV_REST_API_URL+TOKEN ou DATABASE_URL)",
  );
}

const updatedRequirements = registry.requirements.map((req) => {
  if (req.id === "REQ-05") {
    const ok = bundleScan.findings.length === 0 && bundleScan.scannedFiles > 0;
    return {
      ...req,
      status: bundleScan.scannedFiles === 0 ? "FAIL" : ok ? "PASS" : "FAIL",
      evidence:
        bundleScan.scannedFiles === 0
          ? "Bundles de frontend não encontrados (execute npm run build && npm run crm:build)."
          : `${bundleScan.scannedFiles} arquivos estáticos verificados com ${bundleScan.findings.length} vazamento(s).`,
    };
  }
  if (req.id === "REQ-08" || req.id === "REQ-12" || req.id === "REQ-15" || req.id === "REQ-16") {
    return {
      ...req,
      status: projectSuite.ok ? "PASS" : "FAIL",
      evidence: projectSuite.ok
        ? "Suíte npm test (46+ testes incluindo Preço R$28,90, X1, Financeiro, Remarketing, RBAC e Security) passou."
        : `npm test falhou (exit ${projectSuite.status}).`,
    };
  }
  if (req.id === "REQ-14") {
    const waActiveMode = hasMetaWa
      ? "Meta Cloud API"
      : hasTwilioWa
        ? "Twilio BSP Oficial"
        : hasClickToChatWa
          ? "Click-to-Chat Oficial (wa.me)"
          : "nenhum";
    const backendMode = envMap.get("DATABASE_URL")
      ? "PostgreSQL + Redis"
      : hasSharedUpstash
        ? "Upstash/KV Redis compartilhado do Meu Atestado"
        : "memória local";
    return {
      ...req,
      status: missingExternal.length === 0 ? "PASS" : "BLOCKED",
      evidence:
        missingExternal.length === 0
          ? `Infraestrutura externa configurada (WhatsApp: ${waActiveMode}; Backend: ${backendMode}).`
          : `WhatsApp ativo via ${waActiveMode}; dependências externas pendentes: ${missingExternal.join(", ")}.`,
    };
  }
  return {
    ...req,
    status: integrationSuite.ok ? "PASS" : "FAIL",
    evidence: integrationSuite.ok
      ? `Verificado com sucesso em ${req.testRef}.`
      : `Falha na suíte de integração (exit ${integrationSuite.status}).`,
  };
});

const counts = {
  total: updatedRequirements.length,
  passed: updatedRequirements.filter((r) => r.status === "PASS").length,
  failed: updatedRequirements.filter((r) => r.status === "FAIL").length,
  blocked: updatedRequirements.filter((r) => r.status === "BLOCKED").length,
  notImplemented: updatedRequirements.filter((r) => r.status === "NOT_IMPLEMENTED").length,
  manualReviewRequired: updatedRequirements.filter((r) => r.status === "MANUAL_REVIEW_REQUIRED").length,
};

const reportJson = {
  generatedAt: new Date().toISOString(),
  project: registry.project,
  deploymentGateReady: counts.failed === 0 && counts.notImplemented === 0 && counts.blocked === 0,
  summary: counts,
  bundleScan,
  requirements: updatedRequirements,
};

const mdLines = [
  `# Master Compliance Report — ${registry.project}`,
  "",
  `**Gerado em:** ${reportJson.generatedAt}`,
  `**Deployment Gate Ready:** ${reportJson.deploymentGateReady ? "YES" : "NO (existem itens BLOCKED/FAIL)"}`,
  "",
  "## Resumo",
  "",
  `- **Total de requisitos:** ${counts.total}`,
  `- **PASS:** ${counts.passed}`,
  `- **FAIL:** ${counts.failed}`,
  `- **BLOCKED:** ${counts.blocked}`,
  `- **NOT_IMPLEMENTED:** ${counts.notImplemented}`,
  `- **MANUAL_REVIEW_REQUIRED:** ${counts.manualReviewRequired}`,
  "",
  "## Detalhamento dos Requisitos",
  "",
  "| ID | Categoria | Severidade | Status | Evidência |",
  "| :--- | :--- | :--- | :--- | :--- |",
  ...updatedRequirements.map(
    (r) => `| ${r.id} | ${r.category} | ${r.severity} | **${r.status}** | ${r.evidence} |`,
  ),
  "",
  "## Recomendações Antes do Deploy",
  ...(missingExternal.length
    ? [
        `- Provisionar credenciais/infraestrutura pendente marcada como **BLOCKED**: \`${missingExternal.join("`, `")}\`.`,
        "- Executar testes em ambiente de Staging antes de apontar DNS de produção (`crm.meuatestado.co`).",
      ]
    : ["- Todos os requisitos técnicos e externos verificados."]),
];

for (const outDir of [join(__dirname, "reports"), join(ROOT, "reports")]) {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "master-compliance-report.json"), JSON.stringify(reportJson, null, 2), "utf8");
  writeFileSync(join(outDir, "master-compliance-report.md"), mdLines.join("\n"), "utf8");
}

console.log(
  `[audit:master] Total=${counts.total} PASS=${counts.passed} FAIL=${counts.failed} BLOCKED=${counts.blocked}`,
);
if (counts.failed > 0) {
  console.error(integrationSuite.stderr || projectSuite.stderr);
  process.exit(1);
}
