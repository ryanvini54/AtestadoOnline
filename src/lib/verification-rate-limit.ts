import { createHash } from "node:crypto";
import { getRedis } from "./redis.ts";

const MAX_VERIFICATION_ATTEMPTS = 20;
const WINDOW_MS = 5 * 60 * 1000;
const WINDOW_SECONDS = Math.ceil((WINDOW_MS * 2) / 1000);

type AttemptResult = {
  allowed: boolean;
  retryAfterSeconds: number;
};

type LocalLimiter = {
  consume(identity: string): AttemptResult;
};

function hashIdentity(identity: string) {
  return createHash("sha256")
    .update(identity.trim() || "unknown")
    .digest("hex");
}

export function createLocalVerificationLimiter(now: () => number = Date.now): LocalLimiter {
  const attempts = new Map<string, { count: number; resetAt: number }>();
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
        allowed: state.count <= MAX_VERIFICATION_ATTEMPTS,
        retryAfterSeconds: Math.max(1, Math.ceil((state.resetAt - currentTime) / 1000)),
      };
    },
  };
}

const globalStore = globalThis as typeof globalThis & {
  __verificationLimiter?: LocalLimiter;
};

const localLimiter = (globalStore.__verificationLimiter ??= createLocalVerificationLimiter());

export async function consumeVerificationAttempt(identity: string): Promise<AttemptResult> {
  const now = Date.now();
  const redis = getRedis();
  if (!redis) {
    return localLimiter.consume(identity);
  }

  const bucket = Math.floor(now / WINDOW_MS);
  const key = `meuatestado:verify-rl:${hashIdentity(identity)}:${bucket}`;
  const count = Number(await redis.incr(key));
  await redis.expire(key, WINDOW_SECONDS);
  const resetAt = (bucket + 1) * WINDOW_MS;

  return {
    allowed: count <= MAX_VERIFICATION_ATTEMPTS,
    retryAfterSeconds: Math.max(1, Math.ceil((resetAt - now) / 1000)),
  };
}
