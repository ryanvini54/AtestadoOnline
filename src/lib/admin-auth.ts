import {
  adminAuthConfigured,
  criarSessaoAdmin,
  criarSessaoSubAdmin,
  verificarSenhaAdmin,
} from "./admin-store.ts";
import { clearAdminLoginAttempts, consumeAdminLoginAttempt } from "./admin-login-rate-limit.ts";
import {
  buscarAdminUserPorEmail,
  normalizarEmailSubUser,
  registrarUltimoLoginSubUser,
  verificarSenhaSubUser,
} from "./admin-users-store.ts";

type AdminLoginResult =
  | { success: false; message: string }
  | {
      success: true;
      session: string;
      role: "owner" | "vendedor";
      user: {
        id: string;
        nome: string;
        email: string;
        comissaoPct: number;
      };
    };

export async function loginAdmin(
  password: string,
  identity: string,
  emailRaw?: string,
): Promise<AdminLoginResult> {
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

  const email = emailRaw ? normalizarEmailSubUser(emailRaw) : "";
  const isOwnerAlias = !email || email === "admin" || email === "admin@meuatestado.co";

  if (isOwnerAlias) {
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

    return {
      success: true,
      session: criarSessaoAdmin(),
      role: "owner",
      user: {
        id: "owner",
        nome: "Administrador",
        email: "admin",
        comissaoPct: 0,
      },
    };
  }

  const subUser = await buscarAdminUserPorEmail(email);
  if (!subUser || !subUser.ativo || !verificarSenhaSubUser(password, subUser.passwordHash)) {
    console.warn("[adminLogin] tentativa de login de vendedor inválida", { email });
    return {
      success: false,
      message:
        subUser && !subUser.ativo
          ? "Este acesso está pausado pelo administrador."
          : "E-mail ou senha incorretos.",
    };
  }

  try {
    await clearAdminLoginAttempts(identity);
    await registrarUltimoLoginSubUser(subUser.id);
  } catch (error) {
    console.error("[adminLogin] não foi possível finalizar login de vendedor", error);
    return { success: false, message: "Login administrativo indisponível." };
  }

  return {
    success: true,
    session: criarSessaoSubAdmin(subUser),
    role: "vendedor",
    user: {
      id: subUser.id,
      nome: subUser.nome,
      email: subUser.email,
      comissaoPct: subUser.comissaoPct,
    },
  };
}
