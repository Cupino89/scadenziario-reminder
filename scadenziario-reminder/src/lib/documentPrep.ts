// Preparazione nel browser di una foto o di un PDF da far leggere all'AI.
// Le foto vengono ridotte e compresse sul telefono: più veloci da inviare e meno costose da leggere.
// Le funzioni pure (fitWithin, bytesToBase64, pickAttachment) sono testate in tests/document-prep.test.cjs.

export const AI_MAX_SIDE = 1600;
export const AI_JPEG_QUALITY = 0.82;
export const AI_MAX_PDF_BYTES = 3 * 1024 * 1024;
const ARCHIVE_TYPES = ["application/pdf", "image/jpeg", "image/png"];
const ARCHIVE_MAX_BYTES = 10 * 1024 * 1024;

export type PreparedDocument = {
  media_type: "image/jpeg" | "application/pdf";
  data: string; // base64 da inviare all'AI
  /** File da allegare alla scadenza quando si salva: l'originale se il deposito lo accetta, altrimenti la copia compressa. */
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

/** Allegato da archiviare: l'originale se PDF/JPG/PNG fino a 10 MB, altrimenti la copia compressa. */
export function pickAttachment<T extends { type: string; size: number }>(original: T, compressed: T): T {
  return ARCHIVE_TYPES.includes(original.type) && original.size > 0 && original.size <= ARCHIVE_MAX_BYTES ? original : compressed;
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
  const size = fitWithin(w, h);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Il browser non riesce a preparare la foto.");
  ctx.fillStyle = "#ffffff"; // sfondo bianco per i PNG trasparenti
  ctx.fillRect(0, 0, size.width, size.height);
  ctx.drawImage(source, 0, 0, size.width, size.height);
  if ("close" in source) source.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", AI_JPEG_QUALITY));
  if (!blob) throw new Error("Il browser non riesce a preparare la foto.");
  const baseName = file.name.replace(/\.[^.]+$/, "") || "foto";
  const compressed = new File([blob], `${baseName}.jpg`, { type: "image/jpeg" });
  return {
    media_type: "image/jpeg",
    data: bytesToBase64(new Uint8Array(await blob.arrayBuffer())),
    attachFile: pickAttachment(file, compressed),
    name: file.name || compressed.name,
  };
}
