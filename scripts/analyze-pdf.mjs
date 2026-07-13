import fs from "fs";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const file = process.argv[2] || "pdf-layout-clean.pdf";
const data = new Uint8Array(fs.readFileSync(file));
const pdf = await getDocument({ data }).promise;
const page = await pdf.getPage(1);
const content = await page.getTextContent();
for (const item of content.items) {
  if (!("str" in item) || !item.str.trim()) continue;
  console.log(item.str);
}
