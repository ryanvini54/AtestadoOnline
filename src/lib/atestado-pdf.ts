import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  PDFDocument,
  PDFName,
  StandardFonts,
  degrees,
  rgb,
  type PDFPage,
  type PDFFont,
} from "pdf-lib";
import QRCode from "qrcode";
import { TEMPLATE_PDF_B64 } from "./atestado-template.ts";
import { TEMPLATE_OUTROS_PDF_B64 } from "./atestado-template-outros.ts";
import { HOSPITAL_LOGOS_GRAY_B64 } from "./hospital-logos-b64.ts";
import { textoDoencaNoAtestado } from "./cid-categorias.ts";
import { getHospitalById, type Hospital } from "./hospitais.ts";
import { medicoParaHospital, formatarCrmMedico } from "./medico-atestado.ts";
import { isHospitalUnimed } from "./hospitais.ts";
import { readEnv } from "./env.ts";

export type AtestadoPdfInput = {
  modeloPdf?: "hospital" | "meuatestado";
  tipoAtestado: string;
  cid: string;
  doenca: string;
  dataInicio: string;
  dataFim: string;
  horaChegada?: string;
  horaSaida?: string;
  diasAfastamento: number;
  nome: string;
  dataNascimento?: string;
  cpf: string;
  rua?: string;
  numero?: string;
  cepPaciente?: string;
  cidadePaciente?: string;
  ufPaciente?: string;
  hospitalId?: string;
  /** URL absoluta do QR de validação */
  validacaoUrl?: string;
  /** true = oculta o QR Code de validação e limpa a área do template */
  omitirQrCode?: boolean;
  /** true = marca d'água PRÉVIA (padrão). false = PDF final entregável */
  marcaDagua?: boolean;
  unidadeSelecionada: {
    nome: string;
    endereco: string;
    bairro: string;
    cidade: string;
    uf: string;
    cep: string;
    telefone: string;
  };
};

const MESES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
] as const;

const DIAS_EXTENSO: Record<number, string> = {
  1: "UM",
  2: "DOIS",
  3: "TRÊS",
  4: "QUATRO",
  5: "CINCO",
  6: "SEIS",
  7: "SETE",
  8: "OITO",
  9: "NOVE",
  10: "DEZ",
  11: "ONZE",
  12: "DOZE",
  13: "TREZE",
  14: "QUATORZE",
  15: "QUINZE",
};

function formatarData(iso: string) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

function formatarDataExtenso(iso: string) {
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  const mes = MESES[Number(m) - 1] ?? m;
  return `${Number(d)} de ${mes} de ${y}`;
}

function textoLinhaPeriodoSegmentos(dataInicio: string, dataFim: string, dias: number) {
  const ini = formatarData(dataInicio);
  const fim = formatarData(dataFim || dataInicio);
  const umDia = dias <= 1 || dataInicio === dataFim;

  if (umDia) {
    return [
      { text: "período de " },
      { text: ini, bold: true },
      { text: " e deverá permanecer em repouso durante esse período, por 1 dia(s)," },
    ];
  }
  return [
    { text: "período de " },
    { text: ini, bold: true },
    { text: " a " },
    { text: fim, bold: true },
    { text: ` e deverá permanecer em repouso durante esse período, por ${dias} dia(s),` },
  ];
}

function formatarEmissao(dataIso: string, hora?: string) {
  const data = formatarData(dataIso);
  if (!hora) return `${data} - 00:00:00`;
  const [h, m] = hora.split(":");
  return `${data} - ${h ?? "00"}:${m ?? "00"}:00`;
}

function splitNome(nome: string): [string, string] {
  const upper = nome.trim().toUpperCase();
  const words = upper.split(/\s+/).filter(Boolean);
  if (words.length <= 4) return [upper, ""];
  const mid = Math.ceil(words.length / 2);
  return [words.slice(0, mid).join(" "), words.slice(mid).join(" ")];
}

