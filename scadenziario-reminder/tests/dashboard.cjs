// Uso: compilare src/lib/dashboard.ts in CommonJS e passare il percorso del .js, ad esempio
//   npx tsc --ignoreConfig src/lib/dashboard.ts --outDir /tmp/tbuild --module commonjs --target es2020 --skipLibCheck
//   node tests/dashboard.cjs /tmp/tbuild/dashboard.js
const assert = require('node:assert/strict');
const { romeToday, dayDifference, matchesDeadline, upcoming, recent, isPaymentProof } = require(process.argv[2]);

// Date nel fuso Europe/Rome
assert.equal(romeToday(new Date('2026-09-29T22:30:00Z')), '2026-09-30');
assert.equal(dayDifference('2026-10-26', '2026-10-24'), 2); // cambio ora legale
assert.equal(upcoming('2025-01-01', '2026-09-30', '7'), true); // le scadute restano visibili
assert.equal(upcoming('2026-10-08', '2026-09-30', '7'), false);
assert.equal(recent('2026-09-01', '2026-09-30', '30'), true);
assert.equal(recent('2026-08-31', '2026-09-30', '30'), false);
assert.equal(recent('2026-10-01', '2026-09-30', 'all'), false);
assert.equal(recent('2025-12-31', '2026-01-01', '7'), true); // cambio anno

// Filtri: ricerca, categoria, proprietario (persona) e bene, indipendenti tra loro
const d = { title: 'IMU', category: 'Casa', owner_id: 'persona-a', asset_id: 'immobile-1', entities: { name: 'Firenze' } };
assert.equal(matchesDeadline(d, ' firenze ', 'Casa', '', ''), true); // ricerca sul nome collegato, senza spazi e maiuscole
assert.equal(matchesDeadline(d, 'bollo', '', '', ''), false);
assert.equal(matchesDeadline(d, '', 'Auto', '', ''), false);
assert.equal(matchesDeadline(d, '', '', 'persona-a', ''), true);
assert.equal(matchesDeadline(d, '', '', 'persona-b', ''), false);
assert.equal(matchesDeadline(d, '', '', '', 'immobile-1'), true);
assert.equal(matchesDeadline(d, '', '', '', 'auto-1'), false);
assert.equal(matchesDeadline(d, '', '', 'persona-a', 'immobile-1'), true);
assert.equal(matchesDeadline(d, '', '', 'persona-a', 'auto-1'), false);
const unlinked = { ...d, owner_id: null, asset_id: null, entities: null };
assert.equal(matchesDeadline(unlinked, '', '', '', ''), true);
assert.equal(matchesDeadline(unlinked, '', '', 'persona-a', ''), false);
assert.equal(matchesDeadline(unlinked, 'imu', '', '', ''), true);

// Prove di pagamento: una fattura non basta
assert.equal(isPaymentProof('invoice'), false);
for (const type of ['receipt', 'discharge', 'f24']) assert.equal(isPaymentProof(type), true);

console.log('PASS: date Roma, ora legale, periodi, scadute incluse, filtri ricerca/categoria/proprietario/bene, tipi di ricevuta');
