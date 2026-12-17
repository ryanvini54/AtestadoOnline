const STALE_CHUNK_RE =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk [\d]+ failed/i;

const RELOAD_KEY = "meuatestado:stale-chunk-reload";
const PDF_LOAD_TIMEOUT_MS = 15_000;
const PDF_RENDER_TIMEOUT_MS = 15_000;

function promiseWithTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string) {
  let timeoutId: number | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = window.setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timeoutId !== undefined) window.clearTimeout(timeoutId);
  });
}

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
  mimeType: "image/jpeg" | "image/png" = "image/jpeg",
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

  const loadingTask = pdfjs.getDocument({ data: bytes });
  let canvas: HTMLCanvasElement | null = null;
  try {
    const doc = await promiseWithTimeout(
      loadingTask.promise,
      PDF_LOAD_TIMEOUT_MS,
      "A prévia demorou para abrir. Tente novamente.",
    );
    const page = await promiseWithTimeout(
      doc.getPage(1),
      PDF_LOAD_TIMEOUT_MS,
      "A página da prévia demorou para carregar. Tente novamente.",
    );
    const viewport = page.getViewport({ scale });

    canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas não suportado");

    const renderTask = page.render({ canvasContext: ctx, viewport, canvas });
    await promiseWithTimeout(
      renderTask.promise,
      PDF_RENDER_TIMEOUT_MS,
      "A renderização da prévia demorou demais. Tente novamente.",
    );

    try {
      sessionStorage.removeItem(RELOAD_KEY);
    } catch {
      /* ignore */
    }

    return mimeType === "image/png"
      ? canvas.toDataURL("image/png")
      : canvas.toDataURL("image/jpeg", quality);
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    try {
      await loadingTask.destroy();
    } catch (error) {
      console.error("[pdf-preview] falha ao liberar recursos do PDF", error);
    }
  }
}

export function pdfDataUrlToPng(pdfDataUrl: string, scale = 2): Promise<string> {
  return pdfDataUrlToPreviewImage(pdfDataUrl, 1, scale, "image/png");
}