function montarEnderecoPaciente(data: AtestadoPdfInput) {
  const partes = [
    [data.rua, data.numero].filter(Boolean).join(", "),
    data.cepPaciente,
    [data.cidadePaciente, data.ufPaciente].filter(Boolean).join(" - "),
  ].filter(Boolean);
  return partes.join(", ") || "-";
}

function montarEnderecoClinica(c: AtestadoPdfInput["unidadeSelecionada"]) {
  const partes = [
    c.endereco || c.bairro,
    [c.cidade, c.uf].filter(Boolean).join(" - "),
    c.cep ? `CEP: ${c.cep}` : "",
  ].filter(Boolean);
  return partes.join(", ");
}

function b64ToBytes(b64: string) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function desenharMarcaDaguaPrevia(page: PDFPage, font: PDFFont) {
  const texto = "PRÉVIA · NÃO VÁLIDO";
  const tamanho = 62;
  const larguraTexto = font.widthOfTextAtSize(texto, tamanho);
  const { width, height } = page.getSize();
  const cor = rgb(0.52, 0.52, 0.52);

  page.drawText(texto, {
    x: width / 2 + tamanho * 0.38,
    y: height / 2 - larguraTexto / 2,
    size: tamanho,
    font,
    color: cor,
    opacity: 0.42,
    rotate: degrees(90),
  });

  for (const dx of [-18, 18]) {
    page.drawText(texto, {
      x: width / 2 + tamanho * 0.38 + dx,
      y: height / 2 - larguraTexto / 2,
      size: tamanho,
      font,
      color: cor,
      opacity: 0.14,
      rotate: degrees(90),
    });
  }
}

/** Metadados do site — remove rastros do pdf-lib / template (Producer, Creator, XMP). */
async function aplicarMetadadosSite(pdf: PDFDocument) {
  try {
    if (pdf.catalog.has(PDFName.of("Metadata"))) {
      pdf.catalog.delete(PDFName.of("Metadata"));
    }
  } catch {
    /* ignore */
  }

  const agora = new Date();
  pdf.setTitle("Atestado Médico Digital");
  pdf.setAuthor("Meu Atestado");
  pdf.setSubject("Documento emitido via meuatestado.co");
  pdf.setKeywords(["atestado médico", "Meu Atestado", "meuatestado.co"]);
  pdf.setCreator("Meu Atestado");
  pdf.setProducer("Meu Atestado — https://www.meuatestado.co");
  pdf.setCreationDate(agora);
  pdf.setModificationDate(agora);
}

function appOrigin() {
  return (
    readEnv("VITE_APP_URL") ||
    readEnv("APP_URL") ||
    "https://www.meuatestado.co"
  ).replace(/\/$/, "");
}

async function carregarLogoHospital(hospital: Hospital): Promise<Uint8Array> {
  // No PDF as logos entram em escala de cinza (sem cor)
  const colored = hospital.logoPath.replace(/^\//, "");
  const gray = colored.replace(/\.png$/i, "-gray.png");
  const candidates = [gray, colored];

  // 1) Fonte principal embutida no bundle (funciona 100% no Vercel serverless sem filesystem/fetch)
  for (const rel of candidates) {
    const embedded = HOSPITAL_LOGOS_GRAY_B64[rel];
    if (embedded) return b64ToBytes(embedded);
  }

  // 2) Fallback local (public/)
  for (const rel of candidates) {
    try {
      return new Uint8Array(await readFile(path.join(process.cwd(), "public", rel)));
    } catch {
      /* tenta próximo (local) */
    }
  }

  // 3) Fallback remoto
  for (const rel of candidates) {
    try {
      const res = await fetch(`${appOrigin()}/${rel}`);
      if (res.ok) return new Uint8Array(await res.arrayBuffer());
    } catch {
      /* tenta próximo */
    }
  }

  throw new Error(`Logo do hospital não encontrada: ${hospital.logoPath}`);
}

async function embedPngOrJpg(pdf: PDFDocument, bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    return pdf.embedJpg(bytes);
  }
  return pdf.embedPng(bytes);
}

