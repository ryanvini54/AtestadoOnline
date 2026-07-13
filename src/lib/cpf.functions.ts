import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const schema = z.object({
  cpf: z.string().min(11).max(14),
});

export type DadosCpf = {
  cpf: string;
  nome: string;
  genero: string;
  dataNascimento: string;
};

type ApiCpfResponse = {
  code: number;
  message?: string;
  data?: {
    cpf: string;
    nome: string;
    genero: string;
    data_nascimento: string;
  };
};

export const consultarCpf = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => schema.parse(d))
  .handler(async ({ data }) => {
    const apiKey = process.env.APICPF_API_KEY;
    if (!apiKey) throw new Error("APICPF_API_KEY não configurada");

    const cpf = data.cpf.replace(/\D/g, "");
    const url = `https://apicpf.com/api/consulta?cpf=${encodeURIComponent(cpf)}`;

    const r = await fetch(url, {
      headers: { "X-API-KEY": apiKey, Accept: "application/json" },
    });

    const j = (await r.json()) as ApiCpfResponse;

    if (j.code === 200 && j.data) {
      return {
        success: true as const,
        dados: {
          cpf: j.data.cpf,
          nome: j.data.nome,
          genero: j.data.genero,
          dataNascimento: j.data.data_nascimento,
        } satisfies DadosCpf,
      };
    }

    const mensagens: Record<number, string> = {
      400: "CPF inválido. Verifique os números digitados.",
      404: "CPF não encontrado. Preencha os dados manualmente.",
      401: "Serviço de consulta indisponível no momento.",
      403: "Serviço de consulta expirado. Preencha manualmente.",
      429: "Muitas consultas. Aguarde um momento ou preencha manualmente.",
    };

    return {
      success: false as const,
      message: mensagens[j.code] ?? j.message ?? "Não foi possível consultar o CPF.",
      code: j.code,
    };
  });
