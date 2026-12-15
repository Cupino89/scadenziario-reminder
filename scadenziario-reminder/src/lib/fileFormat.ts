// Piccole funzioni pure sui file allegati. Testate in tests/file-format.test.cjs.

export const WORD_MIMES = [
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
] as const;
/** Formati che l'archivio accetta (devono coincidere con allowed_mime_types del bucket "receipts"). */
export const ARCHIVE_MIMES = ["application/pdf", "image/jpeg", "image/png", ...WORD_MIMES] as const;

const BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png",
  doc: WORD_MIMES[0], docx: WORD_MIMES[1],
  webp: "image/webp", heic: "image/heic", heif: "image/heif", gif: "image/gif", avif: "image/avif",
};

/** Tipo del file: quello dichiarato dal telefono, oppure ricavato dall'estensione se manca o è generico. */
export function mimeOf(file: { type?: string | null; name?: string }): string {
  const declared = (file.type ?? "").toLowerCase();
  if (declared && declared !== "application/octet-stream") return declared;
  const ext = /\.([a-z0-9]+)$/i.exec(file.name ?? "")?.[1]?.toLowerCase() ?? "";
  return BY_EXTENSION[ext] ?? declared;
}

/** Valore "accept" del pulsante Documento: PDF, più Word se ammesso. */
export function documentAccept(allowWord: boolean): string {
  return allowWord ? "application/pdf,.pdf,application/msword,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx" : "application/pdf,.pdf";
}

/**
 * Cosa fare con un file scelto: "ok" si carica così com'è, "convert" è una foto in un altro formato
 * (HEIC, WEBP…) da convertire in JPG nel telefono, "reject" non è ammesso.
 */
export function classifyFile(file: { type?: string | null; name?: string }, allowWord = true): "ok" | "convert" | "reject" {
  const mime = mimeOf(file);
  if (mime === "application/pdf" || mime === "image/jpeg" || mime === "image/png") return "ok";
  if ((WORD_MIMES as readonly string[]).includes(mime)) return allowWord ? "ok" : "reject";
  if (mime.startsWith("image/") && mime !== "image/svg+xml") return "convert";
  return "reject";
}

/** Dimensione leggibile in italiano: "820 B", "245 KB", "1,2 MB". */
export function formatSize(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

/** Tipo di file per scegliere l'icona: pdf, word, immagine o altro. */
export function fileKind(mime: string | null | undefined, name = ""): "pdf" | "word" | "image" | "other" {
  const m = mimeOf({ type: mime, name });
  if (m === "application/pdf") return "pdf";
  if ((WORD_MIMES as readonly string[]).includes(m)) return "word";
  if (m.startsWith("image/")) return "image";
  return "other";
}

/** Messaggio per i file scartati. */
export function rejectedMessage(names: readonly string[], allowWord = true): string {
  if (!names.length) return "";
  const allowed = allowWord ? "foto, PDF e Word" : "foto e PDF";
  return names.length === 1
    ? `"${names[0]}" non è stato aggiunto: sono ammessi ${allowed}.`
    : `${names.length} file non aggiunti (${names.join(", ")}): sono ammessi ${allowed}.`;
}
