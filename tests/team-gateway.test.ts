import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { loginAdmin } from "../src/lib/admin-auth.ts";
import { validarSessaoAdmin } from "../src/lib/admin-store.ts";
import {
  atualizarAdminUser,
  criarAdminUser,
  resetAdminUsersForTests,
  resolverAtorSessao,
} from "../src/lib/admin-users-store.ts";

describe("Admin Team / Sub-admin Gateway", () => {
  const prevEnv = {
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
    ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET,
    NODE_ENV: process.env.NODE_ENV,
  };

  after(() => {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetAdminUsersForTests([]);
  });

  it("cria vendedor com scrypt, bloqueia e-mail duplicado e nunca expõe passwordHash", async () => {
    resetAdminUsersForTests([]);
    const created = await criarAdminUser({
      nome: "Maria Vendedora",
      email: "Maria@Exemplo.com",
      senha: "SenhaSegura123",
      comissaoPct: 20,
    });
    assert.equal(created.success, true);
    if (!created.success) throw new Error("Falhou criação");
    assert.equal(created.user.email, "maria@exemplo.com");
    assert.equal(created.user.comissaoPct, 20);
    assert.equal("passwordHash" in created.user, false);

    const dup = await criarAdminUser({
      nome: "Outra",
      email: "maria@exemplo.com",
      senha: "OutraSenha123",
    });
    assert.equal(dup.success, false);
  });

  it("separa sessão de owner vs vendedor e revoga sessão ao pausar ou trocar senha", async () => {
    process.env.ADMIN_PASSWORD = "OwnerMasterPassword2026!";
    process.env.ADMIN_SESSION_SECRET = "gateway_test_session_secret_at_least_32_bytes_long";
    process.env.NODE_ENV = "development";

    resetAdminUsersForTests([]);
    const created = await criarAdminUser({
      nome: "João Seller",
      email: "joao@teste.com",
      senha: "JoaoPass2026",
      comissaoPct: 15,
    });
    assert.equal(created.success, true);
    if (!created.success) throw new Error("Falhou criação");

    // Owner login (email vazio)
    const ownerLogin = await loginAdmin("OwnerMasterPassword2026!", "127.0.0.10");
    assert.equal(ownerLogin.success, true);
    if (!ownerLogin.success) throw new Error("Falhou owner login");
    assert.equal(ownerLogin.role, "owner");
    assert.equal(validarSessaoAdmin(ownerLogin.session), true);

    // Seller login (email + senha)
    const sellerLogin = await loginAdmin("JoaoPass2026", "127.0.0.11", "joao@teste.com");
    assert.equal(sellerLogin.success, true);
    if (!sellerLogin.success) throw new Error("Falhou seller login");
    assert.equal(sellerLogin.role, "vendedor");
    // Vendedor NUNCA pode passar na validação de owner
    assert.equal(validarSessaoAdmin(sellerLogin.session), false);

    const actor = await resolverAtorSessao(sellerLogin.session);
    assert.ok(actor);
    assert.equal(actor.role, "vendedor");
    assert.equal(actor.userId, created.user.id);
    assert.equal(actor.comissaoPct, 15);

    // Senha errada falha
    const wrong = await loginAdmin("Errada123", "127.0.0.12", "joao@teste.com");
    assert.equal(wrong.success, false);

    // Pausar vendedor revoga sessão imediatamente
    await atualizarAdminUser(created.user.id, { ativo: false });
    const afterPause = await resolverAtorSessao(sellerLogin.session);
    assert.equal(afterPause, null);

    // Reativar e trocar senha revoga token antigo
    await atualizarAdminUser(created.user.id, { ativo: true });
    const login2 = await loginAdmin("JoaoPass2026", "127.0.0.13", "joao@teste.com");
    assert.equal(login2.success, true);
    if (!login2.success) throw new Error("Falhou relogin");

    await atualizarAdminUser(created.user.id, { novaSenha: "NovaSenha2026" });
    assert.equal(await resolverAtorSessao(login2.session), null);

    const login3 = await loginAdmin("NovaSenha2026", "127.0.0.14", "joao@teste.com");
    assert.equal(login3.success, true);
  });
});
