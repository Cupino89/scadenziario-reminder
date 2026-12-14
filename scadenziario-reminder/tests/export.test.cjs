// Test dell'esportazione (src/lib/export). Compila i moduli in CommonJS e li prova con dati finti;
// lo ZIP prodotto viene poi verificato con un lettore indipendente (zipfile di Python).
// Uso:
//   npx tsc --ignoreConfig src/lib/export/*.ts src/lib/types.ts --outDir /tmp/exbuild --module commonjs --target es2020 --skipLibCheck
//   node tests/export.test.cjs /tmp/exbuild
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const dir = process.argv[2];
const { createZip, crc32 } = require(path.join(dir, "export/zip.js"));
const { cell, toCsv, itDate } = require(path.join(dir, "export/csv.js"));
const { buildArchive, safeName } = require(path.join(dir, "export/archive.js"));

// --- CSV
assert.equal(cell(1234.5), "1234,5");
assert.equal(cell(true), "Sì");
assert.equal(cell(null), "");
assert.equal(cell('Nota; con "virgolette"'), '"Nota; con ""virgolette"""');
assert.equal(cell("=HYPERLINK(\"x\")"), "\"'=HYPERLINK(\"\"x\"\")\"");
assert.equal(cell("+39 333"), "'+39 333");
assert.equal(itDate("2026-12-28"), "28/12/2026");
assert.equal(itDate("2026-07-01T08:05:00Z"), "01/07/2026 10:05"); // ora legale
assert.equal(itDate("2026-12-14T09:05:00Z"), "14/12/2026 10:05"); // ora solare
assert.ok(toCsv(["A"], [["x"]]).startsWith("﻿A\r\nx\r\n"));
assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926); // valore di controllo standard CRC-32

// --- Nomi dei file
assert.equal(safeName('Assicurazione/RC: auto*?'), "Assicurazione_RC_ auto__");
assert.equal(safeName("  ..  "), "documento");
assert.equal(safeName("a".repeat(100) + ".pdf").length, 80);
assert.ok(safeName("a".repeat(100) + ".pdf").endsWith(".pdf"));