async function desenharQr(
  pdf: PDFDocument,
  page: PDFPage,
  url: string,
  x: number,
  y: number,
  size: number,
  fundo = rgb(0xf3 / 255, 0xf3 / 255, 0xf3 / 255),
) {
  // Camufla só a borda residual do template, sem sair da área do QR
  const pad = 5;
  page.drawRectangle({
    x: x - pad,
    y: y - pad,
    width: size + pad * 2,
    height: size + pad * 2,
    color: fundo,
    borderWidth: 0,
  });
  const qrPng = await QRCode.toBuffer(url, {
    type: "png",
    width: 400,
    margin: 0,
    errorCorrectionLevel: "M",
    color: { dark: "#000000", light: "#F3F3F3" },
  });
  const qrImg = await pdf.embedPng(new Uint8Array(qrPng));
  page.drawImage(qrImg, { x, y, width: size, height: size });
}

const LAYOUT_UNIMED = {
  nome: { x: 26.1, linha1: 704, linha2: 684.5, unica: 704 },
  meta: {
    rotuloCpf: { x: 26.1, y: 657 },
    rotuloNascimento: { x: 152, y: 657 },
    rotuloEmissao: { x: 255.7, y: 657 },
    rotuloEndereco: { x: 26.1, y: 620.6 },
    cpf: { x: 26.1, y: 643.5 },
    nascimento: { x: 152, y: 643.5 },
    emissao: { x: 255.7, y: 643.5 },
    endereco: { x: 26.1, y: 607.1 },
    compactoOffset: 18,
  },
  cid: { x: 27.8, y: 515.6 },
  corpo: [
    { x: 27.8, y: 484.3 },
    { x: 27.8, y: 467.8 },
    { x: 27.8, y: 451.3 },
  ],
  clinicaEndereco: { x: 170.6, y: 50.5 },
  clinicaTelefone: { x: 250.9, y: 32.4 },
  medico: { y: 72.9, size: 10, maxW: 250 },
  qr: { x: 511.05, y: 757.16, size: 60.02 },
  qrColunaMinX: 366,
} as const;

/** Coords pdf-lib (origem inferior) para layout-outros */
const LAYOUT_OUTROS = {
  pageH: 842.25,
  /** Área ampla no topo esquerdo — logos quadradas usam mais altura */
  logo: { x: 32, y: 720, w: 150, h: 95 },
  hospitalNome: { y: 842.25 - 263.8 },
  corpo: [
    { x: 50, y: 842.25 - 334.7 },
    { x: 50, y: 842.25 - 352.7 },
    { x: 50, y: 842.25 - 370.7 },
  ],
  cid: { x: 50, y: 842.25 - 427.1 },
  cidLabel: { x: 50, y: 842.25 - 440.8 },
  dataLocal: { x: 50, y: 842.25 - 508.9 },
  medico: { y: 842.25 - 545 },
  qr: { x: 498.01, y: 842.25 - 100.89, size: 60.02 },
} as const;

