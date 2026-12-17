import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
  alternarFavoritoSalesTemplate,
  atualizarSalesTemplate,
  listarSalesTemplates,
  registrarUsoSalesTemplate,
  renderizarTemplate,
  SALES_TEMPLATE_CATEGORIES,
  validarComplianceTemplate,
} from "../src/lib/sales-templates-store.ts";
import {
  revogarDocumento,
  salvarValidacao,
  verificarDocumentoPublico,
} from "../src/lib/validacao-store.ts";
import { createLocalVerificationLimiter } from "../src/lib/verification-rate-limit.ts";

test("verification portal files do not contain false ICP-Brasil claims", async () => {
  const files = [
    join(process.cwd(), "src", "routes", "validar.$token.tsx"),
    join(process.cwd(), "src", "routes", "validar.index.tsx"),
    join(process.cwd(), "src", "components", "VerificationResultView.tsx"),
  ];
  for (const f of files) {
    const src = await readFile(f, "utf8");
    assert.equal(src.includes("amparado pela Medida Provisória"), false);
    assert.equal(src.includes("Assinado digitalmente com certificado ICP-Brasil"), false);
  }
});

test("verification supports valid token & code lookup, minimizes PII/clinical data, and separates assertions", async () => {
  const doc = await salvarValidacao({
    paciente: "Ana Paula Souza",
    cpf: "12345678900",
    cidade: "São Paulo - SP",
    hospital: "Hospital São Camilo",
    cid: "J00",
    doenca: "resfriado",
    dataAtendimento: "17/12/2026",
    periodoAfastamento: "1 dia(s)",
    medico: "Dra. Helena Cristina Amorim Prado",
    crm: "197965 - SP",
    dataEmissao: "17/12/2026 às 10:00",
  });

  assert.ok(doc.token.length >= 24);
  assert.ok(doc.documentCode?.startsWith("MA-"));
  assert.ok(doc.integrityHash && doc.integrityHash.length === 64);

  const byToken = await verificarDocumentoPublico({
    token: doc.token,
    ip: "203.0.113.10",
    lookupType: "qr",
  });
  assert.equal(byToken.state, "valid");
  assert.equal(byToken.assertions.documentExists, true);
  assert.equal(byToken.assertions.issuerVerified, true);
  assert.equal(byToken.assertions.integrityValid, true);
  assert.equal(byToken.assertions.digitalSignatureStatus, "platform_integrity_only");
  assert.equal(byToken.assertions.documentActive, true);
  assert.equal(byToken.document?.cpfMascarado, "***.456.789-**");
  assert.equal("cid" in (byToken.document ?? {}), false);
  assert.equal("doenca" in (byToken.document ?? {}), false);

  const byCode = await verificarDocumentoPublico({
    code: doc.documentCode,
    ip: "203.0.113.11",
    lookupType: "code",
  });
  assert.equal(byCode.state, "valid");
  assert.equal(byCode.document?.documentCode, doc.documentCode);
});