// --- Archivio con dati finti
const U = "00000000-0000-0000-0000-000000000001";
const ts = "2026-03-01T10:00:00Z";
const dl = (id, title, extra = {}) => ({
  id, user_id: U, title, category: "Casa", due_date: "2026-12-28", recurrence: "yearly", recurrence_interval: null,
  recurrence_unit: null, amount_expected: 250.5, notes: null, reminder_days: [14, 3, 1], is_active: true, status: "open",
  created_at: ts, entity_id: null, owner_id: "e1", asset_id: "e2", deleted_at: null, status_before_trash: null, ...extra,
});
const data = {
  deadlines: [
    dl("d1111111-aaaa", "IMU casa", { notes: '=SOMMA(A1); "nota"\nseconda riga' }),
    dl("d2222222-bbbb", "Assicurazione/RC: auto è", { category: "Assicurazioni", recurrence: "custom", recurrence_interval: 6, recurrence_unit: "months", amount_expected: null }),
    dl("d3333333-cccc", "Vecchia scadenza", { status: "cancelled", is_active: false, deleted_at: "2026-11-01T09:00:00Z", status_before_trash: "open" }),
  ],
  occurrences: [
    { id: "o1", deadline_id: "d1111111-aaaa", due_date: "2025-12-16", status: "paid", amount_expected: 240, created_at: ts, updated_at: ts },
    { id: "o2", deadline_id: "d1111111-aaaa", due_date: "2026-12-16", status: "open", amount_expected: 250.5, created_at: ts, updated_at: ts },
    { id: "o3", deadline_id: "d2222222-bbbb", due_date: "2026-06-30", status: "paid", amount_expected: null, created_at: ts, updated_at: ts },
  ],
  payments: [
    { id: "p1", deadline_id: "d1111111-aaaa", occurrence_id: "o1", generated_occurrence_id: "o2", paid_at: "2025-12-10", amount_paid: 248.0, note: null, receipt_path: null, deadline_due_date_before: "2025-12-16", deadline_status_before: "open", created_at: ts, updated_at: ts },
    { id: "p2", deadline_id: "d2222222-bbbb", occurrence_id: "o3", generated_occurrence_id: null, paid_at: "2026-06-20", amount_paid: 1234.56, note: "Rata 1", receipt_path: null, deadline_due_date_before: "2026-06-30", deadline_status_before: "open", created_at: ts, updated_at: ts },
    { id: "p3", deadline_id: "d2222222-bbbb", occurrence_id: null, generated_occurrence_id: null, paid_at: "2026-07-01", amount_paid: null, note: null, receipt_path: null, deadline_due_date_before: "2026-07-01", deadline_status_before: "open", created_at: ts, updated_at: ts },
  ],
  attachments: [
    { id: "a1", user_id: U, deadline_id: "d1111111-aaaa", occurrence_id: "o1", payment_id: "p1", storage_path: `${U}/d1/r1.pdf`, display_name: "ricevuta.pdf", document_type: "receipt", description: null, mime_type: "application/pdf", size_bytes: 2048, created_at: ts, updated_at: ts },
    { id: "a2", user_id: U, deadline_id: "d1111111-aaaa", occurrence_id: "o1", payment_id: "p1", storage_path: `${U}/d1/r2.pdf`, display_name: "ricevuta.pdf", document_type: "receipt", description: "copia", mime_type: "application/pdf", size_bytes: 1024, created_at: ts, updated_at: ts },
    { id: "a3", user_id: U, deadline_id: "d2222222-bbbb", occurrence_id: "o3", payment_id: "p2", storage_path: `${U}/d2/q.jpg`, display_name: "quietanza.jpg", document_type: "discharge", description: null, mime_type: "image/jpeg", size_bytes: 3000, created_at: ts, updated_at: ts },
    { id: "a4", user_id: U, deadline_id: "d2222222-bbbb", occurrence_id: "o3", payment_id: null, storage_path: `${U}/d2/persa.pdf`, display_name: "polizza.pdf", document_type: "certificate", description: null, mime_type: "application/pdf", size_bytes: 500, created_at: ts, updated_at: ts },
  ],
  entities: [
    { id: "e1", user_id: U, name: "Persona A", entity_type: "person", description: null, created_at: ts, updated_at: ts },
    { id: "e2", user_id: U, name: "Casa", entity_type: "property", description: "Abitazione", created_at: ts, updated_at: ts },
  ],
  orphanPaths: [`${U}/d9/caricamento-interrotto.pdf`],
};
const bytes = (s) => new TextEncoder().encode(s);
const files = new Map([
  [`${U}/d1/r1.pdf`, bytes("%PDF-1 uno")],
  [`${U}/d1/r2.pdf`, bytes("%PDF-1 due")],
  [`${U}/d2/q.jpg`, bytes("JPEGDATA")],
  [`${U}/d2/persa.pdf`, new Error("Object not found")],
  [`${U}/d9/caricamento-interrotto.pdf`, bytes("%PDF orfano")],
]);
const now = new Date("2026-12-14T09:30:00Z");
const res = buildArchive(data, files, now);

assert.equal(res.fileName, "Scadenziario-esportazione-2026-12-14.zip");
assert.deepEqual(res.counts, { deadlines: 3, payments: 3, documents: 4, included: 3, orphans: 1 });
assert.equal(res.problems.length, 1);
assert.match(res.problems[0], /polizza\.pdf.*Object not found/);
const names = res.entries.map((e) => e.path);
assert.deepEqual(names.slice(0, 9), [
  "LEGGIMI.txt", "scadenze.csv", "occorrenze.csv", "pagamenti.csv", "documenti.csv", "persone-e-beni.csv", "riepilogo.csv",
  "dati-completi.json", "documenti/IMU casa_d1111111/2025-12-16_Ricevuta_ricevuta.pdf",
]);
assert.ok(names.includes("documenti/IMU casa_d1111111/2025-12-16_Ricevuta_ricevuta (2).pdf"), "nomi uguali resi unici");
assert.ok(names.includes("documenti/Assicurazione_RC_ auto è_d2222222/2026-06-30_Quietanza_quietanza.jpg"));
assert.ok(names.includes("documenti/non-collegati/caricamento-interrotto.pdf"));
assert.ok(!names.some((n) => n.includes("polizza")), "il file non scaricato non entra nello ZIP");

