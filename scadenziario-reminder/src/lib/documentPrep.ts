// Preparazione nel browser di una foto o di un PDF da far leggere all'AI.
// Le foto vengono ridotte e compresse sul telefono: più veloci da inviare e meno costose da leggere.
// Per l'archivio si salva una seconda copia più definita (2.400 pixel), non la foto originale da diversi MB.
// Le funzioni pure (fitWithin, bytesToBase64, pickAttachment) sono testate in tests/document-prep.test.cjs.

export const AI_MAX_SIDE = 1600;
export const AI_JPEG_QUALITY = 0.82;
export const AI_MAX_PDF_BYTES = 3 * 1024 * 1024;
export const ARCHIVE_MAX_SIDE = 2400;
export const ARCHIVE_JPEG_QUALITY = 0.85;
/** Foto già leggere (es. screenshot) si archiviano così come sono. */
export const KEEP_ORIGINAL_MAX_BYTES = 1.5 * 1024 * 1024;
const IMAGE_ARCHIVE_TYPES = ["image/jpeg", "image/png"];

export type PreparedDocument = {
  media_type: "image/jpeg" | "application/pdf";
  data: string; // base64 da inviare all'AI
  /** File da allegare alla scadenza quando si salva: PDF originale, foto in copia d'archivio (salvo foto già leggere). */
  attachFile: File;
  name: string;
};

/** Dimensioni ridotte mantenendo le proporzioni, con il lato lungo al massimo `max`. */
export function fitWithin(width: number, height: number, max = AI_MAX_SIDE): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 };
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + step)));
  return btoa(bin);
}

export function isPdf(file: { type: string; name: string }) {
  return file.type === "application/pdf" || (!file.type && /\.pdf$/i.test(file.name));
}

/**
 * Foto da archiviare: l'originale solo se è JPG/PNG e già leggera (fino a 1,5 MB),
 * altrimenti la copia d'archivio a 2.400 pixel. Mai la più pesante delle due senza motivo.
 */
export function pickAttachment<T extends { type: string; size: number }>(original: T, archive: T): T {
  const originalOk = IMAGE_ARCHIVE_TYPES.includes(original.type) && original.size > 0;
  if (originalOk && (original.size <= KEEP_ORIGINAL_MAX_BYTES || original.size <= archive.size)) return original;
  return archive;
}

function drawJpeg(source: CanvasImageSource, width: number, height: number, maxSide: number, quality: number): Promise<Blob> {
  const size = fitWithin(width, height, maxSide);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.reject(new Error("Il browser non riesce a preparare la foto."));
  ctx.fillStyle = "#ffffff"; // sfondo bianco per i PNG trasparenti
  ctx.fillRect(0, 0, size.width, size.height);
  ctx.drawImage(source, 0, 0, size.width, size.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Il browser non riesce a preparare la foto."))), "image/jpeg", quality));
}

async function loadBitmap(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      // alcuni browser non accettano le opzioni: si prova con l'elemento immagine
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function prepareDocument(file: File): Promise<PreparedDocument> {
  if (!file.size) throw new Error("Il file è vuoto.");
  if (isPdf(file)) {
    if (file.size > AI_MAX_PDF_BYTES) throw new Error("PDF troppo grande: massimo 3 MB. Prova con una foto della pagina con la scadenza.");
    const data = bytesToBase64(new Uint8Array(await file.arrayBuffer()));
    const attachFile = file.type ? file : new File([file], file.name, { type: "application/pdf" });
    return { media_type: "application/pdf", data, attachFile, name: file.name };
  }
  if (!file.type.startsWith("image/")) throw new Error("Formato non supportato: usa una foto o un PDF.");

  let source: ImageBitmap | HTMLImageElement;
  try {
    source = await loadBitmap(file);
  } catch {
    throw new Error("Questa foto non si riesce ad aprire (forse formato HEIC): scattala dalla fotocamera dell'app o usa JPG/PNG.");
  }
  const w = "naturalWidth" in source ? source.naturalWidth : source.width;
  const h = "naturalHeight" in source ? source.naturalHeight : source.height;
  let forAi: Blob;
  let forArchive: Blob;
  try {
    forAi = await drawJpeg(source, w, h, AI_MAX_SIDE, AI_JPEG_QUALITY);
    forArchive = await drawJpeg(source, w, h, ARCHIVE_MAX_SIDE, ARCHIVE_JPEG_QUALITY);
  } finally {
    if ("close" in source) source.close();
  }
  const baseName = file.name.replace(/\.[^.]+$/, "") || "foto";
  const archive = new File([forArchive], `${baseName}.jpg`, { type: "image/jpeg" });
  return {
    media_type: "image/jpeg",
    data: bytesToBase64(new Uint8Array(await forAi.arrayBuffer())),
    attachFile: pickAttachment(file, archive),
    name: file.name || archive.name,
  };
}

/**
 * Foto in un formato che l'archivio non accetta (HEIC, WEBP…) convertita in JPG nel telefono, a 2.400 pixel.
 * Se il browser non sa aprirla (succede con HEIC su alcuni telefoni) l'errore lo spiega.
 */
export async function convertToJpeg(file: File): Promise<File> {
  let source: ImageBitmap | HTMLImageElement;
  try {
    source = await loadBitmap(file);
  } catch {
    throw new Error(`"${file.name}" non si riesce ad aprire (formato HEIC?): usa il pulsante Fotocamera o salva la foto in JPG.`);
  }
  const w = "naturalWidth" in source ? source.naturalWidth : source.width;
  const h = "naturalHeight" in source ? source.naturalHeight : source.height;
  try {
    const blob = await drawJpeg(source, w, h, ARCHIVE_MAX_SIDE, ARCHIVE_JPEG_QUALITY);
    return new File([blob], `${file.name.replace(/\.[^.]+$/, "") || "foto"}.jpg`, { type: "image/jpeg" });
  } finally {
    if ("close" in source) source.close();
  }
}