async function buildUnimedPdf(data: AtestadoPdfInput): Promise<Uint8Array> {
  const templateBytes = b64ToBytes(TEMPLATE_PDF_B64);
  const pdf = await PDFDocument.load(templateBytes, { updateMetadata: false });
  const page = pdf.getPage(0);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const white = rgb(1, 1, 1);
  const black = rgb(0, 0, 0);

  const wipe = (x: number, y: number, w: number, h: number) => {
    page.drawRectangle({ x, y, width: w, height: h, color: white, borderWidth: 0 });
  };

  const draw = (text: string, x: number, y: number, size: number, bold = false, maxW?: number) => {
    const f = bold ? fontBold : font;
    let t = text;
    if (maxW) {
      while (f.widthOfTextAtSize(t, size) > maxW && t.length > 1) t = t.slice(0, -1);
    }
    page.drawText(t, { x, y, size, font: f, color: black });
  };

  const drawSegments = (
    segments: { text: string; bold?: boolean }[],
    x: number,
    y: number,
    size: number,
    maxW?: number,
  ) => {
    let cx = x;
    const parts = [...segments];
    if (maxW) {
      let total = parts.reduce(
        (sum, seg) => sum + (seg.bold ? fontBold : font).widthOfTextAtSize(seg.text, size),
        0,
      );
      while (total > maxW && parts.length > 0) {
        const last = parts[parts.length - 1];
        if (last.text.length > 1) last.text = last.text.slice(0, -1);
        else parts.pop();
        total = parts.reduce(
          (sum, seg) => sum + (seg.bold ? fontBold : font).widthOfTextAtSize(seg.text, size),
          0,
        );
      }
    }
    for (const seg of parts) {
      const f = seg.bold ? fontBold : font;
      page.drawText(seg.text, { x: cx, y, size, font: f, color: black });
      cx += f.widthOfTextAtSize(seg.text, size);
    }
  };

  const drawCentered = (text: string, y: number, size: number, bold = false, maxW?: number) => {
    const f = bold ? fontBold : font;
    let t = text;
    if (maxW) {
      while (f.widthOfTextAtSize(t, size) > maxW && t.length > 1) t = t.slice(0, -1);
    }
    const w = f.widthOfTextAtSize(t, size);
    page.drawText(t, { x: (page.getWidth() - w) / 2, y, size, font: f, color: black });
  };

  const dias = data.diasAfastamento;
  const [nome1, nome2] = splitNome(data.nome);
  const enderecoPaciente = montarEnderecoPaciente(data);
  const enderecoClinica = montarEnderecoClinica(data.unidadeSelecionada);
  const emissao = formatarEmissao(data.dataInicio, data.horaChegada);
  const nomeCompacto = !nome2;
  const metaOffset = nomeCompacto ? LAYOUT_UNIMED.meta.compactoOffset : 0;

  if (nome2) {
    draw(nome1, LAYOUT_UNIMED.nome.x, LAYOUT_UNIMED.nome.linha1, 14, true, 535);
    draw(nome2, LAYOUT_UNIMED.nome.x, LAYOUT_UNIMED.nome.linha2, 14, true, 535);
  } else {
    draw(nome1, LAYOUT_UNIMED.nome.x, LAYOUT_UNIMED.nome.unica, 14, true, 535);
  }

  if (nomeCompacto) {
    const wipeW = LAYOUT_UNIMED.qrColunaMinX - 30;
    wipe(22, 598, wipeW, 90);
  }

  draw(
    "CPF do Paciente:",
    LAYOUT_UNIMED.meta.rotuloCpf.x,
    LAYOUT_UNIMED.meta.rotuloCpf.y + metaOffset,
    10,
    true,
  );
  draw(
    "Nascimento:",
    LAYOUT_UNIMED.meta.rotuloNascimento.x,
    LAYOUT_UNIMED.meta.rotuloNascimento.y + metaOffset,
    10,
    true,
  );
  draw(
    "Emissão:",
    LAYOUT_UNIMED.meta.rotuloEmissao.x,
    LAYOUT_UNIMED.meta.rotuloEmissao.y + metaOffset,
    10,
    true,
  );
  draw(
    "Endereço:",
    LAYOUT_UNIMED.meta.rotuloEndereco.x,
    LAYOUT_UNIMED.meta.rotuloEndereco.y + metaOffset,
    10,
    true,
  );

  draw(data.cpf, LAYOUT_UNIMED.meta.cpf.x, LAYOUT_UNIMED.meta.cpf.y + metaOffset, 10, false, 115);
  draw(
    formatarData(data.dataNascimento ?? "") || "-",
    LAYOUT_UNIMED.meta.nascimento.x,
    LAYOUT_UNIMED.meta.nascimento.y + metaOffset,
    10,
    false,
    95,
  );
  draw(
    emissao,
    LAYOUT_UNIMED.meta.emissao.x,
    LAYOUT_UNIMED.meta.emissao.y + metaOffset,
    10,
    false,
    100,
  );
  draw(
    enderecoPaciente,
    LAYOUT_UNIMED.meta.endereco.x,
    LAYOUT_UNIMED.meta.endereco.y + metaOffset,
    10,
    false,
    330,
  );
  draw(`CID: ${data.cid}`, LAYOUT_UNIMED.cid.x, LAYOUT_UNIMED.cid.y, 14, true, 535);

  draw(
    "Atesto, para os devidos fins, que o paciente abaixo identificado esteve sob cuidados profissionais no",
    LAYOUT_UNIMED.corpo[0].x,
    LAYOUT_UNIMED.corpo[0].y,
    12,
    false,
    535,
  );
  drawSegments(
    textoLinhaPeriodoSegmentos(data.dataInicio, data.dataFim, dias),
    LAYOUT_UNIMED.corpo[1].x,
    LAYOUT_UNIMED.corpo[1].y,
    12,
    535,
  );
  draw(
    `em decorrência de ${textoDoencaNoAtestado(data.doenca, data.cid)}.`,
    LAYOUT_UNIMED.corpo[2].x,
    LAYOUT_UNIMED.corpo[2].y,
    12,
    false,
    535,
  );

  drawCentered(enderecoClinica, LAYOUT_UNIMED.clinicaEndereco.y, 9, false, 400);
  const tel = data.unidadeSelecionada.telefone
    ? `Telefone: ${data.unidadeSelecionada.telefone}`
    : "Telefone: -";
  draw(tel, LAYOUT_UNIMED.clinicaTelefone.x, LAYOUT_UNIMED.clinicaTelefone.y, 9, false, 200);

  const ufMedico = (data.ufPaciente || "SP").toUpperCase();
  const medicoInfo = medicoParaHospital(data.hospitalId);
  const medico = `${medicoInfo.nomePdf} - CRM ${formatarCrmMedico(medicoInfo, ufMedico)}`;
  wipe(180, 68, 240, 16);
  drawCentered(
    medico,
    LAYOUT_UNIMED.medico.y,
    LAYOUT_UNIMED.medico.size,
    true,
    LAYOUT_UNIMED.medico.maxW,
  );

  if (data.validacaoUrl && !data.omitirQrCode) {
    await desenharQr(
      pdf,
      page,
      data.validacaoUrl,
      LAYOUT_UNIMED.qr.x,
      LAYOUT_UNIMED.qr.y,
      LAYOUT_UNIMED.qr.size,
      rgb(0xf3 / 255, 0xf3 / 255, 0xf3 / 255),
    );
  } else if (data.omitirQrCode) {
    page.drawRectangle({
      x: LAYOUT_UNIMED.qr.x - 5,
      y: LAYOUT_UNIMED.qr.y - 5,
      width: LAYOUT_UNIMED.qr.size + 10,
      height: LAYOUT_UNIMED.qr.size + 10,
      color: rgb(0xf3 / 255, 0xf3 / 255, 0xf3 / 255),
      borderWidth: 0,
    });
  }

  if (data.marcaDagua !== false) {
    desenharMarcaDaguaPrevia(page, fontBold);
  }
  await aplicarMetadadosSite(pdf);
  return pdf.save({ useObjectStreams: false });
}

