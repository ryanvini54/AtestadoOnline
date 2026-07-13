const STALE_CHUNK_RE =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk [\d]+ failed/i;

const RELOAD_KEY = "meuatestado:stale-chunk-reload";

function reloadOnceForStaleChunk(err: unknown): never {
  const msg = err instanceof Error ? err.message : String(err);
  if (typeof window !== "undefined" && STALE_CHUNK_RE.test(msg)) {
    try {
      if (!sessionStorage.getItem(RELOAD_KEY)) {
        sessionStorage.setItem(RELOAD_KEY, "1");
        window.location.reload();
        // Suspend until reload; caller shouldn't continue.
        throw new Error("Recarregando versão atualizada…");
      }
    } catch {
      /* sessionStorage bloqueado */
    }
    throw new Error(
      "Versão antiga em cache. Atualize a página com Ctrl+Shift+R (ou limpe o cache) e tente de novo.",
    );
  }
  throw err instanceof Error ? err : new Error(String(err));
}

export async function pdfDataUrlToPreviewImage(
  pdfDataUrl: string,
  quality = 0.4,
  scale = 1.1,
): Promise<string> {
  let pdfjs: typeof import("pdfjs-dist");
  try {
    pdfjs = await import("pdfjs-dist");
  } catch (e) {
    reloadOnceForStaleChunk(e);
  }

  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url,
  ).toString();

  const base64 = pdfDataUrl.includes(",") ? pdfDataUrl.split(",")[1] : pdfDataUrl;
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

  const doc = await pdfjs.getDocument({ data: bytes }).promise;
  const page = await doc.getPage(1);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas não suportado");

  await page.render({ canvasContext: ctx, viewport, canvas }).promise;

  try {
    sessionStorage.removeItem(RELOAD_KEY);
  } catch {
    /* ignore */
  }

  return canvas.toDataURL("image/jpeg", quality);
}
