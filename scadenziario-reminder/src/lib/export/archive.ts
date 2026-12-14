// Composizione dell'archivio di esportazione. Funzione pura: riceve i dati e i file già
// scaricati e restituisce le voci dello ZIP, così si può testare senza Supabase.
import type { Attachment, Deadline, DeadlineOccurrence, Entity, Payment } from "../types";
import { amount, itDate, toCsv, type Cell } from "./csv";
import type { ZipEntry } from "./zip";

export type ExportData = {
  deadlines: Deadline[];
  occurrences: DeadlineOccurrence[];
  payments: Payment[];
  attachments: Attachment[];
  entities: Entity[];
  /** File nel deposito delle ricevute non collegati a nessun documento o pagamento. */
  orphanPaths: string[];
};

/** Contenuto dei file scaricati, per percorso nel deposito; un Error se il download è fallito. */
export type FileContents = Map<string, Uint8Array | Error>;

export type ArchiveResult = {
  entries: ZipEntry[];
  fileName: string;
  counts: { deadlines: number; payments: number; documents: number; included: number; orphans: number };
  problems: string[];
};

const STATUS: Record<string, string> = { open: "Da pagare", paid: "Pagata", cancelled: "Annullata", not_applicable: "Non applicabile" };
const OCCURRENCE_STATUS: Record<string, string> = { open: "Aperta", paid: "Pagata", skipped: "Saltata", cancelled: "Annullata" };
const RECURRENCE: Record<string, string> = { none: "Una tantum", monthly: "Mensile", quarterly: "Trimestrale", semiannual: "Semestrale", yearly: "Annuale" };
const UNITS: Record<string, string> = { days: "giorni", weeks: "settimane", months: "mesi", years: "anni" };
const ENTITY_TYPE: Record<string, string> = {
  person: "Persona", property: "Immobile", vehicle: "Veicolo", organization: "Organizzazione", contract: "Contratto", other: "Altro",
};
const DOCUMENT_TYPE: Record<string, string> = {
  receipt: "Ricevuta", invoice: "Fattura", f24: "F24", discharge: "Quietanza", notice: "Avviso di pagamento", certificate: "Attestazione", other: "Altro",
};

const enc = new TextEncoder();

/** Nome valido su Windows, macOS e Android; mantiene accenti ed estensione. */
export function safeName(name: string, max = 80): string {
  const clean = name
    .normalize("NFC")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, "");
  const base = clean || "documento";
  if (base.length <= max) return base;
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 && base.length - dot <= 6 ? base.slice(dot) : "";
  return base.slice(0, max - ext.length).trimEnd() + ext;
}

/** Aggiunge " (2)", " (3)"... prima dell'estensione se il percorso è già usato. */
function unique(path: string, used: Set<string>) {
  let candidate = path;
  const slash = path.lastIndexOf("/");
  const dot = path.lastIndexOf(".");
  const cut = dot > slash ? dot : path.length;
  for (let i = 2; used.has(candidate); i++) candidate = `${path.slice(0, cut)} (${i})${path.slice(cut)}`;
  used.add(candidate);
  return candidate;
}

function recurrenceLabel(d: Deadline) {
  if (d.recurrence === "custom") return `Ogni ${d.recurrence_interval ?? "?"} ${UNITS[d.recurrence_unit ?? ""] ?? d.recurrence_unit ?? ""}`.trim();
  return RECURRENCE[d.recurrence] ?? d.recurrence;
}

function byDateThenTitle<T>(rows: T[], date: (r: T) => string, title: (r: T) => string) {
  return [...rows].sort((a, b) => date(a).localeCompare(date(b)) || title(a).localeCompare(title(b), "it"));
}

