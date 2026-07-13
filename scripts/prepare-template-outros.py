import base64
from pathlib import Path

import fitz

ROOT = Path(__file__).resolve().parent.parent
src = ROOT / "layout-outros.pdf"
out_pdf = ROOT / "layout-outros-clean.pdf"
out_ts = ROOT / "src" / "lib" / "atestado-template-outros.ts"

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

doc = fitz.open(src)
page = doc[0]

# Logo (topo esquerdo) e QR (topo direito) — coords PyMuPDF (origem no topo)
page.add_redact_annot(fitz.Rect(35, 45, 165, 108), fill=(1, 1, 1))
# Só a área do QR + 4px de margem (fill no tom do fundo #F3F3F3)
page.add_redact_annot(fitz.Rect(494, 37, 562, 105), fill=(243 / 255, 243 / 255, 243 / 255))

# Nome do hospital sob o título
page.add_redact_annot(fitz.Rect(180, 245, 420, 272), fill=(1, 1, 1))

# Corpo do atestado (nome + afastamento)
page.add_redact_annot(fitz.Rect(45, 315, 545, 380), fill=(1, 1, 1))

# CID
page.add_redact_annot(fitz.Rect(45, 400, 520, 440), fill=(1, 1, 1))

# Cidade - UF, data por extenso
page.add_redact_annot(fitz.Rect(45, 490, 350, 515), fill=(1, 1, 1))

page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_PIXELS)

doc.set_metadata(EMPTY_META)
doc.del_xml_metadata()
doc.save(out_pdf, garbage=4, deflate=True, clean=True)
doc.close()

b64 = base64.b64encode(out_pdf.read_bytes()).decode("ascii")
out_ts.write_text(f'export const TEMPLATE_OUTROS_PDF_B64 = "{b64}";\n', encoding="utf-8")
print("OK", out_pdf)
print("b64 length", len(b64))

doc2 = fitz.open(out_pdf)
print("remaining text:")
for block in doc2[0].get_text("blocks"):
    text = block[4].strip().replace("\n", " | ")
    if text:
        print("-", text[:140])
doc2.close()
