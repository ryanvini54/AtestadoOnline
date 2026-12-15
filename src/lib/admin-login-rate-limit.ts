import { createHash } from "node:crypto";
import { getRedis } from "./redis.ts";

const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;
const WINDOW_SECONDS = Math.ceil((WINDOW_MS * 2) / 1000);

type AttemptResult = {
  allowed: boolean;
  retryAfterSeconds: number;
};

type LocalAttempt = {
  count: number;
  resetAt: number;
};

type LocalLimiter = {
  consume(identity: string): AttemptResult;
  clear(identity: string): void;
};

function hashIdentity(identity: string) {
  return createHash("sha256")
    .update(identity.trim() || "unknown")
    .digest("hex");
}

export function createLocalAdminLoginLimiter(now: () => number = Date.now): LocalLimiter {
  const attempts = new Map<string, LocalAttempt>();
  const maximumIdentities = 10_000;

  return {
    consume(identity) {
      const currentTime = now();
      const key = hashIdentity(identity);
      const current = attempts.get(key);
      const state =
        current && current.resetAt > currentTime
          ? { count: current.count + 1, resetAt: current.resetAt }
          : {
              count: 1,
              resetAt: (Math.floor(currentTime / WINDOW_MS) + 1) * WINDOW_MS,
            };

      attempts.set(key, state);
      if (attempts.size > maximumIdentities) {
        const oldestKey = attempts.keys().next().value;
        if (oldestKey) attempts.delete(oldestKey);
      }
      return {
        allowed: state.count <= MAX_ATTEMPTS,
        retryAfterSeconds: Math.max(1, Math.ceil((state.resetAt - currentTime) / 1000)),
      };
    },
    clear(identity) {
      attempts.delete(hashIdentity(identity));
    },
  };
}

const globalStore = globalThis as typeof globalThis & {
  __adminLoginLimiter?: LocalLimiter;
};

const localLimiter = (globalStore.__adminLoginLimiter ??= createLocalAdminLoginLimiter());

function redisCounterKey(identity: string, now: number) {
  const bucket = Math.floor(now / WINDOW_MS);
  return `meuatestado:admin-login:${hashIdentity(identity)}:${bucket}`;
}

export async function consumeAdminLoginAttempt(identity: string): Promise<AttemptResult> {
  const now = Date.now();
  const redis = getRedis();
  if (!redis) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("Rate limiting administrativo requer Redis em produção.");
    }
    return localLimiter.consume(identity);
  }

  const key = redisCounterKey(identity, now);
  const count = Number(await redis.incr(key));
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new Error("Contador de tentativas administrativas inválido.");
  }
  await redis.expire(key, WINDOW_SECONDS);

  const resetAt = (Math.floor(now / WINDOW_MS) + 1) * WINDOW_MS;
  return {
    allowed: count <= MAX_ATTEMPTS,
    retryAfterSeconds: Math.max(1, Math.ceil((resetAt - now) / 1000)),
  };
}

export async function clearAdminLoginAttempts(identity: string): Promise<void> {
  const now = Date.now();
  const redis = getRedis();
  if (!redis) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("Rate limiting administrativo requer Redis em produção.");
    }
    localLimiter.clear(identity);
    return;
  }

  await redis.del(redisCounterKey(identity, now));
}
