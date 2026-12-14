import { supabase } from "./supabase";
import type { Attachment, Deadline, DeadlineOccurrence, Entity, Payment } from "./types";
import { buildArchive, type ArchiveResult, type ExportData, type FileContents } from "./export/archive";
import { createZip } from "./export/zip";

// Esportazione completa: legge tutti i dati dell'utente collegato (le regole RLS limitano
// già tutto ai suoi dati), scarica i documenti dal deposito privato e crea lo ZIP nel browser.

export type ExportProgress = { phase: "dati" | "documenti" | "archivio"; done: number; total: number };

const PAGE = 1000;
const BUCKET = "receipts";

async function fetchAll<T>(table: string, order: string): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from(table).select("*").order(order).order("id").range(from, from + PAGE - 1);
    if (error) throw new Error(`Lettura di ${table} non riuscita: ${error.message}`);
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) return rows;
  }
}

/** Tutti i file nella cartella dell'utente nel deposito (due livelli: utente/scadenza/file). */
async function listStoredFiles(userId: string): Promise<string[]> {
  const list = async (prefix: string) => {
    const out: { name: string; id: string | null }[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await supabase.storage.from(BUCKET).list(prefix, { limit: PAGE, offset });
      if (error) throw new Error(`Elenco dei documenti non riuscito: ${error.message}`);
      out.push(...(data ?? []));
      if (!data || data.length < PAGE) return out;
    }
  };
  const paths: string[] = [];
  for (const item of await list(userId)) {
    if (item.name === ".emptyFolderPlaceholder") continue;
    if (item.id) {
      paths.push(`${userId}/${item.name}`);
      continue;
    }
    for (const file of await list(`${userId}/${item.name}`)) {
      if (file.id && file.name !== ".emptyFolderPlaceholder") paths.push(`${userId}/${item.name}/${file.name}`);
    }
  }
  return paths;
}

export async function createFullExport(onProgress: (p: ExportProgress) => void = () => {}): Promise<ArchiveResult & { blob: Blob }> {
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) throw new Error("Sessione scaduta: accedi di nuovo.");

  onProgress({ phase: "dati", done: 0, total: 5 });
  const deadlines = await fetchAll<Deadline>("deadlines", "due_date");
  onProgress({ phase: "dati", done: 1, total: 5 });
  const occurrences = await fetchAll<DeadlineOccurrence>("deadline_occurrences", "due_date");
  onProgress({ phase: "dati", done: 2, total: 5 });
  const payments = await fetchAll<Payment>("payments", "paid_at");
  onProgress({ phase: "dati", done: 3, total: 5 });
  const attachments = await fetchAll<Attachment>("attachments", "created_at");
  onProgress({ phase: "dati", done: 4, total: 5 });
  const entities = await fetchAll<Entity>("entities", "name");
  onProgress({ phase: "dati", done: 5, total: 5 });

  const known = new Set<string>([
    ...attachments.map((a) => a.storage_path),
    ...payments.map((p) => p.receipt_path).filter((p): p is string => !!p),
  ]);
  const orphanPaths = (await listStoredFiles(auth.user.id)).filter((p) => !known.has(p));

  const toDownload = [...attachments.map((a) => a.storage_path), ...orphanPaths];
  const files: FileContents = new Map();
  let done = 0;
  onProgress({ phase: "documenti", done, total: toDownload.length });
  for (const path of toDownload) {
    const { data, error } = await supabase.storage.from(BUCKET).download(path);
    files.set(path, error || !data ? new Error(error?.message ?? "file mancante") : new Uint8Array(await data.arrayBuffer()));
    onProgress({ phase: "documenti", done: ++done, total: toDownload.length });
  }

  onProgress({ phase: "archivio", done: 0, total: 1 });
  const data: ExportData = { deadlines, occurrences, payments, attachments, entities, orphanPaths };
  const result = buildArchive(data, files);
  const zip = createZip(result.entries);
  onProgress({ phase: "archivio", done: 1, total: 1 });
  // Copia in un Uint8Array su ArrayBuffer semplice, come richiesto dai tipi di Blob in TypeScript 5.9.
  return { ...result, blob: new Blob([new Uint8Array(zip)], { type: "application/zip" }) };
}

export function saveFile(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
