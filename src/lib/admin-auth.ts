import { adminAuthConfigured, criarSessaoAdmin, verificarSenhaAdmin } from "./admin-store.ts";
import { clearAdminLoginAttempts, consumeAdminLoginAttempt } from "./admin-login-rate-limit.ts";

type AdminLoginResult = { success: false; message: string } | { success: true; session: string };

export async function loginAdmin(password: string, identity: string): Promise<AdminLoginResult> {
  if (!adminAuthConfigured()) {
    console.error("[adminLogin] ADMIN_PASSWORD ou ADMIN_SESSION_SECRET não está configurada");
    return { success: false, message: "Login administrativo indisponível." };
  }

  let attempt: Awaited<ReturnType<typeof consumeAdminLoginAttempt>>;
  try {
    attempt = await consumeAdminLoginAttempt(identity);
  } catch (error) {
    console.error("[adminLogin] rate limiter indisponível", error);
    return { success: false, message: "Login administrativo indisponível." };
  }

  if (!attempt.allowed) {
    console.warn("[adminLogin] limite de tentativas atingido", {
      retryAfterSeconds: attempt.retryAfterSeconds,
    });
    return {
      success: false,
      message: "Muitas tentativas. Aguarde antes de tentar novamente.",
    };
  }

  if (!verificarSenhaAdmin(password)) {
    console.warn("[adminLogin] tentativa de senha inválida");
    return { success: false, message: "Senha incorreta" };
  }

  try {
    await clearAdminLoginAttempts(identity);
  } catch (error) {
    console.error("[adminLogin] não foi possível limpar as tentativas", error);
    return { success: false, message: "Login administrativo indisponível." };
  }

  return { success: true, session: criarSessaoAdmin() };
}
