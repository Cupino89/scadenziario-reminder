// Test dei calcoli del Riepilogo (src/lib/summary.ts).
// Uso:
//   npx tsc --ignoreConfig src/lib/summary.ts --outDir /tmp/sumbuild --module commonjs --target es2020 --skipLibCheck
//   node tests/summary.test.cjs /tmp/sumbuild/summary.js
const assert = require("node:assert/strict");
const s = require(process.argv[2]);

const P = (id, paid_at, amount_paid, category, extra = {}) => ({
  id, deadline_id: extra.deadline_id ?? `d-${category}`, paid_at, amount_paid, title: extra.title ?? category, category,
  amount_expected: extra.amount_expected ?? null,
});
const today = "2026-12-14";
const payments = [
  P("1", "2026-03-10", 100, "Casa", { amount_expected: 90, title: "IMU", deadline_id: "imu" }),
  P("2", "2026-12-10", 150.55, "Casa", { amount_expected: 150, title: "IMU", deadline_id: "imu" }),
  P("3", "2026-06-01", null, "Auto"),
  P("4", "2026-12-20", 30, "Auto"), // futuro rispetto a oggi ma nell'anno: conta nell'anno
  P("5", "2025-02-01", 80, "Casa"),
  P("6", "2025-12-14", 20, "Auto"), // stesso giorno dell'anno prima: incluso nello "stesso periodo"
  P("7", "2025-12-15", 999, "Casa"), // dopo lo stesso giorno: escluso dallo "stesso periodo"
  P("8", "2024-05-05", 10, "Tasse"),
];

// Anni
assert.deepEqual(s.availableYears(payments, today), [2026, 2025, 2024]);
assert.deepEqual(s.availableYears([], today), [2026]);

// Statistiche dell'anno: confronto con lo stesso periodo per l'anno in corso
const st = s.yearStats(payments, 2026, today);
assert.equal(st.total, 280.55);
assert.equal(st.count, 4);
assert.equal(st.missing, 1);
assert.equal(st.prevTotal, 100); // 80 + 20, senza i 999 del 15/12/2025
assert.equal(Math.round(st.change * 1000) / 1000, 1.806);
assert.equal(s.comparisonLabel(2026, today), "stesso periodo del 2025");
// Anno passato: confronto con l'anno intero precedente
const st25 = s.yearStats(payments, 2025, today);
assert.equal(st25.total, 1099);
assert.equal(st25.prevTotal, 10);
assert.equal(s.comparisonLabel(2025, today), "2024");
assert.equal(s.yearStats(payments, 2024, today).change, null, "nessun anno precedente: niente variazione");

// Per categoria
assert.deepEqual(s.byCategory(payments, 2026, today), [
  { category: "Casa", total: 250.55, count: 2, prevTotal: 80 },
  { category: "Auto", total: 30, count: 2, prevTotal: 20 },
]);
assert.deepEqual(s.byCategory([P("x", "2026-01-01", 5, "")], 2026, today)[0].category, "Senza categoria");

// Previsto contro pagato
assert.deepEqual(s.expectedVsPaid(payments, 2026), [
  { deadline_id: "imu", title: "IMU", category: "Casa", count: 2, paid: 250.55, expected: 240, diff: 10.55 },
]);

// Previsione per mese
const U = (event_date, amount, state = "open", title = "X") => ({ deadline_id: title, title, category: "C", event_date, amount, state });
const items = [
  U("2026-11-30", 50, "overdue", "Scaduta"),
  U("2026-12-01", null, "overdue", "Scaduta senza importo"),
  U("2026-12-20", 100, "open", "A"),
  U("2026-12-31", null, "planned", "B"),
  U("2027-01-31", 500, "planned", "Affitto"),
  U("2027-02-28", 500, "planned", "Affitto"),
  U("2027-11-30", 70, "planned", "Ultimo mese"),
  U("2027-12-01", 999, "planned", "Fuori finestra"),
];
const f = s.monthlyForecast(items, today, 12);
assert.equal(f.buckets.length, 12);
assert.deepEqual(f.buckets.map((b) => b.key).slice(0, 3), ["2026-12", "2027-01", "2027-02"]);
assert.equal(f.buckets[11].key, "2027-11");
assert.deepEqual(f.buckets.map((b) => b.label).slice(0, 3), ["dic", "gen", "feb"]);
assert.deepEqual([f.buckets[0].total, f.buckets[0].missing, f.buckets[0].items.length], [100, 1, 2]);
assert.equal(f.buckets[1].total, 500);
assert.equal(f.buckets[11].total, 70);
assert.equal(f.buckets.reduce((n, b) => n + b.items.length, 0), 5, "la scadenza di dicembre 2027 è fuori dai 12 mesi");
assert.deepEqual([f.overdue.total, f.overdue.count, f.overdue.missing], [50, 2, 1]);

// Prossimi 30 giorni (fino al 13/01/2027 compreso)
assert.deepEqual(s.dueWithin(items, today, 30), { total: 100, count: 2, missing: 1 });
assert.deepEqual(s.dueWithin(items, today, 60), { total: 600, count: 3, missing: 1 });

// Arrotondamenti al centesimo
assert.equal(s.yearStats([P("a", "2026-01-01", 0.1, "C"), P("b", "2026-01-02", 0.2, "C")], 2026, today).total, 0.3);

console.log("PASS: anni, totali e stesso periodo, per categoria, previsto contro pagato, mesi e scadute, prossimi 30 giorni, arrotondamenti");
