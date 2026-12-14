// Controllo del documento ricevuto (foto o PDF) prima di inviarlo all'AI.
// Non ci si fida del tipo dichiarato dal browser: si controllano i primi byte del file.
// Codice puro: gira in Deno e in Node.

export const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export type AcceptedType = (typeof ACCEPTED_TYPES)[number];

/** Limiti: le foto arrivano già ridotte dal telefono (di solito meno di 1 MB). */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_PDF_BYTES = 3 * 1024 * 1024;
export const MAX_PDF_PAGES = 5;

export type CheckedDocument = { kind: "image" | "pdf"; mediaType: AcceptedType; base64: string; bytes: number; pages: number | null };
export type DocumentCheck = { ok: true; doc: CheckedDocument } | { ok: false; status: number; error: string };

function decodeBase64(b64: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 !== 0) return null;
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function startsWith(bytes: Uint8Array, sig: number[], offset = 0) {
  return sig.every((b, i) => bytes[offset + i] === b);
}

/** Tipo reale dai primi byte (firma del file). */
export function sniffType(bytes: Uint8Array): AcceptedType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf";
  return null;
}

/**
 * Pagine di un PDF contando gli oggetti "/Type /Page". È una stima: nei PDF che comprimono
 * gli oggetti le pagine possono non essere visibili (risultato 0). In quel caso valgono solo
 * il limite di dimensione e quello sulla risposta dell'AI.
 */
export function countPdfPages(bytes: Uint8Array): number {
  let text = "";
  // Blocchi piccoli: passare troppi argomenti in una volta può esaurire lo stack.
  const step = 8192;
  for (let i = 0; i < bytes.length; i += step) text += String.fromCharCode(...bytes.subarray(i, i + step));
  return (text.match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
}

export function checkDocument(input: unknown): DocumentCheck {
  if (!input || typeof input !== "object") return { ok: false, status: 400, error: "Documento mancante." };
  const { media_type, data } = input as { media_type?: unknown; data?: unknown };
  if (typeof media_type !== "string" || !(ACCEPTED_TYPES as readonly string[]).includes(media_type)) {
    return { ok: false, status: 415, error: "Formato non supportato: usa una foto (JPG, PNG) o un PDF." };
  }
  if (typeof data !== "string" || data.length === 0) return { ok: false, status: 400, error: "Documento vuoto." };
  // Controllo sulla lunghezza prima di decodificare: niente lavoro inutile su file enormi.
  const limit = media_type === "application/pdf" ? MAX_PDF_BYTES : MAX_IMAGE_BYTES;
  if (Math.floor((data.length * 3) / 4) > limit + 3) {
    return { ok: false, status: 413, error: media_type === "application/pdf" ? "PDF troppo grande (massimo 3 MB)." : "Foto troppo grande (massimo 5 MB)." };
  }
  const bytes = decodeBase64(data);
  if (!bytes || bytes.length === 0) return { ok: false, status: 400, error: "Documento non leggibile." };
  const real = sniffType(bytes);
  if (real !== media_type) return { ok: false, status: 415, error: "Il file non è del tipo dichiarato: usa una foto o un PDF." };
  let pages: number | null = null;
  if (real === "application/pdf") {
    pages = countPdfPages(bytes);
    if (pages > MAX_PDF_PAGES) return { ok: false, status: 413, error: `PDF troppo lungo: al massimo ${MAX_PDF_PAGES} pagine.` };
  }
  return { ok: true, doc: { kind: real === "application/pdf" ? "pdf" : "image", mediaType: real, base64: data, bytes: bytes.length, pages } };
}
