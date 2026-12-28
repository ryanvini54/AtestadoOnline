import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as webpushNs from "web-push";
import { readEnv } from "./env.ts";
import { getRedis, REDIS_KEYS } from "./redis.ts";

const webpush =
  (webpushNs as unknown as { default?: typeof webpushNs }).default ?? webpushNs;

export type AdminPushSubscriptionRecord = {
  endpoint: string;
  expirationTime: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
  ownerId?: string;
  userAgent?: string;
  createdAt: string;
  lastSuccessAt?: string;
};

type VapidPair = {
  publicKey: string;
  privateKey: string;
  source: "env" | "redis" | "disk" | "memory";
};

const g = globalThis as typeof globalThis & {
  __meuatestadoPushVapid?: VapidPair;
  __meuatestadoPushSubs?: AdminPushSubscriptionRecord[];
};

function storeDir() {
  return process.env.VERCEL ? "/tmp" : join(process.cwd(), "data", "admin");
}

async function readJsonFile<T>(filename: string): Promise<T | null> {
  try {
    const raw = await readFile(join(storeDir(), filename), "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function writeJsonFile(filename: string, value: unknown) {
  try {
    const dir = storeDir();
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, filename), JSON.stringify(value), "utf8");
  } catch {
    /* ignore disk write failures in read-only environments */
  }
}

export async function getOrCreateVapidKeys(): Promise<VapidPair> {
  const envPub = readEnv("VAPID_PUBLIC_KEY");
  const envPriv = readEnv("VAPID_PRIVATE_KEY");
  if (envPub && envPriv) {
    return { publicKey: envPub, privateKey: envPriv, source: "env" };
  }

  if (g.__meuatestadoPushVapid) {
    return g.__meuatestadoPushVapid;
  }

  const redis = getRedis();
  if (redis) {
    try {
      const stored = await redis.get<{ publicKey?: string; privateKey?: string }>(
        REDIS_KEYS.adminPushVapid,
      );
      if (stored?.publicKey && stored?.privateKey) {
        const pair: VapidPair = {
          publicKey: stored.publicKey,
          privateKey: stored.privateKey,
          source: "redis",
        };
        g.__meuatestadoPushVapid = pair;
        return pair;
      }
    } catch (err) {
      console.error("[admin-push] erro ao ler VAPID do Redis", err);
    }
  }

  const fromDisk = await readJsonFile<{ publicKey?: string; privateKey?: string }>(
    "vapid-keys.json",
  );
  if (fromDisk?.publicKey && fromDisk?.privateKey) {
    const pair: VapidPair = {
      publicKey: fromDisk.publicKey,
      privateKey: fromDisk.privateKey,
      source: "disk",
    };
    g.__meuatestadoPushVapid = pair;
    return pair;
  }

  const generated = webpush.generateVAPIDKeys();
  const pair: VapidPair = {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
    source: redis ? "redis" : "disk",
  };
  g.__meuatestadoPushVapid = pair;

  if (redis) {
    try {
      await redis.set(REDIS_KEYS.adminPushVapid, {
        publicKey: pair.publicKey,
        privateKey: pair.privateKey,
      });
    } catch (err) {
      console.error("[admin-push] erro ao salvar VAPID no Redis", err);
    }
  } else {
    await writeJsonFile("vapid-keys.json", {
      publicKey: pair.publicKey,
      privateKey: pair.privateKey,
    });
  }

  return pair;
}

export async function listarAdminPushSubscriptions(
  ownerId?: string,
): Promise<AdminPushSubscriptionRecord[]> {
  let all: AdminPushSubscriptionRecord[] = [];
  const redis = getRedis();
  if (redis) {
    try {
      const remote = await redis.get<AdminPushSubscriptionRecord[]>(
        REDIS_KEYS.adminPushSubscriptions,
      );
      if (Array.isArray(remote)) {
        g.__meuatestadoPushSubs = remote;
        all = remote;
      }
    } catch (err) {
      console.error("[admin-push] erro ao listar subscriptions no Redis", err);
    }
  } else if (g.__meuatestadoPushSubs) {
    all = g.__meuatestadoPushSubs;
  } else {
    const disk = await readJsonFile<AdminPushSubscriptionRecord[]>("push-subs.json");
    all = Array.isArray(disk) ? disk : [];
    g.__meuatestadoPushSubs = all;
  }

  if (!ownerId) return all;
  return all.filter((s) => (s.ownerId || "owner") === ownerId);
}

