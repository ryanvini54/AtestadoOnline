/**
 * Acesso dinâmico evita que o bundler substitua process.env.FOO por undefined.
 */
export function readEnv(key: string): string | undefined {
  try {
    const v = process.env[key];
    if (typeof v !== "string") return undefined;
    const t = v.trim().replace(/^["']|["']$/g, "");
    return t || undefined;
  } catch {
    return undefined;
  }
}

export function requireEnv(key: string): string {
  const v = readEnv(key);
  if (!v) throw new Error(`Configuração ausente: ${key}`);
  return v;
}
