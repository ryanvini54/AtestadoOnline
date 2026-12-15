import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { readEnv } from "./env.ts";

const inputSchema = z.object({
  cep: z.string().min(8).max(10),
  rua: z.string().optional().default(""),
  numero: z.string().optional().default(""),
  bairro: z.string().optional().default(""),
  cidade: z.string().optional().default(""),
  uf: z.string().optional().default(""),
});

export type Clinica = {
  nome: string;
  endereco: string;
  bairro: string;
  cidade: string;
  uf: string;
  cep: string;
  telefone: string;
  rating: number;
  location: { lat: number; lng: number };
  placeId: string;
};

async function geocode(address: string, apiKey: string, signal: AbortSignal) {
  const trimmed = address.trim();
  if (!trimmed) return null;
  const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(trimmed)}&region=br&key=${apiKey}`;
  const r = await fetch(url, { signal });
  const j = (await r.json()) as {
    status: string;
    results: Array<{ geometry: { location: { lat: number; lng: number } } }>;
  };
  if (j.status !== "OK" || !j.results.length) return null;
  return j.results[0].geometry.location;
}

async function resolverCentro(
  data: z.infer<typeof inputSchema>,
  apiKey: string,
): Promise<{ lat: number; lng: number } | null> {
  const cepDigits = data.cep.replace(/\D/g, "");
  const cepFmt =
    cepDigits.length === 8 ? `${cepDigits.slice(0, 5)}-${cepDigits.slice(5)}` : data.cep;

  const signal = AbortSignal.timeout(4_000);
  const tentativas = [
    [data.rua, data.numero, data.bairro, data.cidade, data.uf, cepFmt].filter(Boolean).join(", "),
    data.cidade && data.uf ? `${data.cidade}, ${data.uf}, Brasil` : "",
  ].filter((t) => t.length > 5);

  for (const endereco of tentativas) {
    try {
      const loc = await geocode(endereco, apiKey, signal);
      if (loc) return loc;
    } catch (error) {
      if (signal.aborted) {
        console.warn("[clinicas] tempo limite na geocodificação; seguindo sem localização exata");
        return null;
      }
      throw error;
    }
  }
  return null;
}

function hasType(component: { types?: string[] }, type: string) {
  return component.types?.includes(type) ?? false;
}

export const buscarClinicas = createServerFn({ method: "POST" })
  .validator((d: unknown) => inputSchema.parse(d))
  .handler(async ({ data }) => {
    const apiKey = readEnv("GOOGLE_MAPS_API_KEY");
    if (!apiKey) {
      return {
        success: false as const,
        available: false as const,
        unidades: [] as Clinica[],
        cidade: data.cidade,
        uf: data.uf,
      };
    }

    let cidade = data.cidade;
    let uf = data.uf;
    const centro = await resolverCentro(data, apiKey);

    if (centro && (!cidade || !uf)) {
      const geoUrl = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${centro.lat},${centro.lng}&language=pt-BR&key=${apiKey}`;
      const gr = await fetch(geoUrl, { signal: AbortSignal.timeout(4_000) });
      const gj = (await gr.json()) as {
        status: string;
        results: Array<{
          address_components: Array<{ types: string[]; long_name: string; short_name: string }>;
        }>;
      };
      if (gj.status === "OK" && gj.results.length) {
        const comps = gj.results[0].address_components ?? [];
        if (!cidade) {
          cidade =
            comps.find((c) => hasType(c, "administrative_area_level_2"))?.long_name ||
            comps.find((c) => hasType(c, "locality"))?.long_name ||
            "";
        }
        if (!uf) {
          uf = comps.find((c) => hasType(c, "administrative_area_level_1"))?.short_name || "";
        }
      }
    }

    if (!cidade) {
      return {
        success: false as const,
        available: true as const,
        unidades: [] as Clinica[],
        cidade: "",
        uf: "",
      };
    }

    const textQuery = `Unimed em ${cidade}${uf ? " - " + uf : ""}`;
    const searchBody: Record<string, unknown> = {
      textQuery,
      languageCode: "pt-BR",
      regionCode: "BR",
      pageSize: 20,
    };
    if (centro) {
      searchBody.locationBias = {
        circle: {
          center: { latitude: centro.lat, longitude: centro.lng },
          radius: 50000,
        },
      };
    }

    const r = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask":
          "places.id,places.displayName,places.formattedAddress,places.location,places.rating,places.nationalPhoneNumber,places.addressComponents",
      },
      body: JSON.stringify(searchBody),
      signal: AbortSignal.timeout(8_000),
    });

    if (!r.ok) {
      const t = await r.text();
      console.error("Places error", r.status, t);
      throw new Error(`Places API: ${r.status}`);
    }

    const j = (await r.json()) as {
      places?: Array<{
        id: string;
        displayName?: { text: string };
        formattedAddress?: string;
        location?: { latitude: number; longitude: number };
        rating?: number;
        nationalPhoneNumber?: string;
        addressComponents?: Array<{ types: string[]; longText: string; shortText: string }>;
      }>;
    };

    const normCidade = cidade.toLowerCase();

    const unidades: Clinica[] = (j.places || [])
      .filter((p) => /unimed/i.test(p.displayName?.text || "") && p.location)
      .map((p) => {
        const comps = p.addressComponents ?? [];
        const get = (t: string) => comps.find((c) => hasType(c, t))?.longText || "";
        const pUf = comps.find((c) => hasType(c, "administrative_area_level_1"))?.shortText || "";
        const pCidade = get("administrative_area_level_2") || get("locality");
        const pl = p.location!;
        return {
          placeId: p.id,
          nome: p.displayName?.text || "",
          endereco:
            [get("route"), get("street_number")].filter(Boolean).join(", ") ||
            p.formattedAddress ||
            "",
          bairro: get("sublocality") || get("sublocality_level_1") || get("political"),
          cidade: pCidade,
          uf: pUf,
          cep: get("postal_code"),
          telefone: p.nationalPhoneNumber || "",
          rating: p.rating || 0,
          location: { lat: pl.latitude, lng: pl.longitude },
        };
      })
      .filter(
        (u) =>
          !u.cidade ||
          u.cidade.toLowerCase().includes(normCidade) ||
          normCidade.includes(u.cidade.toLowerCase()),
      )
      .sort((a, b) => b.rating - a.rating || a.nome.localeCompare(b.nome, "pt-BR"));

    return { success: true as const, available: true as const, unidades, cidade, uf };
  });