test("verification handles revoked, expired, tampered, invalid, not_found, and rate-limited states", async () => {
  const revDoc = await salvarValidacao({
    paciente: "Carlos Lima",
    cpf: "98765432100",
    cidade: "Curitiba - PR",
    cid: "R51",
    doenca: "dor de cabeça",
    dataAtendimento: "17/12/2026",
    periodoAfastamento: "2 dia(s)",
    medico: "Dra. Helena Cristina Amorim Prado",
    crm: "197965 - PR",
    dataEmissao: "17/12/2026 às 09:00",
  });

  const revRes = await revogarDocumento(revDoc.token, "Solicitação cancelada pelo paciente");
  assert.equal(revRes.success, true);

  const checkRevoked = await verificarDocumentoPublico({
    token: revDoc.token,
    ip: "203.0.113.12",
  });
  assert.equal(checkRevoked.state, "revoked");
  assert.equal(checkRevoked.assertions.documentActive, false);

  const expDoc = await salvarValidacao({
    paciente: "Julia Mendes",
    cpf: "11122233344",
    cidade: "Belo Horizonte - MG",
    cid: "J00",
    doenca: "resfriado",
    dataAtendimento: "01/01/2025",
    periodoAfastamento: "1 dia(s)",
    medico: "Dra. Helena Cristina Amorim Prado",
    crm: "197965 - MG",
    dataEmissao: "01/01/2025 às 08:00",
    expiresAt: "2025-01-02T00:00:00.000Z",
  });
  const checkExpired = await verificarDocumentoPublico({
    token: expDoc.token,
    ip: "203.0.113.13",
  });
  assert.equal(checkExpired.state, "expired");
  assert.equal(checkExpired.assertions.documentActive, false);

  const tamperedDoc = await salvarValidacao({
    paciente: "Marcos Oliveira",
    cpf: "55566677788",
    cidade: "Recife - PE",
    cid: "M54.5",
    doenca: "lombalgia",
    dataAtendimento: "17/12/2026",
    periodoAfastamento: "1 dia(s)",
    medico: "Dra. Helena Cristina Amorim Prado",
    crm: "197965 - PE",
    dataEmissao: "17/12/2026 às 11:00",
  });
  // Simula adulteração direta do registro em memória
  const mem = (
    globalThis as unknown as {
      __meuatestadoValidacoesV2?: { byTokenHash: Record<string, { periodoAfastamento: string }> };
    }
  ).__meuatestadoValidacoesV2;
  if (mem && tamperedDoc.tokenHash && mem.byTokenHash[tamperedDoc.tokenHash]) {
    mem.byTokenHash[tamperedDoc.tokenHash]!.periodoAfastamento = "15 dia(s)";
  }
  const checkTampered = await verificarDocumentoPublico({
    token: tamperedDoc.token,
    ip: "203.0.113.14",
  });
  assert.equal(checkTampered.state, "invalid");
  assert.equal(checkTampered.assertions.integrityValid, false);
  assert.equal(checkTampered.assertions.documentActive, false);

  const notFound = await verificarDocumentoPublico({
    token: "nonexistent_secure_token_123456",
    ip: "203.0.113.15",
  });
  assert.equal(notFound.state, "not_found");

  const badFormat = await verificarDocumentoPublico({
    token: "x",
    ip: "203.0.113.16",
  });
  assert.equal(badFormat.state, "invalid");

  const limiter = createLocalVerificationLimiter(() => 1_700_000_000_000);
  for (let i = 0; i < 20; i++) {
    assert.equal(limiter.consume("198.51.100.77").allowed, true);
  }
  assert.equal(limiter.consume("198.51.100.77").allowed, false);
});

test("Sales Communication Center enforces compliance, 12 categories, variable rendering, versioning, favorites, and usage history", async () => {
  assert.equal(SALES_TEMPLATE_CATEGORIES.length, 12);

  const badCompliance = validarComplianceTemplate("Garantimos a aprovação médica e emissão garantida!");
  assert.equal(badCompliance.ok, false);

  const goodCompliance = validarComplianceTemplate(
    "Organizamos sua solicitação para avaliação médica individual sem garantia de emissão.",
  );
  assert.equal(goodCompliance.ok, true);

  const rendered = renderizarTemplate("Olá {{primeiro_nome}}, valor {{valor}}.", {
    primeiro_nome: "Lucas",
    valor: "R$ 19,90",
  });
  assert.equal(rendered, "Olá Lucas, valor R$ 19,90.");

  const { templates } = await listarSalesTemplates();
  const categoriesCovered = new Set(templates.map((t) => t.categoria));
  assert.equal(categoriesCovered.size, 12);

  const first = templates[0]!;
  const updated = await atualizarSalesTemplate(
    first.id,
    { conteudo: `${first.conteudo} (revisado)` },
    "qa-tester",
  );
  assert.equal(updated.success, true);
  if (updated.success) {
    assert.ok(updated.template.versaoAtual >= 2);
  }

  const fav = await alternarFavoritoSalesTemplate(first.id, !first.favorito);
  assert.equal(fav.success, true);

  const usage = await registrarUsoSalesTemplate(first.id, "clipboard", "qa-tester");
  assert.equal(usage.success, true);

  const after = await listarSalesTemplates();
  assert.ok(after.historicoUso.some((h) => h.templateId === first.id));
});
