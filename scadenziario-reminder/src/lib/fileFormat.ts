// Piccole funzioni pure per mostrare i file allegati. Testate in tests/file-format.test.cjs.

/** Dimensione leggibile in italiano: "820 B", "245 KB", "1,2 MB". */
export function formatSize(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

/** Tipo di file per scegliere l'icona: pdf, immagine o altro. */
export function fileKind(mime: string | null | undefined, name = ""): "pdf" | "image" | "other" {
  if (mime === "application/pdf" || (!mime && /\.pdf$/i.test(name))) return "pdf";
  if (mime?.startsWith("image/") || (!mime && /\.(jpe?g|png|webp)$/i.test(name))) return "image";
  return "other";
}

/** Solo i file trascinati che il deposito accetta (PDF, JPG, PNG), con il conteggio degli scartati. */
export function acceptedFiles<T extends { type: string; name: string }>(files: readonly T[]): { ok: T[]; rejected: number } {
  const ok = files.filter((f) => ["application/pdf", "image/jpeg", "image/png"].includes(f.type) || (!f.type && /\.(pdf|jpe?g|png)$/i.test(f.name)));
  return { ok, rejected: files.length - ok.length };
}