async function persistAdminPushSubscriptions(list: AdminPushSubscriptionRecord[]) {
  const trimmed = list.slice(0, 50);
  g.__meuatestadoPushSubs = trimmed;
  const redis = getRedis();
  if (redis) {
    try {
      await redis.set(REDIS_KEYS.adminPushSubscriptions, trimmed);
    } catch (err) {
      console.error("[admin-push] erro ao salvar subscriptions no Redis", err);
    }
  } else {
    await writeJsonFile("push-subs.json", trimmed);
  }
}

export async function salvarAdminPushSubscription(input: {
  endpoint: string;
  expirationTime?: number | null;
  keys: { p256dh: string; auth: string };
  ownerId?: string;
  userAgent?: string;
}): Promise<AdminPushSubscriptionRecord[]> {
  const list = await listarAdminPushSubscriptions();
  const now = new Date().toISOString();
  const record: AdminPushSubscriptionRecord = {
    endpoint: input.endpoint,
    expirationTime: input.expirationTime ?? null,
    keys: { p256dh: input.keys.p256dh, auth: input.keys.auth },
    ownerId: input.ownerId || "owner",
    userAgent: input.userAgent?.slice(0, 180),
    createdAt: now,
    lastSuccessAt: now,
  };
  const next = [record, ...list.filter((s) => s.endpoint !== input.endpoint)];
  await persistAdminPushSubscriptions(next);
  return next;
}

export async function removerAdminPushSubscription(endpoint: string): Promise<number> {
  const list = await listarAdminPushSubscriptions();
  const next = list.filter((s) => s.endpoint !== endpoint);
  await persistAdminPushSubscriptions(next);
  return next.length;
}

export async function enviarPushParaAdmin(payload: {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  targetOwnerIds?: string[];
}): Promise<{ sent: number; failed: number; total: number }> {
  const allSubs = await listarAdminPushSubscriptions();
  const subs =
    payload.targetOwnerIds && payload.targetOwnerIds.length > 0
      ? allSubs.filter((s) => payload.targetOwnerIds!.includes(s.ownerId || "owner"))
      : allSubs;
  if (subs.length === 0) {
    return { sent: 0, failed: 0, total: 0 };
  }

  const vapid = await getOrCreateVapidKeys();
  const subject = readEnv("VAPID_SUBJECT") || "mailto:contato@meuatestado.co";
  webpush.setVapidDetails(subject, vapid.publicKey, vapid.privateKey);

  const message = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url || "/MfcgzQhVNZkBWLL",
    tag: payload.tag || `ma-pix-${Date.now()}`,
  });

  let sent = 0;
  let failed = 0;
  const goneEndpoints = new Set<string>();
  const now = new Date().toISOString();

  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            expirationTime: sub.expirationTime,
            keys: sub.keys,
          },
          message,
          { TTL: 3600, urgency: "high" },
        );
        sent += 1;
        sub.lastSuccessAt = now;
      } catch (err) {
        failed += 1;
        const statusCode =
          typeof err === "object" && err !== null && "statusCode" in err
            ? Number((err as { statusCode?: number }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          goneEndpoints.add(sub.endpoint);
        } else {
          console.error("[admin-push] falha ao enviar push", statusCode || err);
        }
      }
    }),
  );

  if (goneEndpoints.size > 0 || sent > 0) {
    const cleaned = allSubs.filter((s) => !goneEndpoints.has(s.endpoint));
    await persistAdminPushSubscriptions(cleaned);
  }

  return { sent, failed, total: subs.length };
}
