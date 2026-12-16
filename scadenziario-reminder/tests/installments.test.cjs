// Test dei piani a rate (src/lib/installments.ts).
// Uso:
//   tsc --ignoreConfig src/lib/installments.ts --outDir /tmp/instbuild --module commonjs --target es2017 --lib es2017 --skipLibCheck --strict
//   node tests/installments.test.cjs /tmp/instbuild/installments.js
const assert = require("node:assert/strict");
const m = require(process.argv[2]);

const plan = {
  installments: [
    { number: 1, due_date: "2026-11-30", amount: 100 }, { number: 2, due_date: "2027-02-28", amount: 100 },
    { number: 3, due_date: "2027-05-31", amount: 100 }, { number: 4, due_date: "2027-08-31", amount: 100.5 },
  ],
  single_payment: { due_date: "2026-11-30", amount: 400 },
  total: 400.5,
};

// Rate già scadute non selezionate; quella di oggi sì
assert.deepEqual(m.defaultSelection(plan, "2026-12-16"), [2, 3, 4]);
assert.deepEqual(m.defaultSelection(plan, "2027-02-28"), [2, 3, 4]);
assert.deepEqual(m.defaultSelection(plan, "2028-01-01"), []);

// Titoli
assert.equal(m.installmentTitle("TARI 2027", 2, 4), "TARI 2027 – rata 2 di 4");
assert.equal(m.installmentTitle("TARI 2027 - rata 1 di 4", 3, 4), "TARI 2027 – rata 3 di 4", "non ripete la rata scritta dall'AI");
assert.equal(m.installmentTitle("Avviso TARI Comune (1ª rata)", 1, 3), "Avviso TARI Comune – rata 1 di 3");
assert.equal(m.installmentTitle("F24 rata 2/5", 2, 5), "F24 – rata 2 di 5");
assert.equal(m.installmentTitle("Rata", 1, 2), "Rata – rata 1 di 2", "un titolo fatto solo di 'Rata' non si svuota");
assert.equal(m.installmentTitle("Corso di pittura", 1, 2), "Corso di pittura – rata 1 di 2", "parole normali non vengono tagliate");
assert.ok(m.installmentTitle("x".repeat(200), 12, 12).length <= 120);

// Totale delle rate scelte
assert.equal(m.selectedTotal(plan, [2, 3, 4]), 300.5);
assert.equal(m.selectedTotal(plan, []), null);
assert.equal(m.selectedTotal({ ...plan, installments: [{ number: 1, due_date: "2027-01-01", amount: null }] }, [1]), null);

// Righe da inserire
const rows = m.buildInstallmentRows({
  user_id: "u1", title: "TARI 2027", category: "Tasse", notes: "Codice di pagamento: 123", reminder_days: [14, 3, 1],
  is_active: true, owner_id: "p1", asset_id: "a1",
}, plan, [2, 4]);
assert.equal(rows.length, 2);
assert.deepEqual(rows[0], {
  user_id: "u1", title: "TARI 2027 – rata 2 di 4", category: "Tasse", due_date: "2027-02-28", recurrence: "none",
  recurrence_interval: null, recurrence_unit: null, amount_expected: 100, notes: "Codice di pagamento: 123",
  reminder_days: [14, 3, 1], is_active: true, entity_id: "a1", owner_id: "p1", asset_id: "a1",
});
assert.equal(rows[1].title, "TARI 2027 – rata 4 di 4");
assert.equal(rows[1].amount_expected, 100.5);
const noLinks = m.buildInstallmentRows({ user_id: "u1", title: "X", category: "Altro", notes: null, reminder_days: [], is_active: true, owner_id: null, asset_id: null }, plan, [3]);
assert.equal(noLinks[0].entity_id, null);

console.log("PASS: selezione iniziale, titoli 'rata n di N', totale, righe da inserire");
