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

const archive = { type: "image/jpeg", size: 700_000 };
assert.equal(d.pickAttachment({ type: "image/jpeg", size: 6_000_000 }, archive), archive, "foto del telefono da 6 MB: si archivia la copia a 2.400 px");
assert.equal(d.pickAttachment({ type: "image/png", size: 4_000_000 }, archive), archive);
const light = { type: "image/jpeg", size: 1_200_000 };
assert.equal(d.pickAttachment(light, archive), light, "foto già leggera: resta l'originale");
const tiny = { type: "image/png", size: 400_000 };
assert.equal(d.pickAttachment(tiny, { type: "image/jpeg", size: 600_000 }), tiny, "mai una copia più pesante dell'originale");
assert.equal(d.pickAttachment({ type: "image/webp", size: 500_000 }, archive), archive, "WEBP non ammesso nel deposito");
assert.equal(d.pickAttachment({ type: "image/heic", size: 300_000 }, archive), archive);
assert.equal(d.ARCHIVE_MAX_SIDE, 2400);
assert.deepEqual(d.fitWithin(4000, 3000, d.ARCHIVE_MAX_SIDE), { width: 2400, height: 1800 });

console.log("PASS: riduzione delle foto, base64 a blocchi, riconoscimento PDF, copia d'archivio a 2.400 pixel");