async function buildOutrosPdf(
  data: AtestadoPdfInput,
  hospital: Hospital,
  fundoPersonalizado = false,
): Promise<Uint8Array> {
  const templateBytes = b64ToBytes(TEMPLATE_OUTROS_PDF_B64);
  const pdf = await PDFDocument.load(templateBytes, { updateMetadata: false });
  const page = pdf.getPage(0);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const black = rgb(0, 0, 0);
  const L = LAYOUT_OUTROS;

  if (fundoPersonalizado) {
    const pageWidth = page.getWidth();
    const pageHeight = page.getHeight();
    page.drawRectangle({
      x: 0,
      y: pageHeight - 108,
      width: pageWidth,
      height: 108,
      color: rgb(0.04, 0.43, 0.32),
    });
    page.drawRectangle({
      x: 0,
      y: pageHeight - 108,
      width: 12,
      height: 108,
      color: rgb(0.22, 0.78, 0.55),
    });
    page.drawRectangle({
      x: pageWidth - 24,
      y: pageHeight - 108,
      width: 24,
      height: 108,
      color: rgb(0.08, 0.55, 0.41),
      opacity: 0.8,
    });
    page.drawText("Meu Atestado", {
      x: 38,
      y: pageHeight - 48,
      size: 20,
      font: fontBold,
      color: rgb(1, 1, 1),
    });
    page.drawText("Atestado Médico", {
      x: 38,
      y: pageHeight - 76,
      size: 12,
      font,
      color: rgb(0.9, 0.98, 0.94),
    });
  }

  const draw = (text: string, x: number, y: number, size: number, bold = false, maxW?: number) => {
    const f = bold ? fontBold : font;
    let t = text;
    if (maxW) {
      while (f.widthOfTextAtSize(t, size) > maxW && t.length > 1) t = t.slice(0, -1);
    }
    page.drawText(t, { x, y, size, font: f, color: black });
  };

  const drawCentered = (text: string, y: number, size: number, bold = false, maxW?: number) => {
    const f = bold ? fontBold : font;
    let t = text;
    if (maxW) {
      while (f.widthOfTextAtSize(t, size) > maxW && t.length > 1) t = t.slice(0, -1);
    }
    const w = f.widthOfTextAtSize(t, size);
    page.drawText(t, { x: (page.getWidth() - w) / 2, y, size, font: f, color: black });
  };

  const drawSegments = (
    segments: { text: string; bold?: boolean }[],
    x: number,
    y: number,
    size: number,
    maxW?: number,
  ) => {
    let cx = x;
    const parts = segments.map((s) => ({ ...s }));
    if (maxW) {
      let total = parts.reduce(
        (sum, seg) => sum + (seg.bold ? fontBold : font).widthOfTextAtSize(seg.text, size),
        0,
      );
      while (total > maxW && parts.length > 0) {
        const last = parts[parts.length - 1];
        if (last.text.length > 1) last.text = last.text.slice(0, -1);
        else parts.pop();
        total = parts.reduce(
          (sum, seg) => sum + (seg.bold ? fontBold : font).widthOfTextAtSize(seg.text, size),
          0,
        );
      }
    }
    for (const seg of parts) {
      const f = seg.bold ? fontBold : font;
      page.drawText(seg.text, { x: cx, y, size, font: f, color: black });
      cx += f.widthOfTextAtSize(seg.text, size);
    }
  };

  if (!fundoPersonalizado) {
    try {
      const logoBytes = await carregarLogoHospital(hospital);
      const logoImg = await embedPngOrJpg(pdf, logoBytes);
      const ratio = logoImg.width / Math.max(logoImg.height, 1);
      // Logos quadradas (ex.: São Camilo) ganham mais altura; as largas ficam na faixa horizontal
      const maxW = ratio < 1.35 ? 108 : 145;
      const maxH = ratio < 1.35 ? 108 : 56;
      const scale = Math.min(maxW / logoImg.width, maxH / logoImg.height);
      const w = logoImg.width * scale;
      const h = logoImg.height * scale;
      // Alinha no topo esquerdo da área da logo
      const topY = 842.25 - 48;
      page.drawImage(logoImg, {
        x: 36 + (maxW - w) / 2,
        y: topY - h,
        width: w,
        height: h,
      });
    } catch {
      // sem logo se falhar leitura
    }
  }

  drawCentered(hospital.name.toUpperCase(), L.hospitalNome.y, 12, true, 400);

  const dias = Math.max(1, data.diasAfastamento || 1);
  const diasExtenso = DIAS_EXTENSO[dias] ?? String(dias);
  const nomePaciente = data.nome.trim().toUpperCase();
  const dataIni = formatarData(data.dataInicio);

  drawSegments(
    [
      { text: "Atesto que atendi nesta data o(a) Sr(a) " },
      { text: nomePaciente, bold: true },
      { text: " ," },
    ],
    L.corpo[0].x,
    L.corpo[0].y,
    12,
    500,
  );
  draw(
    `sendo necessário seu afastamento do local de trabalho por ${dias} (${diasExtenso}) dia(s), a partir de`,
    L.corpo[1].x,
    L.corpo[1].y,
    12,
    false,
    500,
  );
  drawSegments(
    [{ text: dataIni, bold: true }, { text: ", tendo como causa do atendimento o código abaixo:" }],
    L.corpo[2].x,
    L.corpo[2].y,
    12,
    500,
  );

  const doencaTxt = textoDoencaNoAtestado(data.doenca, data.cid);
  const doencaFmt = doencaTxt.charAt(0).toUpperCase() + doencaTxt.slice(1);
  draw(`CID 10 - ${data.cid} - ${doencaFmt}`, L.cid.x, L.cid.y, 12, true, 480);
  draw("Código da Doença", L.cidLabel.x, L.cidLabel.y, 10, false, 200);

  const cidade = (data.cidadePaciente || "").trim();
  const uf = (data.ufPaciente || "").trim().toUpperCase();
  const local = [cidade, uf].filter(Boolean).join(" - ") || "Brasil";
  const dataEmissao = formatarDataExtenso(data.dataInicio);
  draw(`${local}, ${dataEmissao}.`, L.dataLocal.x, L.dataLocal.y, 11, false, 400);

  // Nome/CRM — sem wipe branco (ele cobria "Assinatura do Médico" do template).
  // Desenha ACIMA do rótulo de assinatura do PDF modelo.
  const medicoInfo = medicoParaHospital(data.hospitalId);
  if (!isHospitalUnimed(data.hospitalId) || fundoPersonalizado) {
    const nomeY = L.medico.y + 22;
    const crmY = L.medico.y + 8;
    drawCentered(`${medicoInfo.nomePdf}`, nomeY, 10, true, 420);
    drawCentered(`CRM ${formatarCrmMedico(medicoInfo, uf || "SP")}`, crmY, 9, false, 420);
  }

  if (data.validacaoUrl && !data.omitirQrCode) {
    await desenharQr(pdf, page, data.validacaoUrl, L.qr.x, L.qr.y, L.qr.size);
  } else if (data.omitirQrCode) {
    page.drawRectangle({
      x: L.qr.x - 5,
      y: L.qr.y - 5,
      width: L.qr.size + 10,
      height: L.qr.size + 10,
      color: fundoPersonalizado ? rgb(0.97, 0.99, 0.98) : rgb(1, 1, 1),
      borderWidth: 0,
    });
  }

  if (data.marcaDagua !== false) {
    desenharMarcaDaguaPrevia(page, fontBold);
  }
  await aplicarMetadadosSite(pdf);
  return pdf.save({ useObjectStreams: false });
}

export async function buildAtestadoPdfBytes(data: AtestadoPdfInput): Promise<Uint8Array> {
  const hospital = getHospitalById(data.hospitalId);
  if (data.modeloPdf === "meuatestado" && hospital) {
    return buildOutrosPdf(data, hospital, true);
  }
  if (hospital && hospital.layout === "outros") {
    return buildOutrosPdf(data, hospital);
  }
  return buildUnimedPdf(data);
}
