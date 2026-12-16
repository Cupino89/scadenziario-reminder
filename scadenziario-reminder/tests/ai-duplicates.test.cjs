// Test del controllo doppioni della proposta AI (src/lib/aiDraft.ts).
// Uso:
//   npx tsc --ignoreConfig src/lib/aiDraft.ts --outDir /tmp/adbuild --module commonjs --target es2017 --lib es2017 --skipLibCheck
//   node tests/ai-duplicates.test.cjs /tmp/adbuild/aiDraft.js
const assert = require("node:assert/strict");
const a = require(process.argv[2]);

assert.deepEqual(a.titleWords("Assicurazione dell'Auto (RC)"), ["assicurazione", "auto", "rc"]);
assert.deepEqual(a.titleWords("Tassa sui rifiuti – TARI è"), ["tassa", "rifiuti", "tari"]);
assert.deepEqual(a.titleWords("Revisione nell'officina dell'auto"), ["revisione", "officina", "auto"]);

const draft = {
  title: "Assicurazione auto", category: "Assicurazioni", due_date: "2027-09-15", recurrence: "yearly",
  recurrence_interval: null, recurrence_unit: null, amount_expected: 650, reminder_days: [30, 3],
  owner_id: null, asset_id: "v-1", notes: null,
};
const existing = [
  { id: "1", title: "Assicurazione Auto", category: "Assicurazioni", due_date: "2026-09-15", owner_id: null, asset_id: "v-1" },
  { id: "2", title: "RC auto famiglia", category: "Assicurazioni", due_date: "2027-09-12", owner_id: null, asset_id: "v-1" },
  { id: "3", title: "Bollo auto", category: "Auto", due_date: "2027-09-15", owner_id: null, asset_id: "v-1" },
  { id: "4", title: "Assicurazione casa", category: "Assicurazioni", due_date: "2027-03-01", owner_id: null, asset_id: null },
  { id: "5", title: "IMU", category: "Tasse", due_date: "2027-06-16", owner_id: null, asset_id: null },
];
const found = a.findPossibleDuplicates(draft, existing);
assert.deepEqual(found.map((d) => d.id), ["1", "2"]);
assert.equal(found[0].reason, "titolo simile");
assert.equal(found[1].reason, "stessa categoria e collegamento, data vicina");
assert.ok(!found.some((d) => d.id === "4"), "Assicurazione casa non è un doppione di Assicurazione auto");
assert.ok(!found.some((d) => d.id === "3"), "stesso bene e data ma categoria diversa: non è un doppione");
assert.ok(!found.some((d) => d.id === "5"));

assert.deepEqual(a.findPossibleDuplicates({ ...draft, title: "Canone RAI", asset_id: null }, existing), []);
assert.deepEqual(a.findPossibleDuplicates({ ...draft, due_date: null, title: "Polizza vita" }, existing), [], "senza data nessun confronto per data");
assert.equal(a.findPossibleDuplicates(draft, Array.from({ length: 10 }, (_, i) => ({ ...existing[0], id: String(i) }))).length, 3);

// Stesso importo con data vicina (una bolletta già inserita a mano con un altro titolo).
const bill = { ...draft, title: "Bolletta luce novembre", category: "Utenze", due_date: "2026-12-28", amount_expected: 81.4, asset_id: null };
const manual = [
  { id: "m1", title: "Enel", category: "Utenze", due_date: "2026-12-27", owner_id: null, asset_id: null, amount_expected: "81.40" },
  { id: "m2", title: "Gas", category: "Utenze", due_date: "2026-12-28", owner_id: null, asset_id: null, amount_expected: 55 },
  { id: "m3", title: "Enel", category: "Utenze", due_date: "2027-02-27", owner_id: null, asset_id: null, amount_expected: 81.4 },
  { id: "m4", title: "Enel", category: "Utenze", due_date: "2026-12-27", owner_id: null, asset_id: null, amount_expected: null },
];
assert.deepEqual(a.findPossibleDuplicates(bill, manual).map((d) => [d.id, d.reason]), [["m1", "stesso importo, data vicina"]]);
assert.deepEqual(a.findPossibleDuplicates({ ...bill, amount_expected: null }, manual), [], "senza importo nessun confronto per importo");

// Tipo di allegato.
assert.equal(a.attachmentTypeFor("bolletta"), "invoice");
assert.equal(a.attachmentTypeFor("f24"), "f24");
for (const t of ["avviso_pagamento", "tari", "multa"]) assert.equal(a.attachmentTypeFor(t), "notice");
for (const t of ["polizza", "altro", null, undefined, "sconosciuto"]) assert.equal(a.attachmentTypeFor(t), "other");

// Piano a rate: il controllo vale per ogni rata, senza ripetere la stessa scadenza
{
  const existing = [
    { id: "r2", title: "Bolletta gas", category: "Utenze", due_date: "2027-06-29", amount_expected: 80, owner_id: null, asset_id: null },
    { id: "r3", title: "Bolletta luce", category: "Utenze", due_date: "2027-09-30", amount_expected: 80, owner_id: null, asset_id: null },
    { id: "far", title: "Spesa varia", category: "Altro", due_date: "2027-01-10", amount_expected: 80, owner_id: null, asset_id: null },
  ];
  const draft = { title: "Tassa rifiuti 2027", category: "Tasse", due_date: "2027-03-31", recurrence: "none", recurrence_interval: null,
    recurrence_unit: null, amount_expected: 80, reminder_days: [], owner_id: null, asset_id: null, notes: null };
  const rates = [{ due_date: "2027-03-31", amount: 80 }, { due_date: "2027-06-30", amount: 80 }, { due_date: "2027-09-30", amount: 80 }];
  assert.deepEqual(a.findPossibleDuplicates(draft, existing).map((d) => d.id), [], "con la sola prima rata non vede niente");
  assert.deepEqual(a.findPlanDuplicates(draft, rates, existing).map((d) => d.id), ["r2", "r3"], "rata 2 e rata 3 trovano il loro possibile doppione");
  const titled = [{ id: "t", title: "Tassa rifiuti 2027 – rata 1 di 3", category: "Tasse", due_date: "2027-03-31", amount_expected: 80, owner_id: null, asset_id: null }];
  assert.deepEqual(a.findPlanDuplicates(draft, rates, titled).map((d) => d.id), ["t"], "un piano già creato compare una volta sola");
}

console.log("PASS: parole del titolo, titoli simili, stessa categoria e bene con data vicina, stesso importo, esclusioni, massimo 3, tipo di allegato, doppioni su ogni rata");