// --- ZIP letto da un lettore indipendente (Python zipfile): integrità, nomi UTF-8, contenuti, CSV.
const zip = createZip(res.entries);
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "export-")), res.fileName);
fs.writeFileSync(out, zip);
const check = `
import csv, io, json, sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None, "CRC non valido"
names = z.namelist()
assert "documenti/Assicurazione_RC_ auto è_d2222222/2026-06-30_Quietanza_quietanza.jpg" in names
assert z.read("documenti/IMU casa_d1111111/2025-12-16_Ricevuta_ricevuta (2).pdf") == b"%PDF-1 due"
def sheet(n):
    raw = z.read(n)
    assert raw.startswith(b"\\xef\\xbb\\xbf"), n + " senza BOM"
    return list(csv.reader(io.StringIO(raw.decode("utf-8-sig"), newline=""), delimiter=";"))
s = sheet("scadenze.csv")
assert s[0][:3] == ["Titolo", "Categoria", "Prossima scadenza"], s[0]
imu = next(r for r in s if r[0] == "IMU casa")
assert imu[2] == "28/12/2026" and imu[3] == "Da pagare" and imu[4] == "Annuale" and imu[5] == "250,5", imu
assert imu[7] == "Persona A" and imu[8] == "Casa", imu
assert imu[10] == "'=SOMMA(A1); \\"nota\\"\\nseconda riga", repr(imu[10])
ass = next(r for r in s if r[0].startswith("Assicurazione"))
assert ass[4] == "Ogni 6 mesi" and ass[5] == "", ass
old = next(r for r in s if r[0] == "Vecchia scadenza")
assert old[3] == "Da pagare" and old[11] == "Sì" and old[12] == "01/11/2026 10:00", old
p = sheet("pagamenti.csv")
p2 = next(r for r in p if r[3] == "20/06/2026")
assert p2[4] == "1234,56" and p2[7] == "quietanza.jpg" and p2[8].endswith("quietanza.jpg"), p2
# Il previsto del pagamento è quello congelato sull'occorrenza (240), non quello attuale della scadenza (250,5).
p1 = next(r for r in p if r[3] == "10/12/2025")
assert p1[4] == "248" and p1[5] == "240", p1
o = sheet("occorrenze.csv")
assert o[0][4] == "Importo previsto", o[0]
o1 = next(r for r in o if r[2] == "16/12/2025")
assert o1[4] == "240" and o1[6] == "248", o1
d = sheet("documenti.csv")
lost = next(r for r in d if r[4] == "polizza.pdf")
assert lost[10] == "" and lost[11].startswith("Non scaricato"), lost
r = sheet("riepilogo.csv")
assert r[1] == ["2026", "Assicurazioni", "2", "1234,56", "1"], r
assert r[2] == ["2025", "Casa", "1", "248", "0"], r
j = json.loads(z.read("dati-completi.json"))
assert j["versione"] == 1 and len(j["tabelle"]["deadlines"]) == 3
assert next(a for a in j["tabelle"]["attachments"] if a["id"] == "a4")["file_nell_archivio"] is None
readme = z.read("LEGGIMI.txt").decode("utf-8-sig")
assert "ATTENZIONE" in readme and "polizza.pdf" in readme and "non-collegati" in readme
print("zipfile OK:", len(names), "voci")
`;
const py = execFileSync("python3", ["-I", "-c", check, out], { encoding: "utf8" });
process.stdout.write(py);

// --- Archivio vuoto: nessun errore, LEGGIMI senza avvisi.
const empty = buildArchive({ deadlines: [], occurrences: [], payments: [], attachments: [], entities: [], orphanPaths: [] }, new Map(), now);
assert.equal(empty.problems.length, 0);
createZip(empty.entries);

// --- Percorsi duplicati rifiutati dallo scrittore ZIP.
assert.throws(() => createZip([{ path: "a", data: new Uint8Array() }, { path: "a", data: new Uint8Array() }]));

console.log("PASS: CSV per Excel, protezione formule, nomi file, cartelle per scadenza, duplicati, file mancanti e non collegati, riepilogo, JSON, ZIP valido");
