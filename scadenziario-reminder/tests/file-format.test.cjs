// Test delle funzioni per mostrare gli allegati (src/lib/fileFormat.ts).
// Uso:
//   npx tsc --ignoreConfig src/lib/fileFormat.ts --outDir /tmp/ffbuild --module commonjs --target es2017 --lib es2017 --skipLibCheck
//   node tests/file-format.test.cjs /tmp/ffbuild/fileFormat.js
const assert = require("node:assert/strict");
const f = require(process.argv[2]);

assert.equal(f.formatSize(820), "820 B");
assert.equal(f.formatSize(250_000), "244 KB");
assert.equal(f.formatSize(1_258_291), "1,2 MB");
assert.equal(f.formatSize(6_237_000), "5,9 MB");
for (const bad of [null, undefined, -1, NaN]) assert.equal(f.formatSize(bad), "");

assert.equal(f.fileKind("application/pdf"), "pdf");
assert.equal(f.fileKind("image/jpeg"), "image");
assert.equal(f.fileKind("", "Bolletta.PDF"), "pdf");
assert.equal(f.fileKind(null, "foto.jpg"), "image");
assert.equal(f.fileKind("text/plain", "x.pdf"), "other", "conta il tipo dichiarato");

const r = f.acceptedFiles([
  { type: "application/pdf", name: "a.pdf" }, { type: "image/png", name: "b.png" },
  { type: "image/webp", name: "c.webp" }, { type: "", name: "d.JPG" }, { type: "text/plain", name: "e.txt" },
]);
assert.deepEqual(r.ok.map((x) => x.name), ["a.pdf", "b.png", "d.JPG"]);
assert.equal(r.rejected, 2);

console.log("PASS: dimensioni in italiano, tipo di file, file trascinati accettati e scartati");
