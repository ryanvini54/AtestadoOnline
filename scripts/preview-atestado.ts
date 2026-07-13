import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildAtestadoPdfBytes, type AtestadoPdfInput } from "../src/lib/atestado-pdf.ts";

/** Edite estes dados para testar o layout do PDF sem preencher o formulário. */
export const DADOS_EXEMPLO: AtestadoPdfInput = {
  tipoAtestado: "Atestado para Trabalho",
  cid: "R51",
  doenca: "dor de cabeça",
  dataInicio: "2026-07-09",
  dataFim: "2026-07-09",
  horaChegada: "23:13",
  horaSaida: "23:45",
  diasAfastamento: 1,
  nome: "Juliano Costa Silva",
  dataNascimento: "2000-03-31",
  cpf: "123.456.789-00",
  rua: "Rua Alferes Poli",
  numero: "10",
  cepPaciente: "80030-050",
  cidadePaciente: "Curitiba",
  ufPaciente: "PR",
  unidadeSelecionada: {
    nome: "Unimed Curitiba",
    endereco: "Avenida Paulista, 200",
    bairro: "Bela Vista",
    cidade: "São Paulo",
    uf: "SP",
    cep: "01310-000",
    telefone: "(11) 3016-4133",
  },
};

const outArg = process.argv.find((a) => a.startsWith("--out="));
const outPath = resolve(outArg?.slice(6) ?? "preview-atestado.pdf");
const shouldOpen = process.argv.includes("--open");

const bytes = await buildAtestadoPdfBytes(DADOS_EXEMPLO);
writeFileSync(outPath, bytes);

console.log(`PDF gerado: ${outPath}`);

if (shouldOpen) {
  if (process.platform === "win32") {
    execSync(`start "" "${outPath}"`, { stdio: "ignore", shell: "cmd.exe" });
  } else if (process.platform === "darwin") {
    execSync(`open "${outPath}"`);
  } else {
    execSync(`xdg-open "${outPath}"`);
  }
}