export function buildArchive(data: ExportData, files: FileContents, now = new Date()): ArchiveResult {
  const deadlines = new Map(data.deadlines.map((d) => [d.id, d]));
  const occurrences = new Map(data.occurrences.map((o) => [o.id, o]));
  const payments = new Map(data.payments.map((p) => [p.id, p]));
  const entityName = new Map(data.entities.map((e) => [e.id, e.name]));
  const docsByPayment = new Map<string, Attachment[]>();
  const docsByOccurrence = new Map<string, number>();
  for (const a of data.attachments) {
    if (a.payment_id) docsByPayment.set(a.payment_id, [...(docsByPayment.get(a.payment_id) ?? []), a]);
    docsByOccurrence.set(a.occurrence_id, (docsByOccurrence.get(a.occurrence_id) ?? 0) + 1);
  }
  const title = (id: string | null | undefined) => (id && deadlines.get(id)?.title) || "";
  const category = (id: string | null | undefined) => (id && deadlines.get(id)?.category) || "";
  const used = new Set<string>();
  const problems: string[] = [];
  const docEntries: ZipEntry[] = [];

  // --- Documenti: una cartella per scadenza.
  const docPath = new Map<string, string>();
  const docRows: Cell[][] = [];
  let included = 0;
  for (const a of byDateThenTitle(data.attachments, (a) => occurrences.get(a.occurrence_id)?.due_date ?? "", (a) => a.display_name)) {
    const d = deadlines.get(a.deadline_id);
    const occ = occurrences.get(a.occurrence_id);
    const folder = `documenti/${safeName(d?.title ?? "Scadenza", 60)}_${a.deadline_id.slice(0, 8)}`;
    const label = DOCUMENT_TYPE[a.document_type] ?? a.document_type;
    const path = unique(`${folder}/${occ?.due_date ?? "senza-data"}_${safeName(label, 25)}_${safeName(a.display_name)}`, used);
    const content = files.get(a.storage_path);
    let outcome: string;
    if (content instanceof Uint8Array) {
      docEntries.push({ path, data: content, date: new Date(a.created_at) });
      docPath.set(a.id, path);
      included++;
      outcome = "Incluso";
    } else {
      outcome = `Non scaricato: ${content?.message ?? "file mancante"}`;
      problems.push(`${a.display_name} (${d?.title ?? "scadenza sconosciuta"}): ${content?.message ?? "file mancante"}`);
    }
    docRows.push([
      d?.title, d?.category, itDate(occ?.due_date), label, a.display_name, a.description,
      itDate(a.payment_id ? payments.get(a.payment_id)?.paid_at : null),
      a.size_bytes == null ? null : Math.round((a.size_bytes / 1024) * 10) / 10, a.mime_type, itDate(a.created_at),
      docPath.get(a.id) ?? "", outcome, a.id,
    ]);
  }

  // --- File nel deposito non collegati a niente: inclusi a parte, per non perdere nulla.
  let orphansIncluded = 0;
  for (const p of [...data.orphanPaths].sort()) {
    const content = files.get(p);
    const base = p.split("/").pop() ?? p;
    if (content instanceof Uint8Array) {
      docEntries.push({ path: unique(`documenti/non-collegati/${safeName(base)}`, used), data: content });
      orphansIncluded++;
    } else {
      problems.push(`File non collegato ${base}: ${content?.message ?? "file mancante"}`);
    }
  }

  // --- Fogli CSV.
  const sheets: [string, string][] = [];
  sheets.push(["scadenze.csv", toCsv(
    ["Titolo", "Categoria", "Prossima scadenza", "Stato", "Ricorrenza", "Importo previsto", "Preavvisi (giorni prima)",
      "Persona", "Bene", "Collegato a (campo precedente)", "Note", "Nel cestino", "Spostata nel cestino il", "Creata il", "ID"],
    byDateThenTitle(data.deadlines, (d) => d.due_date, (d) => d.title).map((d) => [
      d.title, d.category, itDate(d.due_date), STATUS[(d.deleted_at ? d.status_before_trash : d.status) ?? ""] ?? d.status,
      recurrenceLabel(d), amount(d.amount_expected), (d.reminder_days ?? []).join(", "),
      entityName.get(d.owner_id ?? ""), entityName.get(d.asset_id ?? ""), entityName.get(d.entity_id ?? ""),
      d.notes, !!d.deleted_at, itDate(d.deleted_at), itDate(d.created_at), d.id,
    ]),
  )]);

  const paymentByOccurrence = new Map<string, Payment>();
  for (const p of data.payments) if (p.occurrence_id) paymentByOccurrence.set(p.occurrence_id, p);
  sheets.push(["occorrenze.csv", toCsv(
    ["Scadenza", "Categoria", "Data", "Stato", "Importo previsto", "Pagata il", "Importo pagato", "Documenti", "ID scadenza", "ID occorrenza"],
    byDateThenTitle(data.occurrences, (o) => o.due_date, (o) => title(o.deadline_id)).map((o) => {
      const p = paymentByOccurrence.get(o.id);
      return [title(o.deadline_id), category(o.deadline_id), itDate(o.due_date), OCCURRENCE_STATUS[o.status] ?? o.status,
        amount(o.amount_expected), itDate(p?.paid_at), amount(p?.amount_paid), docsByOccurrence.get(o.id) ?? 0, o.deadline_id, o.id];
    }),
  )]);

  sheets.push(["pagamenti.csv", toCsv(
    ["Scadenza", "Categoria", "Riferito alla scadenza del", "Pagato il", "Importo pagato", "Importo previsto", "Note",
      "Documenti", "File nell'archivio", "ID pagamento", "ID scadenza"],
    byDateThenTitle(data.payments, (p) => p.paid_at, (p) => title(p.deadline_id)).map((p) => {
      const docs = docsByPayment.get(p.id) ?? [];
      return [title(p.deadline_id), category(p.deadline_id),
        itDate((p.occurrence_id && occurrences.get(p.occurrence_id)?.due_date) || p.deadline_due_date_before),
        itDate(p.paid_at), amount(p.amount_paid), amount(p.occurrence_id && occurrences.has(p.occurrence_id) ? occurrences.get(p.occurrence_id)?.amount_expected : deadlines.get(p.deadline_id)?.amount_expected),
        p.note, docs.map((a) => a.display_name).join(" | "), docs.map((a) => docPath.get(a.id) ?? "").filter(Boolean).join(" | "),
        p.id, p.deadline_id];
    }),
  )]);

  sheets.push(["documenti.csv", toCsv(
    ["Scadenza", "Categoria", "Riferito alla scadenza del", "Tipo", "Nome", "Descrizione", "Pagamento del", "Dimensione (KB)",
      "Formato", "Caricato il", "File nell'archivio", "Esito", "ID"],
    docRows,
  )]);

  const linked = new Map<string, number>();
  for (const d of data.deadlines) for (const id of new Set([d.owner_id, d.asset_id, d.entity_id])) if (id) linked.set(id, (linked.get(id) ?? 0) + 1);
  sheets.push(["persone-e-beni.csv", toCsv(
    ["Nome", "Tipo", "Descrizione", "Scadenze collegate", "ID"],
    [...data.entities].sort((a, b) => a.name.localeCompare(b.name, "it"))
      .map((e) => [e.name, ENTITY_TYPE[e.entity_type] ?? e.entity_type, e.description, linked.get(e.id) ?? 0, e.id]),
  )]);

  // Riepilogo: pagamenti per anno e categoria.
  const summary = new Map<string, { year: string; category: string; count: number; total: number; missing: number }>();
  for (const p of data.payments) {
    const year = p.paid_at.slice(0, 4);
    const cat = category(p.deadline_id) || "Senza categoria";
    const key = `${year}\u0000${cat}`;
    const row = summary.get(key) ?? { year, category: cat, count: 0, total: 0, missing: 0 };
    row.count++;
    const value = amount(p.amount_paid);
    if (value === null) row.missing++;
    else row.total = Math.round((row.total + value) * 100) / 100;
    summary.set(key, row);
  }
  sheets.push(["riepilogo.csv", toCsv(
    ["Anno", "Categoria", "Pagamenti", "Totale pagato", "Pagamenti senza importo"],
    [...summary.values()].sort((a, b) => b.year.localeCompare(a.year) || a.category.localeCompare(b.category, "it"))
      .map((r) => [r.year, r.category, r.count, r.total, r.missing]),
  )]);


  // --- Dati completi in JSON, per un eventuale ripristino.
  const json = {
    formato: "scadenziario-esportazione",
    versione: 1,
    esportato_il: now.toISOString(),
    tabelle: {
      deadlines: data.deadlines,
      deadline_occurrences: data.occurrences,
      payments: data.payments,
      attachments: data.attachments.map((a) => ({ ...a, file_nell_archivio: docPath.get(a.id) ?? null })),
      entities: data.entities,
    },
    file_non_collegati: data.orphanPaths,
  };
  const jsonEntry: ZipEntry = { path: "dati-completi.json", data: enc.encode(JSON.stringify(json, null, 2)), date: now };

  // --- LEGGIMI.
  const stamp = itDate(now.toISOString());
  const trashed = data.deadlines.filter((d) => d.deleted_at).length;
  const readme = [
    "SCADENZIARIO — ESPORTAZIONE COMPLETA",
    `Creata il ${stamp} (ora italiana).`,
    "",
    "CONTENUTO",
    `- scadenze.csv: ${data.deadlines.length} scadenze${trashed ? `, di cui ${trashed} nel cestino (colonna "Nel cestino")` : ""}.`,
    `- occorrenze.csv: ${data.occurrences.length} occorrenze, cioè ogni singola data di una scadenza ricorrente.`,
    `- pagamenti.csv: ${data.payments.length} pagamenti, con i documenti collegati.`,
    `- documenti.csv: elenco dei ${data.attachments.length} documenti, con il percorso del file in questo archivio.`,
    `- persone-e-beni.csv: ${data.entities.length} persone e beni.`,
    "- riepilogo.csv: totale pagato per anno e categoria.",
    "- dati-completi.json: tutti i dati in formato tecnico, utile per un ripristino.",
    `- documenti/: ${included} file, una cartella per scadenza; il nome inizia con la data della scadenza a cui si riferisce.`,
    ...(orphansIncluded ? [`- documenti/non-collegati/: ${orphansIncluded} file presenti nel deposito ma non collegati a nessuna scadenza (es. caricamenti interrotti).`] : []),
    "",
    "COME APRIRE I FOGLI",
    "Doppio clic su un file .csv: Excel in italiano lo apre già diviso in colonne, con importi e date riconosciuti.",
    "Separatore punto e virgola, virgola decimale, date gg/mm/aaaa, codifica UTF-8.",
    "",
    ...(problems.length
      ? ["ATTENZIONE: ALCUNI FILE NON SONO STATI SCARICATI", ...problems.map((p) => `- ${p}`), "Ripeti l'esportazione più tardi per includerli.", ""]
      : ["Tutti i documenti sono stati inclusi.", ""]),
  ].join("\r\n");
  const entries: ZipEntry[] = [
    { path: "LEGGIMI.txt", data: enc.encode("\uFEFF" + readme), date: now },
    ...sheets.map(([name, text]) => ({ path: name, data: enc.encode(text), date: now })),
    jsonEntry,
    ...docEntries,
  ];

  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return {
    entries,
    fileName: `Scadenziario-esportazione-${day}.zip`,
    counts: { deadlines: data.deadlines.length, payments: data.payments.length, documents: data.attachments.length, included, orphans: orphansIncluded },
    problems,
  };
}
