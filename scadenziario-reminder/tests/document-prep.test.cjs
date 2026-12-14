// Test delle parti pure della preparazione dei documenti (src/lib/documentPrep.ts).
// Uso:
//   npx tsc --ignoreConfig src/lib/documentPrep.ts --outDir /tmp/dpbuild --module commonjs --target es2017 --lib es2017,dom --skipLibCheck
//   node tests/document-prep.test.cjs /tmp/dpbuild/documentPrep.js
const assert = require("node:assert/strict");
const d = require(process.argv[2]);

assert.deepEqual(d.fitWithin(4000, 3000), { width: 1600, height: 1200 }, "foto orizzontale del telefono");
assert.deepEqual(d.fitWithin(3000, 4000), { width: 1200, height: 1600 }, "foto verticale");
assert.deepEqual(d.fitWithin(800, 600), { width: 800, height: 600 }, "già piccola: non si ingrandisce");
assert.deepEqual(d.fitWithin(10000, 10), { width: 1600, height: 2 });
assert.deepEqual(d.fitWithin(0, 100), { width: 0, height: 0 });

const bytes = Uint8Array.from({ length: 70000 }, (_, i) => (i * 37) % 256);
assert.equal(d.bytesToBase64(bytes), Buffer.from(bytes).toString("base64"), "anche oltre un blocco da 32 KB");
assert.equal(d.bytesToBase64(new Uint8Array(0)), "");

assert.equal(d.isPdf({ type: "application/pdf", name: "x" }), true);
assert.equal(d.isPdf({ type: "", name: "Bolletta.PDF" }), true);
assert.equal(d.isPdf({ type: "image/jpeg", name: "x.pdf" }), false, "conta il tipo dichiarato se presente");

const small = { type: "image/jpeg", size: 2_000_000 };
const comp = { type: "image/jpeg", size: 300_000 };
assert.equal(d.pickAttachment(small, comp), small, "originale JPG: si archivia l'originale");
assert.equal(d.pickAttachment({ type: "image/png", size: 5_000_000 }, comp).type, "image/png");
assert.equal(d.pickAttachment({ type: "image/webp", size: 500_000 }, comp), comp, "WEBP non ammesso nel deposito: copia compressa");
assert.equal(d.pickAttachment({ type: "image/heic", size: 500_000 }, comp), comp);
assert.equal(d.pickAttachment({ type: "image/jpeg", size: 12_000_000 }, comp), comp, "oltre 10 MB: copia compressa");

console.log("PASS: riduzione delle foto, base64 a blocchi, riconoscimento PDF, scelta dell'allegato da archiviare");
