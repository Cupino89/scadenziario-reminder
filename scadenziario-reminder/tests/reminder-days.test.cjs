// Test della scelta dei giorni di promemoria (src/lib/reminderDays.ts).
// Uso:
//   npx tsc --ignoreConfig src/lib/reminderDays.ts --outDir /tmp/rdbuild --module commonjs --target es2017 --lib es2017 --skipLibCheck
//   node tests/reminder-days.test.cjs /tmp/rdbuild/reminderDays.js
const assert = require("node:assert/strict");
const r = require(process.argv[2]);

assert.deepEqual([...r.REMINDER_PRESETS], [90, 60, 30, 14, 7, 3, 1, 0]);

// Pulizia: interi 0–365, niente doppioni, ordine decrescente, massimo 10.
assert.deepEqual(r.normalizeReminderDays([1, 14, 3, 14]), [14, 3, 1]);
assert.deepEqual(r.normalizeReminderDays([0]), [0], "il giorno stesso resta solo se scelto");
assert.deepEqual(r.normalizeReminderDays([]), [], "nessun promemoria resta nessuno: non diventa il giorno stesso");
assert.deepEqual(r.normalizeReminderDays([-5, 1000, 2.5, NaN, "3", null, 7]), [7]);
assert.deepEqual(r.normalizeReminderDays([365, 366]), [365]);
assert.equal(r.normalizeReminderDays([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]).length, 10);

// Pulsanti.
assert.deepEqual(r.toggleReminderDay([14, 3, 1], 3), [14, 1], "toglie");
assert.deepEqual(r.toggleReminderDay([14, 1], 90), [90, 14, 1], "aggiunge e ordina");
assert.deepEqual(r.toggleReminderDay([1], 1), [], "si può togliere anche l'ultimo");
const full = [100, 90, 60, 30, 14, 7, 5, 3, 1, 0];
assert.deepEqual(r.toggleReminderDay(full, 2), full, "oltre 10 non aggiunge");
assert.deepEqual(r.toggleReminderDay(full, 5), [100, 90, 60, 30, 14, 7, 3, 1, 0], "ma toglie");

// Valore personalizzato.
assert.deepEqual(r.parseCustomReminderDay(" 45 "), { day: 45 });
assert.deepEqual(r.parseCustomReminderDay("0"), { day: 0 });
assert.deepEqual(r.parseCustomReminderDay("365"), { day: 365 });
for (const bad of ["", "-5", "2.5", "2,5", "abc", "1e2", "400", "1000"]) {
  assert.ok("error" in r.parseCustomReminderDay(bad), bad);
}

// Testi.
assert.equal(r.reminderDayLabel(0), "Il giorno stesso");
assert.equal(r.reminderDayLabel(1), "1 giorno");
assert.equal(r.reminderDayLabel(30), "30 giorni");
assert.equal(r.reminderSummary([]), "Nessun promemoria per questa scadenza.");
assert.equal(r.reminderSummary([1]), "Promemoria: 1 giorno prima.");
assert.equal(r.reminderSummary([0, 14, 3]), "Promemoria: 14 giorni prima, 3 giorni prima e il giorno stesso.");
assert.equal(r.reminderListText([0]), "Il giorno stesso");
assert.equal(r.reminderListText([]), "Nessuno");
assert.equal(r.reminderListText([1, 14, 3]), "14 giorni prima, 3 giorni prima e 1 giorno prima");

console.log("PASS: anticipi predefiniti, pulizia, pulsanti, limite di 10, valore personalizzato, testi");
