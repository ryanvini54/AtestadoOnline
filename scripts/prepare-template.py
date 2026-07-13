import fitz
import base64
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
src = ROOT / "pdf-layout.pdf"
out_pdf = ROOT / "pdf-layout-clean.pdf"
out_ts = ROOT / "src/lib/atestado-template.ts"

# Índices dos blocos de valor em page.get_text("blocks") do layout-atualizado.pdf
VALUE_BLOCK_IDS = {1, 2, 3, 5, 6, 7, 8, 9, 10, 12}

VALUE_PHRASES = [
    "076.348.443-14",
    "08/10/1996",
    "08/07/2026 - 11:23:45",
    "DR(a). WALTER HARUAN I - CRM 17514 - SP",
    "DR(a). WALTER HARUAN I - CRM 17514 - RN",
    "CID: M54.9",
    "JOSÉ WELINGTON LOURENÇO DO",
    "NASCIMENTO",
]

EMPTY_META = {
    "title": "",
    "author": "",
    "subject": "",
    "keywords": "",
    "creator": "",
    "producer": "",
    "creationDate": "",
    "modDate": "",
    "trapped": "",
}

# Área do QR estático no canto superior direito (coords PyMuPDF: origem no topo)
# fill no tom do fundo do layout (#F3F3F3)
QR_RECT = fitz.Rect(508, 24, 574, 90)
QR_FILL = (243 / 255, 243 / 255, 243 / 255)

doc = fitz.open(src)
page = doc[0]
blocks = page.get_text("blocks")

for block_id in VALUE_BLOCK_IDS:
    x0, y0, x1, y1, _text, *_ = blocks[block_id]
    page.add_redact_annot(fitz.Rect(x0, y0, x1, y1), fill=(1, 1, 1))

for phrase in VALUE_PHRASES:
    for rect in page.search_for(phrase):
        page.add_redact_annot(
            fitz.Rect(rect.x0 - 1, rect.y0 - 1, rect.x1 + 1, rect.y1 + 1),
            fill=(1, 1, 1),
        )

# Remove o QR estático do template (senão fica por baixo do QR dinâmico)
page.add_redact_annot(QR_RECT, fill=QR_FILL)
page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_PIXELS)

doc.set_metadata(EMPTY_META)
doc.del_xml_metadata()

doc.save(out_pdf, garbage=4, deflate=True, clean=True)
doc.close()

b64 = base64.b64encode(out_pdf.read_bytes()).decode("ascii")
out_ts.write_text(f'export const TEMPLATE_PDF_B64 = "{b64}";\n', encoding="utf-8")
print("OK", out_pdf)
