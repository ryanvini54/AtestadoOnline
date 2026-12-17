import { readEnv } from "./env.ts";

export type FeatureFlags = {
  FF_POSTGRES_DUAL_WRITE: boolean;
  FF_POSTGRES_PRIMARY: boolean;
  FF_VERIFICATION_V2: boolean;
  FF_CRM_EVENTS: boolean;
  FF_WHATSAPP_CLOUD: boolean;
  FF_AI_SUPPORT: boolean;
  FF_REMARKETING_ENGINE: boolean;
};

function isFlagEnabled(key: keyof FeatureFlags): boolean {
  const raw = readEnv(key)?.toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

export function getFeatureFlags(): FeatureFlags {
  return {
    FF_POSTGRES_DUAL_WRITE: isFlagEnabled("FF_POSTGRES_DUAL_WRITE"),
    FF_POSTGRES_PRIMARY: isFlagEnabled("FF_POSTGRES_PRIMARY"),
    FF_VERIFICATION_V2: isFlagEnabled("FF_VERIFICATION_V2"),
    FF_CRM_EVENTS: isFlagEnabled("FF_CRM_EVENTS"),
    FF_WHATSAPP_CLOUD: isFlagEnabled("FF_WHATSAPP_CLOUD"),
    FF_AI_SUPPORT: isFlagEnabled("FF_AI_SUPPORT"),
    FF_REMARKETING_ENGINE: isFlagEnabled("FF_REMARKETING_ENGINE"),
  };
}
