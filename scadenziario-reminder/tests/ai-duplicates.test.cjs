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

console.log("PASS: parole del titolo, titoli simili, stessa categoria e bene con data vicina, esclusioni, massimo 3");
