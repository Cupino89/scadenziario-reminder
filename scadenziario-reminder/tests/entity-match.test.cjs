// Test del confronto tra persona/bene proposti dall'AI e quelli già presenti (src/lib/entityMatch.ts).
// Uso:
//   tsc --ignoreConfig src/lib/entityMatch.ts --outDir /tmp/emb --module commonjs --target es2017 --lib es2017 --skipLibCheck --strict
//   node tests/entity-match.test.cjs /tmp/emb/entityMatch.js
const assert = require("node:assert/strict");
const m = require(process.argv[2]);

const entities = [
  { id: "me", name: "Luca", entity_type: "person", description: "Io" },
  { id: "p2", name: "Rossi Mario", entity_type: "person", description: "Genitore" },
  { id: "p3", name: "Anna Bianchi", entity_type: "person", description: null },
  { id: "h1", name: "Casa Firenze", entity_type: "property", description: "Via dei Serragli 40, Firenze" },
  { id: "h2", name: "Casa al mare", entity_type: "property", description: null },
  { id: "v1", name: "Fiat Panda", entity_type: "vehicle", description: "AB 123 CD" },
];
const ids = (xs) => xs.map((x) => x.entity.id);

assert.deepEqual(m.tokens("Via dei Serragli, 40 – FIRENZE"), ["serragli", "40", "firenze"]);
assert.deepEqual(m.tokens("Nicolò D'Èrrico"), ["nicolo", "errico"]);

// Persone
assert.deepEqual(ids(m.similarPeople("Mario Rossi", entities)), ["p2"], "nome e cognome invertiti");
assert.equal(m.similarPeople("Mario Rossi", entities)[0].reason, "stesso nome");
assert.deepEqual(ids(m.similarPeople("Luca Neri", entities)), ["me"], "il proprio nome senza cognome: 'È Luca?'");
assert.equal(m.similarPeople("Luca Neri", entities)[0].reason, "nome simile");
assert.deepEqual(ids(m.similarPeople("Giulia Verdi", entities)), [], "nessuna somiglianza: si propone di aggiungerla");
assert.deepEqual(ids(m.similarPeople("Bianchi", entities)), ["p3"]);
assert.deepEqual(ids(m.similarPeople("", entities)), []);
assert.deepEqual(ids(m.similarPeople("Fiat Panda", entities)), [], "i beni non sono persone");

// Beni
assert.deepEqual(ids(m.similarAssets({ kind: "vehicle", name: "Panda 4x4", detail: "ab123cd" }, entities)), ["v1"], "stessa targa");
assert.equal(m.similarAssets({ kind: "vehicle", name: "Panda 4x4", detail: "ab123cd" }, entities)[0].reason, "stessa targa");
assert.deepEqual(ids(m.similarAssets({ kind: "property", name: "Casa Via dei Serragli 40", detail: "Via dei Serragli 40, 50124 Firenze" }, entities)), ["h1"], "stesso indirizzo");
assert.deepEqual(ids(m.similarAssets({ kind: "property", name: "Casa Via Roma 12", detail: "Via Roma 12, Arezzo" }, entities)), [], "indirizzo diverso");
assert.deepEqual(ids(m.similarAssets({ kind: "vehicle", name: "Fiat Panda", detail: null }, entities)), ["v1"], "stesso nome");
assert.deepEqual(ids(m.similarAssets({ kind: "vehicle", name: "Ford Fiesta", detail: "ZZ 999 ZZ" }, entities)), []);
assert.deepEqual(ids(m.similarAssets({ kind: "property", name: "Casa Firenze centro", detail: null }, entities)), ["h1"], "nome contenuto, stesso tipo");
assert.deepEqual(ids(m.similarAssets({ kind: "property", name: "Firenze", detail: null }, [{ id: "x", name: "Rossi Firenze", entity_type: "person", description: null }])), [], "le persone non sono beni");

assert.equal(m.ASSET_KIND_LABELS.vehicle, "Auto o moto");
console.log("PASS: parole significative, persone (ordine invertito, 'Io', nessun doppione inventato), beni (targa, indirizzo, nome)");
