import { getRequestHeader, getRequestIP } from "@tanstack/react-start/server";

export function clientMeta() {
  try {
    return {
      ip:
        getRequestIP({ xForwardedFor: true }) ||
        getRequestHeader("x-forwarded-for")?.split(",")[0]?.trim() ||
        getRequestHeader("x-real-ip") ||
        undefined,
      userAgent: getRequestHeader("user-agent") || undefined,
    };
  } catch {
    return {} as { ip?: string; userAgent?: string };
  }
}
